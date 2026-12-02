// Trang "Ví USDT" riêng (không lẫn giao dịch ngân hàng): tình trạng đọc ví, tổng theo kỳ, từng giao dịch kèm đơn,
// lọc khớp / không khớp, cộng ví cho tiền không khớp, đơn đang chờ USDT, nút đọc ví ngay
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-usdtp-'));
process.env.DB_PATH = path.join(tmp, 'up.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const settings = require('../src/services/settingsService');
const usdt = require('../src/services/usdtPayment');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const wallet = require('../src/services/walletService');
const { startTestCms } = require('./helpers/cmsClient');

const ADDR = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G';
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const chain = [];
let down = false;
usdt.setFetch(async () => {
  if (down) throw new Error('mất mạng');
  return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, data: chain.slice().reverse() }) };
});
const pay = (micro) => chain.push({ transaction_id: 'TX' + String(chain.length).padStart(60, 'a'), token_info: { address: USDT }, block_timestamp: db.prepare("SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS ms").get().ms,
  from: 'TPtKNQuP9goF725MLLvtF3smX9SaAs2SuR', to: ADDR, type: 'Transfer', value: String(micro) });

const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); } } };
let cms, owner, staff, pid, order;

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name, language) VALUES (900, 'Li', 'zh')").run();
  pid = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('Gemini', 80000, 1)").run().lastInsertRowid;
  db.prepare("INSERT INTO stock (product_id, data) VALUES (?, 'g-1')").run(pid);
  settings.set('usdt_address', ADDR);
  settings.set('usdt_enabled', '1');
  // 1 đơn đã trả USDT, 1 đơn đang chờ, 1 khoản tiền lạ
  order = orderService.create(900, pid, 1, 80000, 'PAYUP001');
  pay(usdt.useUsdt(order.id));
  const waiting = orderService.create(900, pid, 1, 90000, 'PAYUP002');
  usdt.useUsdt(waiting.id);
  pay(7000000);
  // 1 giao dịch ngân hàng để chắc trang Giao dịch không lẫn
  require('../src/services/transactionService').record({ messageId: 'mail-1', code: 'PAYBANK01', amount: 50000, result: 'delivered' });
  await usdt.poll(bot);
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  staffService.create({ username: 'nhanvien', password: 'MatKhau-Rat-Dai-1', role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  staff = cms.newClient(); await staff.login('nhanvien', 'MatKhau-Rat-Dai-1');
});
test.after(async () => { await cms.close(); });

test('chỉ chủ shop thấy trang Ví USDT trong menu', async () => {
  assert.ok((await owner.get('/')).text.includes('href="/usdt"'));
  assert.ok(!(await staff.get('/')).text.includes('href="/usdt"'));
  assert.strictEqual((await staff.get('/usdt')).status, 403);
});

test('trang Ví USDT: tình trạng đọc ví, tổng hôm nay, từng giao dịch kèm đơn + link TronScan, đơn đang chờ', async () => {
  const r = await owner.get('/usdt');
  assert.strictEqual(r.status, 200);
  const t = r.text;
  assert.ok(t.includes(ADDR) && /Đang đọc ví/.test(t), 'tình trạng');
  assert.ok(/9\.9701|9\.97/.test(t), 'tổng USDT hôm nay = 2.9701 + 7');
  assert.ok(t.includes(`/orders/${order.id}`) && /Đã giao/.test(t), 'giao dịch khớp đơn');
  assert.ok(/7\.00 USDT/.test(t) && /Không khớp đơn/.test(t), 'tiền lạ');
  assert.ok(/tronscan\.org\/#\/transaction\/TX/.test(t), 'link TronScan');
  assert.ok(/Đơn đang chờ USDT/.test(t) && /PAYUP002|#\d+/.test(t), 'đơn đang chờ');
});

test('lọc: chỉ khớp đơn / chỉ không khớp', async () => {
  const m = await owner.get('/usdt?filter=matched');
  assert.ok(!/7\.00 USDT/.test(m.text) && m.text.includes(`/orders/${order.id}`));
  const u = await owner.get('/usdt?filter=unmatched');
  assert.ok(/7\.00 USDT/.test(u.text) && !u.text.includes(`href="/orders/${order.id}"`));
});

test('tiền không khớp: cộng vào ví khách ngay trên trang Ví USDT (1 lần)', async () => {
  const txn = db.prepare("SELECT id FROM payment_transactions WHERE result = 'usdt_unmatched'").get();
  await owner.get('/usdt');
  let r = await owner.post(`/usdt/credit/${txn.id}`, { telegram_id: '900' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(wallet.getBalance(900), 189000, '7 USDT × 27.000');
  r = await owner.post(`/usdt/credit/${txn.id}`, { telegram_id: '900' });
  assert.strictEqual(wallet.getBalance(900), 189000, 'không cộng 2 lần');
  assert.ok(/Đã cộng vào ví/.test((await owner.get('/usdt')).text));
});

test('trang Giao dịch (ngân hàng) không còn lẫn USDT', async () => {
  const r = await owner.get('/transactions');
  assert.ok(r.text.includes('PAYBANK01') && !/USDT vào không khớp đơn/.test(r.text) && !/tron:/.test(r.text));
  assert.ok(r.text.includes('href="/usdt"'), 'có lối sang trang Ví USDT');
});

test('nút "Đọc ví ngay"; mất mạng thì trang báo lỗi đọc ví', async () => {
  pay(usdt.useUsdt(db.prepare("SELECT id FROM orders WHERE payment_code = 'PAYUP002'").get().id));
  db.prepare("INSERT INTO stock (product_id, data) VALUES (?, 'g-2')").run(pid);
  let r = await owner.post('/usdt/poll', {});
  assert.strictEqual(r.status, 302);
  assert.strictEqual(db.prepare("SELECT status FROM orders WHERE payment_code = 'PAYUP002'").get().status, 'delivered');
  down = true;
  r = await owner.post('/usdt/poll', {});
  assert.strictEqual(r.status, 302);
  assert.ok(/mất mạng/.test((await owner.get('/usdt')).text));
  down = false;
});


test('CMS sửa hướng dẫn đơn USDT với biến số tiền, kiểm tra dữ liệu trước khi lưu', async () => {
  await owner.get('/usdt');
  let result=await owner.post('/usdt/order-settings',{note:'Cần nhận đúng {amount} USDT. Phí riêng. Hết hạn sau {minutes} phút.',note_zh:'请支付 {amount} USDT，{minutes} 分钟。'});
  assert.strictEqual(result.status,302);
  assert.strictEqual(usdt.orderInstructions(3930000,30,'vi'),'Cần nhận đúng 3.93 USDT. Phí riêng. Hết hạn sau 30 phút.');
  assert.ok(usdt.orderInstructions(1150000,60,'zh').includes('1.15 USDT'));
  assert.ok((await owner.get('/usdt')).text.includes('name="note_zh"'));
  const previous=usdt.orderNotes().vi;
  result=await owner.post('/usdt/order-settings',{note:'Chuyển 3.93 USDT',note_zh:''});
  assert.strictEqual(result.status,400);
  assert.strictEqual(usdt.orderNotes().vi,previous);
  await staff.get('/');
  assert.strictEqual((await staff.post('/usdt/order-settings',{note:'{amount}'})).status,403);
});


test('nạp ví lưu được 1200 ký tự, lỗi giữ nội dung nhập và không đổi cấu hình đã lưu', async () => {
  await owner.get('/usdt');
  const prefix='Cần nhận {amount} USDT trong {minutes} phút. ';
  const note=prefix+'x'.repeat(1200-prefix.length);
  assert.ok(note.length>350 && note.length<=1200);
  let result=await owner.post('/usdt/topup-settings',{minutes:'30',note});
  assert.strictEqual(result.status,302);
  assert.strictEqual(usdt.topupSettings().note,note);
  const full='x'.repeat(1200);
  assert.strictEqual((await owner.post('/usdt/topup-settings',{minutes:'1440',note:full})).status,302);
  assert.strictEqual(usdt.topupSettings().note.length,1200);
  const tooLong='<b>Giữ lại nội dung của tôi</b>'+'x'.repeat(1201);
  result=await owner.post('/usdt/topup-settings',{minutes:'30',note:tooLong});
  assert.strictEqual(result.status,400);
  assert.ok(result.text.includes('tối đa 1200 ký tự'));
  assert.ok(result.text.includes('&lt;b&gt;Giữ lại nội dung của tôi&lt;/b&gt;'));
  assert.strictEqual(usdt.topupSettings().note,full);
  assert.strictEqual(usdt.topupSettings().minutes,1440);
  result=await owner.post('/usdt/topup-settings',{minutes:'0',note:'Giữ nội dung khi thời hạn sai'});
  assert.strictEqual(result.status,400);
  assert.ok(result.text.includes('Giữ nội dung khi thời hạn sai'));
  assert.strictEqual(usdt.topupSettings().minutes,1440);
  assert.ok((await owner.get('/usdt')).text.includes('maxlength="1200"'));
  await staff.get('/');
  assert.strictEqual((await staff.post('/usdt/topup-settings',{minutes:'30',note:'Khác'})).status,403);
});


test('hướng dẫn nạp ví có tiếng Trung riêng, lỗi giữ cả hai ô và form cũ giữ bản Trung', async () => {
  await owner.get('/usdt');
  const vi='Cần nhận {amount} USDT.';
  const zh='请支付 {amount} USDT，{minutes} 分钟。';
  assert.strictEqual((await owner.post('/usdt/topup-settings',{minutes:'30',note:vi,note_zh:zh})).status,302);
  assert.strictEqual(usdt.topupSettings().noteZh,zh);
  assert.ok((await owner.get('/usdt')).text.includes('name="note_zh" maxlength="1200"'));
  await owner.post('/usdt/topup-settings',{minutes:'60',note:vi});
  assert.strictEqual(usdt.topupSettings().noteZh,zh);
  const invalid='中文'.repeat(601);
  const result=await owner.post('/usdt/topup-settings',{minutes:'30',note:vi,note_zh:invalid});
  assert.strictEqual(result.status,400);
  assert.ok(result.text.includes('tiếng Trung tối đa 1200'));
  assert.ok(result.text.includes(invalid));
  assert.ok(result.text.includes(vi));
  assert.strictEqual(usdt.topupSettings().minutes,60);
  assert.strictEqual(usdt.topupSettings().noteZh,zh);
});
