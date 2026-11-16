// Vá 5 chỗ hở nghiệp vụ: tiền vào không mã, giao tay đơn chuyển thiếu, đơn đã trả mà hết hàng,
// hoàn tiền bảo hành vào ví, mã chuyển khoản bị ngân hàng chèn dấu cách / gạch.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-gap-'));
process.env.DB_PATH = path.join(tmp, 'gap.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const wallet = require('../src/services/walletService');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const warranty = require('../src/services/warrantyService');
const email = require('../src/services/emailPayment');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } };
let cms, owner, staff, seq = 0;
const bal = (id) => wallet.getBalance(id);
const toUser = (id) => sent.filter((s) => s.id === id).map((s) => s.text).join('\n');
const addStock = (pid, n) => { for (let i = 0; i < n; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, `g-${pid}-${++seq}`); };
const newOrder = (uid, price, pid = 90, qty = 1) => orderService.create(uid, pid, qty, price, 'PAYG' + String(++seq).padStart(5, '0'));
const mail = (text, id) => email.handleEmail(bot, { messageId: id || 'gm' + (++seq), subject: '', text });

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan'), (701, 'Minh'), (702, 'Hoa')").run();
  db.prepare("INSERT INTO products (id, name, price, is_active, warranty_days, warranty_max) VALUES (90, 'Netflix', 30000, 1, 30, 1), (91, 'Capcut', 12000, 1, 0, 1)").run();
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

// ── 5. Mã có dấu cách / gạch ──
test('mã chuyển khoản bị chèn dấu cách hoặc gạch vẫn nhận ra', async () => {
  assert.strictEqual(email.extractCode('Mô tả: PAY ABC123 chuyen tien'), 'PAYABC123');
  assert.strictEqual(email.extractCode('ND: pay-abc123'), 'PAYABC123');
  assert.strictEqual(email.extractCode('NAP_XYZ789'), 'NAPXYZ789');
  assert.strictEqual(email.extractCode('PAYMENT ONLINE 123'), null);
  addStock(90, 1);
  const o = newOrder(700, 30000);
  const spaced = o.payment_code.slice(0, 3) + ' ' + o.payment_code.slice(3);
  assert.strictEqual(await mail(`vừa tăng 30.000 VND. Mô tả: ${spaced}`), 'delivered');
});

// ── 1. Tiền vào không có mã ──
test('tiền vào không có mã: báo chủ shop, ghi vào Giao dịch; email không phải tiền vào thì bỏ qua', async () => {
  sent.length = 0;
  assert.strictEqual(await mail('vừa tăng 45.000 VND. Mô tả: chuyen tien mua netflix', 'nocode-1'), 'no_code_money');
  assert.ok(sent.some((s) => s.id === 111 && /không có mã/i.test(s.text) && /45\.000đ/.test(s.text)));
  const t = db.prepare("SELECT * FROM payment_transactions WHERE message_id = 'nocode-1'").get();
  assert.ok(t && t.amount === 45000 && /mua netflix/.test(t.note));
  sent.length = 0;
  assert.strictEqual(await mail('Ưu đãi tháng 11 cho chủ thẻ Timo', 'promo-1'), 'no_code');
  assert.strictEqual(await mail('vừa giảm 45.000 VND. Mô tả: chuyen di', 'out-1'), 'no_code');
  assert.strictEqual(sent.length, 0);
});

test('CMS Giao dịch: chủ shop cộng khoản không mã vào ví khách (một lần), báo khách; nhân viên không làm được', async () => {
  const t = db.prepare("SELECT id FROM payment_transactions WHERE message_id = 'nocode-1'").get();
  const page = await owner.get('/transactions');
  assert.ok(page.text.includes(`/transactions/${t.id}/credit`));
  let r = await owner.post(`/transactions/${t.id}/credit`, { telegram_id: '999999' });
  assert.strictEqual(r.status, 302);
  assert.ok(/err=/.test(r.location), 'khách chưa từng nhắn bot → báo lỗi');
  const before = bal(701);
  sent.length = 0;
  r = await owner.post(`/transactions/${t.id}/credit`, { telegram_id: '701' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(bal(701), before + 45000);
  assert.ok(/45\.000đ/.test(toUser(701)));
  await owner.post(`/transactions/${t.id}/credit`, { telegram_id: '701' });
  assert.strictEqual(bal(701), before + 45000, 'không cộng hai lần');
  assert.ok((await owner.get('/transactions')).text.includes('701'));
  assert.strictEqual((await staff.post(`/transactions/${t.id}/credit`, { telegram_id: '701' })).status, 403);
});

// ── 2. Giao tay đơn đã chuyển thiếu ──
test('chuyển thiếu rồi nhân viên giao tay: tiền thiếu đang giữ trong ví bị trừ lại, khách được báo', async () => {
  addStock(90, 1);
  const o = newOrder(702, 30000);
  await mail(`vừa tăng 20.000 VND. Mô tả: ${o.payment_code}`);
  assert.strictEqual(bal(702), 20000);
  const page = await staff.get(`/orders/${o.id}`);
  assert.ok(/20\.000đ/.test(page.text) && /trong ví/.test(page.text), 'trang đơn cảnh báo tiền đang giữ');
  sent.length = 0;
  const r = await staff.post(`/orders/${o.id}/confirm`, {});
  assert.strictEqual(r.status, 302);
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  assert.strictEqual(bal(702), 0, 'trừ lại 20.000đ');
  assert.ok(/20\.000đ/.test(toUser(702)) && /ví/.test(toUser(702)));
  // giao tay lần nữa (đã giao) không trừ thêm
  await deliverOrder(bot, o.id, { manual: true });
  assert.strictEqual(bal(702), 0);
});

test('khách đã tiêu bớt tiền trong ví: trừ phần còn lại và báo chủ shop phần thiếu', async () => {
  addStock(90, 1);
  const o = newOrder(702, 30000);
  await mail(`vừa tăng 20.000 VND. Mô tả: ${o.payment_code}`);
  wallet.debit(702, 15000, 'purchase', { ref: 'tieu-bot' });
  sent.length = 0;
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(r.success);
  assert.strictEqual(bal(702), 0);
  assert.ok(sent.some((s) => s.id === 111 && /15\.000đ/.test(s.text)), 'báo chủ shop còn thiếu 15.000đ');
});

test('chuyển đủ tiền lần hai thì bot tự giao và KHÔNG trừ khoản thiếu lần đầu (khách thực sự đã trả dư)', async () => {
  addStock(90, 1);
  const o = newOrder(700, 30000);
  await mail(`vừa tăng 10.000 VND. Mô tả: ${o.payment_code}`);
  const after1 = bal(700);
  assert.strictEqual(await mail(`vừa tăng 30.000 VND. Mô tả: ${o.payment_code}`), 'delivered');
  assert.strictEqual(bal(700), after1);
});

// ── 3. Đơn đã trả tiền mà hết hàng ──
test('đã trả mà hết hàng: nhập hàng là tự giao đơn chờ (ai trả trước giao trước), báo chủ shop', async () => {
  db.prepare('DELETE FROM stock WHERE product_id = 91 AND is_sold = 0').run();
  const a = newOrder(700, 12000, 91);
  const b = newOrder(701, 12000, 91);
  assert.strictEqual(await mail(`vừa tăng 12.000 VND. Mô tả: ${a.payment_code}`), 'paid_no_stock');
  assert.strictEqual(await mail(`vừa tăng 12.000 VND. Mô tả: ${b.payment_code}`), 'paid_no_stock');
  sent.length = 0;
  await owner.get('/products/91/stock');
  const r = await owner.post('/products/91/stock', { lines: 'cc-1' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(orderService.getById(a.id).status, 'delivered', 'đơn trả trước được giao');
  assert.strictEqual(orderService.getById(b.id).status, 'paid', 'hết hàng thì đơn sau vẫn chờ');
  assert.ok(sent.some((s) => s.id === 700 && /cc-1/.test(s.text)));
  assert.ok(sent.some((s) => s.id === 111 && /tự giao 1 đơn/i.test(s.text)));
});

test('đơn đã trả mà hết hàng: chủ shop hủy & hoàn tiền vào ví (một lần); nhân viên không làm được', async () => {
  const b = db.prepare("SELECT id FROM orders WHERE user_id = 701 AND product_id = 91 AND status = 'paid'").get();
  const page = await owner.get(`/orders/${b.id}`);
  assert.ok(page.text.includes(`/orders/${b.id}/refund`));
  assert.ok(!(await staff.get(`/orders/${b.id}`)).text.includes('/refund'));
  assert.strictEqual((await staff.post(`/orders/${b.id}/refund`, {})).status, 403);
  const before = bal(701);
  sent.length = 0;
  let r = await owner.post(`/orders/${b.id}/refund`, {});
  assert.strictEqual(r.status, 302);
  assert.strictEqual(orderService.getById(b.id).status, 'refunded');
  assert.strictEqual(bal(701), before + 12000);
  assert.ok(/12\.000đ/.test(toUser(701)) && /ví/.test(toUser(701)));
  r = await owner.post(`/orders/${b.id}/refund`, {});
  assert.strictEqual(bal(701), before + 12000, 'không hoàn hai lần');
  assert.ok((await owner.get(`/orders/${b.id}`)).text.includes('Đã hoàn vào ví'));
});

// ── 4. Bảo hành: hoàn tiền vào ví ──
test('bảo hành hết hàng đổi: chủ shop hoàn tiền vào ví (giá 1 tài khoản × số lượng), khách được báo; tính vào chi phí bảo hành', async () => {
  addStock(90, 2);
  const o = newOrder(700, 60000, 90, 2);
  assert.ok((await deliverOrder(bot, o.id)).success);
  const claim = await warranty.createClaim(bot, { orderId: o.id, userId: 700, reason: 'login' });
  const page = await owner.get('/warranty');
  assert.ok(page.text.includes(`/warranty/${claim.id}/refund`));
  assert.ok(!(await staff.get('/warranty')).text.includes('/refund'));
  assert.strictEqual((await staff.post(`/warranty/${claim.id}/refund`, { count: '1' })).status, 403);
  let r = await owner.post(`/warranty/${claim.id}/refund`, { count: '3' });
  assert.ok(/err=/.test(r.location), 'quá số được đổi');
  const before = bal(700);
  sent.length = 0;
  r = await owner.post(`/warranty/${claim.id}/refund`, { count: '1' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(bal(700), before + 30000);
  assert.ok(/30\.000đ/.test(toUser(700)));
  assert.strictEqual(warranty.get(claim.id).status, 'refunded');
  const p = require('../src/services/profitService').summary(new Date(Date.now() - 86400000), new Date(Date.now() + 1000));
  assert.ok(p.warrantyCost >= 30000);
});
