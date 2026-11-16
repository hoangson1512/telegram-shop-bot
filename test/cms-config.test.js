// Cấu hình trên CMS thay cho .env: ngân hàng (có bảo vệ), Gmail, ID admin; xóa toàn bộ kho; thống kê tổng
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-cfg-'));
process.env.DB_PATH = path.join(tmp, 'cfg.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';
process.env.BANK_NAME = 'TIMO';
delete process.env.BACKUP_CHAT_ID;
delete process.env.GMAIL_USER;
delete process.env.GMAIL_APP_PASSWORD;
delete process.env.BANK_EMAIL_FROM;

const config = require('../src/config');
const db = require('../src/database');
const settings = require('../src/services/settingsService');
const staffService = require('../src/services/staffService');
const paymentService = require('../src/services/paymentService');
const emailPayment = require('../src/services/emailPayment');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); }, sendDocument: async () => {} } };
let cms, owner, staff;

const bankForm = (over = {}) => ({
  password: PASS, bank_bin: '970436', bank_bin_custom: '', bank_name: '', bank_account: '1029384756', bank_account_name: 'tran thi b',
  bank2_bin: '', bank2_bin_custom: '', bank2_name: '', bank2_account: '', bank2_account_name: '', bank_email_from: 'vietcombank.com.vn', ...over,
});

test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner', telegramId: '444' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (900, 'k1'), (901, 'k2')").run();
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

// ── Xóa toàn bộ kho chưa bán (như /clearstock) ──
test('xóa toàn bộ kho chưa bán: giữ hàng đã bán; nhân viên không được', async () => {
  const ins = db.prepare('INSERT INTO stock (product_id, data, is_sold) VALUES (2, ?, ?)');
  ins.run('ban-roi', 1); ins.run('chua-ban-1', 0); ins.run('chua-ban-2', 0);
  await staff.get('/products/2/stock');
  assert.strictEqual((await staff.post('/products/2/stock/clear', {})).status, 403);
  await owner.get('/products/2/stock');
  const r = await owner.post('/products/2/stock/clear', {});
  assert.strictEqual(r.status, 302);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE product_id = 2 AND is_sold = 0').get().c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE product_id = 2 AND is_sold = 1').get().c, 1);
  assert.ok((await owner.get(r.location)).text.includes('Đã xóa 2'));
});

// ── Thống kê tổng trên Dashboard ──
test('Dashboard có thống kê tổng (như bảng admin Telegram); nhân viên không thấy tổng doanh thu', async () => {
  db.prepare("INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status, delivered_at) VALUES (900, 1, 1, 60000, 'PAYTOT001', 'delivered', datetime('now', '-5 days'))").run();
  const o = (await owner.get('/')).text;
  for (const s of ['Tổng khách', 'Tổng đơn đã giao', 'Tổng doanh thu', '60.000', 'Hàng còn trong kho']) assert.ok(o.includes(s), s);
  const s = (await staff.get('/')).text;
  assert.ok(s.includes('Tổng khách') && s.includes('Tổng đơn đã giao'));
  assert.ok(!s.includes('Tổng doanh thu') && !s.includes('60.000'));
});

// ── Ngân hàng ──
test('đổi ngân hàng: sai mật khẩu thì không lưu', async () => {
  await owner.get('/settings');
  const r = await owner.post('/settings/payment', bankForm({ password: 'sai-mat-khau-123' }));
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('Mật khẩu'));
  assert.strictEqual(config.BANK.ACCOUNT, '0123456789');
});

test('đổi ngân hàng đúng mật khẩu: bot dùng ngay cho QR, báo Telegram cho chủ shop, ghi nhật ký', async () => {
  sent.length = 0;
  await owner.get('/settings');
  const r = await owner.post('/settings/payment', bankForm());
  assert.strictEqual(r.status, 302);
  assert.deepStrictEqual(config.BANK, { BIN: '970436', ACCOUNT: '1029384756', ACCOUNT_NAME: 'TRAN THI B', NAME: 'Vietcombank' });
  assert.strictEqual(config.BANK2, null);
  assert.deepStrictEqual(config.EMAIL.FROM, ['vietcombank.com.vn']);
  const payload = paymentService.buildVietQRPayload({ bin: config.BANK.BIN, account: config.BANK.ACCOUNT, amount: 1000, content: 'PAYX' });
  assert.ok(payload.includes('1029384756'));
  assert.strictEqual(paymentService.generatePayment(8000).accountNumber, '1029384756');
  for (const id of [111, 444]) {
    const m = sent.find((s) => s.id === id);
    assert.ok(m && m.text.includes('ngân hàng') && m.text.includes('chushop'), 'báo cho ' + id);
  }
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'doi-ngan-hang'").get());
  assert.strictEqual(settings.get('bank1_account'), '1029384756', 'lưu trong database, khởi động lại vẫn giữ');
});

test('đổi ngân hàng nhưng giữ nguyên email ngân hàng cũ → cảnh báo tự xác nhận có thể ngừng', async () => {
  await owner.get('/settings');
  const r = await owner.post('/settings/payment', bankForm({ bank_bin: '970422', bank_email_from: 'vietcombank.com.vn' }));
  const page = await owner.get(r.location);
  assert.ok(page.text.includes('email ngân hàng'));
  assert.strictEqual(config.BANK.NAME, 'MB');
});

test('ngân hàng thứ 2 và mã BIN tự nhập; dữ liệu sai bị từ chối', async () => {
  await owner.get('/settings');
  let r = await owner.post('/settings/payment', bankForm({ bank2_bin: 'khac', bank2_bin_custom: '123456', bank2_name: 'Ngân hàng X', bank2_account: '99887766', bank2_account_name: 'Le Van C' }));
  assert.strictEqual(r.status, 302);
  assert.deepStrictEqual(config.BANK2, { BIN: '123456', ACCOUNT: '99887766', ACCOUNT_NAME: 'LE VAN C', NAME: 'Ngân hàng X' });
  assert.strictEqual(paymentService.getBanks().length, 2);
  for (const bad of [{ bank_account: '12' }, { bank_account: '12 34<script>' }, { bank_account_name: '' }, { bank_bin: 'khac', bank_bin_custom: '12ab' }, { bank_email_from: 'khong hop le' }]) {
    r = await owner.post('/settings/payment', bankForm(bad));
    assert.strictEqual(r.status, 400, JSON.stringify(bad));
  }
  r = await owner.post('/settings/payment', bankForm({ bank2_account: '' }));
  assert.strictEqual(config.BANK2, null, 'để trống số tài khoản 2 là tắt ngân hàng 2');
});

test('QR thử để quét trước khi lưu: ảnh PNG, chỉ chủ shop', async () => {
  const r = await owner.get('/settings/bank-qr.png?bin=970436&account=1029384756');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /image\/png/);
  assert.strictEqual((await owner.get('/settings/bank-qr.png?bin=abc&account=1')).status, 400);
  assert.strictEqual((await staff.get('/settings/bank-qr.png?bin=970436&account=1029384756')).status, 403);
});

// ── Gmail ──
test('Gmail: lưu trên CMS (cần mật khẩu), không bao giờ hiện lại mật khẩu ứng dụng, không ghi vào nhật ký', async () => {
  await owner.get('/settings');
  let r = await owner.post('/settings/gmail', { password: PASS, gmail_user: 'shop.rieng@gmail.com', gmail_app_password: 'abcd efgh ijkl mnop' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(config.EMAIL.USER, 'shop.rieng@gmail.com');
  assert.strictEqual(config.EMAIL.APP_PASSWORD, 'abcdefghijklmnop');
  const page = await owner.get('/settings');
  assert.ok(!page.text.includes('abcdefghijklmnop') && !page.text.includes('abcd efgh'));
  assert.ok(page.text.includes('Đã đặt'));
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes('abcdefgh'));
  r = await owner.post('/settings/gmail', { password: PASS, gmail_user: 'shop.rieng@gmail.com', gmail_app_password: '' });
  assert.strictEqual(config.EMAIL.APP_PASSWORD, 'abcdefghijklmnop', 'để trống = giữ mật khẩu cũ');
  r = await owner.post('/settings/gmail', { password: 'sai-mat-khau-123', gmail_user: 'ke.gian@gmail.com', gmail_app_password: 'x' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(config.EMAIL.USER, 'shop.rieng@gmail.com');
  r = await owner.post('/settings/gmail', { password: PASS, gmail_user: 'khong-phai-email', gmail_app_password: '' });
  assert.strictEqual(r.status, 400);
});

test('đọc Gmail bật/tắt theo cấu hình lúc chạy (đặt trên CMS là chạy, không cần khởi động lại)', async () => {
  let polls = 0;
  const oldUser = config.EMAIL.USER;
  config.EMAIL.USER = '';
  const { tick, stop } = emailPayment.start(bot, { poll: async () => { polls++; } });
  try {
    await tick();
    assert.strictEqual(polls, 0);
    assert.strictEqual(emailPayment.getHealth(), 'off');
    config.EMAIL.USER = oldUser;
    await tick();
    assert.strictEqual(polls, 1, 'đã có Gmail + mật khẩu + email ngân hàng → đọc thư');
    assert.strictEqual(emailPayment.getHealth(), 'ok');
  } finally { stop(); }
});

// ── ID admin ──
test('đổi ID Telegram admin (cần mật khẩu): bot báo cho cả ID cũ và mới; sao lưu gửi theo ID mới', async () => {
  sent.length = 0;
  await owner.get('/settings');
  assert.strictEqual((await owner.post('/settings/admin', { password: PASS, admin_id: 'abc' })).status, 400);
  const r = await owner.post('/settings/admin', { password: PASS, admin_id: '555' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(config.ADMIN_ID, 555);
  assert.strictEqual(config.BACKUP.CHAT_ID, 555);
  assert.ok(sent.some((s) => s.id === 111) && sent.some((s) => s.id === 555));
});

test('nhân viên bị chặn ở mọi phần cấu hình', async () => {
  await staff.get('/');
  for (const p of ['/settings/payment', '/settings/gmail', '/settings/admin']) {
    assert.strictEqual((await staff.post(p, { password: PASS, admin_id: '1' })).status, 403, p);
  }
  assert.strictEqual(config.ADMIN_ID, 555);
});

test('trang Cài đặt hiện cấu hình hiện tại (không lộ mật khẩu) và danh sách ngân hàng', async () => {
  const p = (await owner.get('/settings')).text;
  for (const s of ['Ngân hàng nhận tiền', '1029384756', 'Vietcombank', 'Timo', 'Gmail tự xác nhận', 'ID Telegram admin', '555']) assert.ok(p.includes(s), s);
});
