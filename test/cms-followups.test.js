// Test cho các việc còn lại sau rà soát (viết TRƯỚC khi sửa)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

// An toàn: test không bao giờ được ghi vào file .env thật của bot
const realWrite = fs.writeFileSync;
fs.writeFileSync = function (file, ...rest) {
  if (String(file).endsWith('.env')) throw new Error('TEST CHẶN: không được ghi file .env');
  return realWrite.call(this, file, ...rest);
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-fu-'));
process.env.DB_PATH = path.join(tmp, 'fu.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const config = require('../src/config');
const db = require('../src/database');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const settings = require('../src/services/settingsService');
const audit = require('../src/services/auditService');
const auth = require('../src/cms/auth');
const registerOrders = require('../src/cms/routes/orders');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
let gate = null; // khi khác null, tin gửi hàng loạt sẽ chờ cho tới khi gate được mở
const bot = { telegram: {
  sendMessage: async (id, text) => { if (gate && id >= 9000 && id < 9100) await gate.promise; sent.push({ id, text }); },
  sendDocument: async () => {},
} };
let cms, owner, staff, nv, seq = 0;
const mkOrder = (uid, status, handledBy = null) => {
  const o = orderService.create(uid, 1, 1, 8000, 'PAYF' + String(++seq).padStart(5, '0'));
  db.prepare('UPDATE orders SET status = ?, handled_by = ?, delivered_at = CASE WHEN ? = \'delivered\' THEN CURRENT_TIMESTAMP END WHERE id = ?')
    .run(status, handledBy, status, o.id);
  return o;
};

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name, username) VALUES (700, 'Lan', 'lan')").run();
  for (let i = 0; i < 3; i++) db.prepare('INSERT INTO users (telegram_id, full_name) VALUES (?, ?)').run(9000 + i, 'K' + i);
  staffService.create({ username: 'chushop', password: PASS, role: 'owner', telegramId: '333' });
  nv = staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); fs.writeFileSync = realWrite; });

test('đơn HẾT HẠN hủy được trên CMS (để dọn hàng đợi của nhân viên)', async () => {
  const o = mkOrder(700, 'expired');
  await staff.get('/orders');
  const r = await staff.post(`/orders/${o.id}/cancel`, {});
  assert.strictEqual(r.location, `/orders/${o.id}?msg=cancelled`);
  assert.strictEqual(orderService.getById(o.id).status, 'cancelled');
});

test('trang khách: nhân viên không thấy đơn đã giao do người khác xử lý', async () => {
  const otherDelivered = mkOrder(700, 'delivered', null);
  const mine = mkOrder(700, 'delivered', nv.id);
  const pending = mkOrder(700, 'pending');
  const s = await staff.get('/customers/700');
  assert.ok(!s.text.includes(`/orders/${otherDelivered.id}"`), 'không thấy đơn của người khác');
  assert.ok(s.text.includes(`/orders/${mine.id}"`) && s.text.includes(`/orders/${pending.id}"`));
  const o = await owner.get('/customers/700');
  assert.ok(o.text.includes(`/orders/${otherDelivered.id}"`), 'chủ shop vẫn thấy tất cả');
});

test('/setshop trong Telegram lưu vào cùng chỗ với CMS (không ghi file .env, không bị ghi đè khi khởi động lại)', async () => {
  const commands = {};
  const fakeBot = new Proxy({ telegram: bot.telegram }, {
    get: (t, p) => (p in t ? t[p] : p === 'command' ? (n, ...f) => { commands[n] = f; } : () => {}),
  });
  require('../src/handlers/adminActions')(fakeBot);
  const replies = [];
  const ctx = { from: { id: 111 }, message: { text: '/setshop Shop Moi | @hotro_moi' }, replyWithHTML: async (t) => replies.push(t), reply: async (t) => replies.push(t) };
  const [guard, handler] = commands.setshop;
  await guard(ctx, () => handler(ctx));
  assert.strictEqual(settings.get('shop_name'), 'Shop Moi');
  assert.strictEqual(settings.get('support_contact'), '@hotro_moi');
  config.SHOP_NAME = 'gia-tri-tam';
  settings.applyToConfig();
  assert.strictEqual(config.SHOP_NAME, 'Shop Moi', 'khởi động lại vẫn giữ');
  assert.ok(replies[0].includes('Đã cập nhật'));
});

test('CSV: cột username không bị thêm dấu \' ; vượt giới hạn thì báo thay vì cắt im lặng', async () => {
  const r = await owner.get('/orders/export.csv?status=all');
  assert.ok(r.text.includes(',lan,'), 'username xuất dạng "lan", không phải "\'@lan"');
  assert.ok(!r.text.includes("'@lan"));
  const old = registerOrders.limits.EXPORT_MAX;
  registerOrders.limits.EXPORT_MAX = 2;
  try {
    const big = await owner.get('/orders/export.csv?status=all');
    assert.strictEqual(big.status, 400);
    assert.ok(big.text.includes('lọc'));
  } finally { registerOrders.limits.EXPORT_MAX = old; }
});

test('xem nội dung kho: báo rõ khi chỉ hiện một phần', async () => {
  const ins = db.prepare('INSERT INTO stock (product_id, data) VALUES (2, ?)');
  db.transaction(() => { for (let i = 0; i < 510; i++) ins.run('acc' + i); })();
  await owner.get('/products/2/stock');
  const r = await owner.post('/products/2/stock/reveal', {});
  assert.ok(r.text.includes('500 / 510'), 'phải báo "đang hiện 500 / 510"');
});

test('gửi hàng loạt: không cho chạy hai lượt cùng lúc; kết quả báo cho đúng người đã bấm', async () => {
  let open; gate = { promise: new Promise((r) => { open = r; }) };
  await owner.get('/broadcast');
  const pv1 = await owner.post('/broadcast/preview', { text: 'Lượt 1' });
  const t1 = pv1.text.match(/name="token" value="([a-f0-9]+)"/)[1];
  assert.strictEqual((await owner.post('/broadcast/send', { token: t1 })).status, 302);
  const pv2 = await owner.post('/broadcast/preview', { text: 'Lượt 2' });
  assert.strictEqual(pv2.status, 409);
  assert.ok(pv2.text.includes('đang gửi'));
  open(); gate = null;
  const t0 = Date.now();
  while (!sent.some((s) => s.id === 333 && /Đã gửi xong/.test(s.text)) && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
  assert.ok(sent.some((s) => s.id === 333 && /Đã gửi xong/.test(s.text)), 'kết quả gửi tới ID Telegram của người bấm (333)');
  const pv3 = await owner.post('/broadcast/preview', { text: 'Lượt 3' });
  assert.strictEqual(pv3.status, 200, 'xong rồi thì gửi lượt mới được');
});

test('đăng nhập sai: chỉ ghi tên nếu là tài khoản có thật (tránh lưu mật khẩu gõ nhầm ô)', async () => {
  await cms.newClient().login('MatKhauGoNham-123', 'x');
  await cms.newClient().login('nhanvien', 'sai-mat-khau-x');
  const rows = db.prepare("SELECT detail FROM audit_log WHERE action = 'dang-nhap-sai'").all().map((r) => r.detail || '');
  assert.ok(!rows.some((d) => d.includes('MatKhauGoNham')));
  assert.ok(rows.some((d) => d.includes('nhanvien')));
});

test('dọn dữ liệu cũ: nhật ký quá 180 ngày và phiên hết hạn', () => {
  db.prepare("INSERT INTO audit_log (at, username, action) VALUES (datetime('now', '-200 days'), 'x', 'cu')").run();
  db.prepare("INSERT INTO audit_log (at, username, action) VALUES (datetime('now', '-10 days'), 'x', 'moi')").run();
  assert.strictEqual(audit.prune(180), 1);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'moi'").get());
  db.prepare('INSERT INTO cms_sessions (token, staff_id, created_at, last_seen) VALUES (?, 1, 0, 0)').run('phien-cu');
  const live = auth.createSession(1).token;
  assert.ok(auth.pruneSessions() >= 1);
  assert.strictEqual(db.prepare("SELECT 1 FROM cms_sessions WHERE token = 'phien-cu'").get(), undefined);
  assert.ok(auth.getSession(live), 'phiên còn hạn không bị xóa');
});

test('nhật ký loại bỏ mọi khóa có chữ "data"', () => {
  audit.log({ id: 1, username: 'a' }, 'thu', { stock_data: 'bimat-kho', ok: 1 });
  assert.ok(!JSON.stringify(audit.recent(1)).includes('bimat-kho'));
});

test('kiểm tra mật khẩu bất đồng bộ (không chặn bot khi có người đăng nhập)', async () => {
  const h = auth.hashPassword('MatKhau-Rat-Dai-1');
  const p = auth.verifyPasswordAsync('MatKhau-Rat-Dai-1', h);
  assert.ok(p instanceof Promise);
  assert.strictEqual(await p, true);
  assert.strictEqual(await auth.verifyPasswordAsync('sai', h), false);
  assert.strictEqual(await auth.verifyPasswordAsync('x', 'rac'), false);
});
