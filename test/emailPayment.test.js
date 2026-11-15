const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

// DB tạm, không đụng data/shop.db thật
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const email = require('../src/services/emailPayment');

const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); } } };

db.prepare("INSERT INTO users (telegram_id, username, full_name) VALUES (222, 'k', 'Khach')").run();
const addStock = (n) => { for (let i = 0; i < n; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run(`acc${i}|pw`); };
let seq = 0;
const newOrder = (price = 8000) => {
  const code = 'PAYTST' + String(++seq).padStart(3, '0');
  return orderService.create(222, 1, 1, price, code);
};

test('extractCode', () => {
  assert.strictEqual(email.extractCode('ND: chuyen tien payab12cd xin cam on'), 'PAYAB12CD');
  assert.strictEqual(email.extractCode('khong co ma'), null);
  assert.strictEqual(email.extractCode('XPAYAB12CD'), null);
});

test('extractAmount', () => {
  assert.strictEqual(email.extractAmount('Số dư tăng +50,000 VND. Số dư cuối: 1,250,000 VND'), 50000);
  assert.strictEqual(email.extractAmount('Số tiền: 8.000 VND. Số dư: 9.000.000 VND'), 8000);
  assert.strictEqual(email.extractAmount('Số dư: 9.000.000 VND'), null);
  assert.strictEqual(email.extractAmount('chuyen 12345 dong'), null);
  assert.strictEqual(email.extractAmount('abc 70000 xyz', String.raw`(\d+) xyz`), 70000);
});

test('isAuthentic chống giả mạo', () => {
  const ok = 'mx.google.com; dkim=pass header.i=@mbbank.com.vn header.s=sel; spf=pass';
  const spoof = 'mx.google.com; dkim=fail header.i=@mbbank.com.vn; spf=pass smtp.mailfrom=evil.com';
  const other = 'mx.google.com; dkim=pass header.i=@evil.com';
  assert.ok(email.isAuthentic(ok, ['mbbank.com.vn']));
  assert.ok(email.isAuthentic(ok, ['no-reply@mbbank.com.vn']));
  assert.ok(!email.isAuthentic(spoof, ['mbbank.com.vn']));
  assert.ok(!email.isAuthentic(other, ['mbbank.com.vn']));
  assert.ok(!email.isAuthentic(undefined, ['mbbank.com.vn']));
});

test('đủ tiền -> giao hàng', async () => {
  addStock(5);
  const o = newOrder(8000);
  const r = await email.handleEmail(bot, { messageId: 'm1', subject: 'Biến động số dư', text: `+8,000 VND ND: ${o.payment_code}` });
  assert.strictEqual(r, 'delivered');
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  assert.ok(sent.some((s) => s.id === 222));
});

test('thiếu tiền -> không giao', async () => {
  const o = newOrder(8000);
  const r = await email.handleEmail(bot, { messageId: 'm2', subject: '', text: `+5,000 VND ${o.payment_code}` });
  assert.strictEqual(r, 'underpaid');
  assert.strictEqual(orderService.getById(o.id).status, 'pending');
});

test('không đọc được tiền -> không giao', async () => {
  const o = newOrder(8000);
  const r = await email.handleEmail(bot, { messageId: 'm3', subject: '', text: `ND ${o.payment_code}` });
  assert.strictEqual(r, 'no_amount');
  assert.strictEqual(orderService.getById(o.id).status, 'pending');
});

test('trả hai lần -> không giao lần hai', async () => {
  const o = newOrder(8000);
  await email.handleEmail(bot, { messageId: 'm4', subject: '', text: `+8,000 VND ${o.payment_code}` });
  const r = await email.handleEmail(bot, { messageId: 'm5', subject: '', text: `+8,000 VND ${o.payment_code}` });
  assert.strictEqual(r, 'not_pending');
});

test('mã lạ -> báo admin; email thường -> bỏ qua', async () => {
  sent.length = 0;
  assert.strictEqual(await email.handleEmail(bot, { messageId: 'm6', subject: '', text: '+8,000 VND PAYZZZZZZ' }), 'not_found');
  assert.ok(sent.some((s) => s.id === 111));
  assert.strictEqual(await email.handleEmail(bot, { messageId: 'm7', subject: 'Khuyến mãi', text: 'hello' }), 'no_code');
});

test('hết hàng nhưng đã nhận tiền -> markPaid + báo admin', async () => {
  db.prepare('DELETE FROM stock').run();
  sent.length = 0;
  const o = newOrder(8000);
  const r = await email.handleEmail(bot, { messageId: 'm8', subject: '', text: `+8,000 VND ${o.payment_code}` });
  assert.strictEqual(r, 'paid_no_stock');
  assert.strictEqual(orderService.getById(o.id).status, 'paid');
  assert.ok(sent.some((s) => s.id === 111));
});

test('tiền ra / giảm -> không giao hàng, báo admin', async () => {
  sent.length = 0;
  addStock(3);
  for (const [i, txt] of [
    '-8,000 VND chuyển đi',
    'Số tiền giảm: 8,000 VND',
    'Ghi nợ 8,000 VND',
  ].entries()) {
    const o = newOrder(8000);
    const r = await email.handleEmail(bot, { messageId: 'out' + i, subject: '', text: `${txt} ND ${o.payment_code}` });
    assert.strictEqual(r, 'outgoing_suspect', txt);
    assert.strictEqual(orderService.getById(o.id).status, 'pending');
  }
  assert.ok(sent.some((s) => s.id === 111));
  // tiền vào bình thường không bị nhầm
  assert.ok(!email.looksOutgoing('Số dư tăng +8,000 VND. Số dư cuối: 1,000,000 VND'));
});

test('định dạng email Timo thật: "vừa tăng 60.000 VND ... Mô tả: PAYxxxxxx"', async () => {
  const timoIn = 'Tài khoản Spend Account vừa tăng 60.000 VND vào 14/11/2026 19:21. Số dư hiện tại: 1.045.482 VND. Mô tả: PAYTSTAAA.';
  const timoOut = 'Tài khoản Spend Account vừa giảm 60.000 VND vào 14/11/2026 19:21. Số dư hiện tại: 1.045.482 VND. Mô tả: PAYTSTAAA.';
  assert.strictEqual(email.extractAmount(timoIn), 60000);
  assert.ok(!email.looksOutgoing(timoIn));
  assert.ok(email.looksOutgoing(timoOut));
  // đầu-cuối: đơn 60.000đ
  addStock(1);
  const o = orderService.create(222, 1, 1, 60000, 'PAYTSTAAA');
  const r = await email.handleEmail(bot, { messageId: 'timo1', subject: 'Thông báo thay đổi số dư tài khoản', text: timoIn });
  assert.strictEqual(r, 'delivered');
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
});

test('đơn quá hạn -> expired; đơn mới không bị; trả muộn vẫn được giao', async () => {
  addStock(2);
  const fresh = newOrder(8000);
  const old = newOrder(8000);
  db.prepare("UPDATE orders SET created_at = datetime('now', '-30 minutes') WHERE id = ?").run(old.id);

  const expired = orderService.expireOld(15);
  assert.deepStrictEqual(expired.map((o) => o.id), [old.id]);
  assert.strictEqual(orderService.getById(old.id).status, 'expired');
  assert.strictEqual(orderService.getById(fresh.id).status, 'pending');
  assert.ok(!orderService.getAllPending().some((o) => o.id === old.id), 'đơn hết hạn không còn nằm trong /pending');

  // khách chuyển khoản muộn vào đơn đã hết hạn -> vẫn giao
  const r = await email.handleEmail(bot, { messageId: 'late1', subject: '', text: `vừa tăng 8.000 VND. Mô tả: ${old.payment_code}` });
  assert.strictEqual(r, 'delivered');
  assert.strictEqual(orderService.getById(old.id).status, 'delivered');
});
