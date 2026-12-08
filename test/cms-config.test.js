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

test('hướng dẫn VietQR: chủ shop lưu riêng 4 ô, nhân viên và thiếu CSRF bị chặn, kiểm tra độ dài trước khi ghi', async () => {
  const form = { order_note: 'Chuyển {amount}, mã {code}, {minutes} phút.', order_note_zh: '付款 {amount}，备注 {code}，{minutes} 分钟。',
    topup_note: 'Nạp {amount}, mã {code}, thời hạn {minutes}.', topup_note_zh: '充值 {amount}，备注 {code}，有效期 {minutes}。' };
  await staff.get('/');
  assert.strictEqual((await staff.post('/settings/vietqr-notes', form)).status, 403);
  await owner.get('/settings');
  assert.strictEqual((await owner.post('/settings/vietqr-notes', form, {csrf:false})).status, 403);
  const bank = JSON.stringify(config.BANK), beforeSent = sent.length;
  const r = await owner.post('/settings/vietqr-notes', form);
  assert.strictEqual(r.status, 302);
  for (const [key,value] of Object.entries(form)) assert.strictEqual(settings.get('vietqr_' + key), value);
  const html = (await owner.get(r.location)).text;
  assert.ok(html.includes('Đã lưu hướng dẫn VietQR') && html.includes('name="topup_note_zh"'));
  assert.strictEqual(JSON.stringify(config.BANK), bank);
  assert.strictEqual(sent.length, beforeSent, 'không gửi tin thật hoặc thay nơi nhận tiền khi lưu hướng dẫn');
  assert.strictEqual((await owner.post('/settings/vietqr-notes', {...form,order_note:'x'.repeat(1201)})).status,400);
  assert.strictEqual((await owner.post('/settings/vietqr-notes', {...form,topup_note:'{ammount}'})).status,400);
  assert.strictEqual(settings.get('vietqr_order_note'),form.order_note,'không ghi dở khi một ô không hợp lệ');
  assert.strictEqual((await owner.post('/settings/vietqr-notes', {...form,order_note:'x'.repeat(1200)})).status,302);
  await owner.post('/settings/vietqr-notes',form);
});

test('VietQR: hướng dẫn dài gửi dưới QR, escape HTML và không dùng tiếng Việt cho ô Trung để trống', async () => {
  const photo = [], text = [];
  const ctx = {replyWithPhoto:async(p,o)=>photo.push(o),replyWithHTML:async t=>text.push(t)};
  settings.set('vietqr_order_note','<b>{amount}</b> & {code}: {minutes}');
  await paymentService.sendQRWithInstructions(ctx, {}, {caption:'Thông tin đơn',parse_mode:'HTML'}, 'order', {amount:'60.000đ',code:'FAKE001',minutes:60},'vi');
  assert.ok(photo[0].caption.includes('&lt;b&gt;60.000đ&lt;/b&gt; &amp; FAKE001: 60'));
  settings.set('vietqr_order_note','x'.repeat(1200));
  await paymentService.sendQRWithInstructions(ctx, {}, {caption:'Thông tin đơn',parse_mode:'HTML'}, 'order', {amount:'60.000đ',code:'FAKE002',minutes:60},'vi');
  assert.strictEqual(photo[1].caption,'Thông tin đơn');
  assert.strictEqual(text[0],'x'.repeat(1200));
  settings.set('vietqr_order_note_zh','');
  assert.strictEqual(paymentService.instructions('order',{amount:'1đ',code:'FAKE003',minutes:60},'zh'),'');
  settings.set('vietqr_order_note','');
  assert.strictEqual(paymentService.instructions('order',{amount:'1đ',code:'FAKE003',minutes:60},'vi'),'');
});

test('CMS → bot VietQR: đơn và /nap nhận đúng số tiền, mã và thời hạn, QR vẫn khớp dữ liệu gốc', async () => {
  const form = {order_note:'TEST ORDER {amount} | {code} | {minutes}',order_note_zh:'',topup_note:'TEST TOPUP {amount} | {code} | {minutes}',topup_note_zh:'充值 {amount} | {code} | {minutes}'};
  await owner.get('/settings'); assert.strictEqual((await owner.post('/settings/vietqr-notes',form)).status,302);
  db.prepare("INSERT INTO users(telegram_id,full_name,language) VALUES(920,'Khách giả','vi'),(921,'测试','zh')").run();
  db.prepare("INSERT INTO stock(product_id,data) VALUES(1,'fake-vietqr-stock')").run();
  const actions=[];
  require('../src/handlers/quantitySelect')({action:(pattern,fn)=>actions.push({pattern,fn}),on:()=>{},telegram:bot.telegram});
  const photos=[],replies=[];
  const ctx={from:{id:920},chat:{id:920,type:'private'},session:{},match:['bank_1_1_0','1','1','0'],answerCbQuery:async()=>{},reply:async t=>replies.push(t),replyWithHTML:async t=>replies.push(t),replyWithPhoto:async(p,o)=>photos.push({p,o})};
  await actions.find(a=>a.pattern.test('bank_1_1_0')).fn(ctx);
  const order=db.prepare('SELECT * FROM orders WHERE user_id=920 ORDER BY id DESC LIMIT 1').get();
  assert.ok(order);
  const money=require('../src/utils/keyboard').formatPrice(order.total_price);
  assert.ok(photos[0].o.caption.includes(`TEST ORDER ${money} | ${order.payment_code} | ${config.ORDER_EXPIRE_MINUTES}`)||replies.some(t=>t.includes(`TEST ORDER ${money} | ${order.payment_code} | ${config.ORDER_EXPIRE_MINUTES}`)));
  assert.ok(JSON.stringify(photos[0].o.reply_markup).includes('cancel_order_'+order.id));
  const {PNG}=require('pngjs'),jsQR=require('jsqr');
  const png=PNG.sync.read(photos[0].p.source); const qr=jsQR(new Uint8ClampedArray(png.data),png.width,png.height).data;
  assert.ok(qr.includes(order.payment_code) && qr.includes(String(order.total_price)));
  await require('../src/commands/nap').sendTopup(ctx,50000);
  let topup=db.prepare('SELECT * FROM topups WHERE user_id=920 ORDER BY id DESC LIMIT 1').get();
  assert.ok(photos[1].o.caption.includes(`TEST TOPUP 50.000đ | ${topup.code} | Không giới hạn`));
  const ctxZh={...ctx,from:{id:921},chat:{id:921,type:'private'}};
  await require('../src/commands/nap').sendTopup(ctxZh,70000);
  topup=db.prepare('SELECT * FROM topups WHERE user_id=921 ORDER BY id DESC LIMIT 1').get();
  assert.ok(photos[2].o.caption.includes(`充值 70.000đ | ${topup.code} | 不限`));
  assert.strictEqual(db.prepare('SELECT balance FROM users WHERE telegram_id=920').get().balance,0,'chỉ tạo lệnh giả, không cộng tiền hay giao hàng');
});
