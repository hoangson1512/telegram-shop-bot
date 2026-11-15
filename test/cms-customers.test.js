const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-cus-'));
process.env.DB_PATH = path.join(tmp, 'cus.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const customerService = require('../src/services/customerService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
let failFor = null;
const bot = { telegram: { sendMessage: async (chatId, text, extra) => {
  if (failFor === chatId) throw Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403, description: 'Forbidden: bot was blocked by the user' });
  sent.push({ chatId, text, extra });
} } };
let cms, owner, staff, seq = 0;

const user = (id, name, username) => db.prepare('INSERT INTO users (telegram_id, full_name, username) VALUES (?, ?, ?)').run(id, name, username || null);
const delivered = (uid, pid, qty, price) => {
  const o = orderService.create(uid, pid, qty, price, 'PAYC' + String(++seq).padStart(5, '0'));
  db.prepare("UPDATE orders SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP WHERE id = ?").run(o.id);
};

test.before(async () => {
  db.prepare("UPDATE products SET name = 'Gemini' WHERE id = 1").run();
  db.prepare("UPDATE products SET name = 'Capcut' WHERE id = 2").run();
  user(5123456789, 'Lan', 'lan123');
  user(6234567890, 'Minh');
  user(7000000001, '<script>alert(1)</script> 😀 ' + 'Rất Dài '.repeat(30), 'hack');
  delivered(5123456789, 1, 1, 60000);
  delivered(5123456789, 1, 1, 60000);
  delivered(5123456789, 2, 1, 12000);
  orderService.create(5123456789, 2, 1, 12000, 'PAYCPEND1'); // đơn chờ: không tính vào số đơn đã mua

  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('khách cũ mua lại vẫn là MỘT dòng: 3 đơn, "Gemini ×2, Capcut ×1", tổng 132.000', () => {
  const { rows } = customerService.list({ q: '5123456789' });
  assert.strictEqual(rows.length, 1);
  const lan = rows[0];
  assert.strictEqual(lan.orders, 3);
  assert.strictEqual(lan.total_spent, 132000);
  assert.strictEqual(lan.purchased, 'Gemini ×2, Capcut ×1');
  assert.ok(lan.first_order_at && lan.last_order_at);
});

test('khách chưa mua vẫn có trong danh sách, 0 đơn', () => {
  const { rows, total } = customerService.list({});
  assert.strictEqual(total, 3);
  const minh = rows.find((r) => r.telegram_id === 6234567890);
  assert.strictEqual(minh.orders, 0);
  assert.strictEqual(minh.purchased, '');
});

test('tìm theo tên, @username, ID; ký tự % không làm lộ hết', () => {
  assert.strictEqual(customerService.list({ q: 'lan' }).rows.length, 1);
  assert.strictEqual(customerService.list({ q: '@lan123' }).rows.length, 1);
  assert.strictEqual(customerService.list({ q: '6234567890' }).rows[0].full_name, 'Minh');
  assert.strictEqual(customerService.list({ q: '%' }).rows.length, 0);
});

test('lịch sử mua của một khách (cả đơn chờ), mới nhất trước', () => {
  const h = customerService.history(5123456789);
  assert.strictEqual(h.length, 4);
  assert.strictEqual(h[0].status, 'pending');
  assert.ok(h.every((o) => o.product_name));
});

test('trang Người dùng (chủ shop): có ID, đã mua gì, tổng tiền; tên lạ được escape', async () => {
  const r = await owner.get('/customers');
  assert.strictEqual(r.status, 200);
  for (const s of ['5123456789', '@lan123', 'Gemini ×2, Capcut ×1', 'Tổng tiền', '132.000']) assert.ok(r.text.includes(s), s);
  assert.ok(!r.text.includes('<script>alert(1)</script>'));
  assert.ok(r.text.includes('&lt;script&gt;'));
});

test('nhân viên: thấy khách và đã mua gì nhưng KHÔNG thấy tổng tiền', async () => {
  const r = await staff.get('/customers');
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('Gemini ×2, Capcut ×1'));
  assert.ok(!r.text.includes('Tổng tiền') && !r.text.includes('132.000'));
  const d = await staff.get('/customers/5123456789');
  assert.ok(!d.text.includes('132.000'));
});

test('trang chi tiết khách: lịch sử + form nhắn tin; khách không tồn tại → 404', async () => {
  const r = await owner.get('/customers/5123456789');
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('Gemini') && r.text.includes('Nhắn cho khách'));
  assert.strictEqual((await owner.get('/customers/999')).status, 404);
});

test('nhắn riêng cho khách qua bot (dạng chữ thường, không HTML)', async () => {
  await staff.get('/customers/5123456789');
  const r = await staff.post('/customers/5123456789/message', { text: 'Chào bạn <b>Lan</b>, hàng đã có lại!' });
  assert.strictEqual(r.status, 302);
  const m = sent.find((s) => s.chatId === 5123456789);
  assert.ok(m && m.text === 'Chào bạn <b>Lan</b>, hàng đã có lại!');
  assert.ok(!m.extra || !m.extra.parse_mode, 'không dùng parse_mode để nội dung không bị hiểu là HTML');
  const page = await staff.get(r.location);
  assert.ok(page.text.includes('Đã gửi tin'));
});

test('khách đã chặn bot → báo lỗi trên trang, CMS không sập', async () => {
  failFor = 6234567890;
  await owner.get('/customers/6234567890');
  const r = await owner.post('/customers/6234567890/message', { text: 'xin chào' });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('chặn bot'));
  failFor = null;
  assert.strictEqual((await owner.get('/customers')).status, 200);
});

test('tin nhắn rỗng hoặc quá dài bị từ chối', async () => {
  await owner.get('/customers/5123456789');
  assert.strictEqual((await owner.post('/customers/5123456789/message', { text: '   ' })).status, 400);
  assert.strictEqual((await owner.post('/customers/5123456789/message', { text: 'x'.repeat(4001) })).status, 400);
});
