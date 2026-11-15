const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-tx-'));
process.env.DB_PATH = path.join(tmp, 'tx.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const email = require('../src/services/emailPayment');
const transactionService = require('../src/services/transactionService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const bot = { telegram: { sendMessage: async () => {} } };
let seq = 0;
const newOrder = (price = 8000) => orderService.create(700, 1, 1, price, 'PAYT' + String(++seq).padStart(5, '0'));
const txOf = (mid) => db.prepare('SELECT * FROM payment_transactions WHERE message_id = ?').get(mid);

test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'k')").run();
  for (let i = 0; i < 3; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run('a' + i);
});

test('email đủ tiền → giao dịch "delivered" có số tiền, mã, đơn', async () => {
  const o = newOrder();
  const r = await email.handleEmail(bot, { messageId: 'tx1', subject: '', text: `vừa tăng 8.000 VND. Mô tả: ${o.payment_code}` });
  assert.strictEqual(r, 'delivered');
  const t = txOf('tx1');
  assert.strictEqual(t.result, 'delivered');
  assert.strictEqual(t.amount, 8000);
  assert.strictEqual(t.code, o.payment_code);
  assert.strictEqual(t.order_id, o.id);
});

test('thiếu tiền → "underpaid"; mã lạ → "not_found" (không có đơn)', async () => {
  const o = newOrder(60000);
  assert.strictEqual(await email.handleEmail(bot, { messageId: 'tx2', subject: '', text: `vừa tăng 8.000 VND. Mô tả: ${o.payment_code}` }), 'underpaid');
  assert.strictEqual(txOf('tx2').result, 'underpaid');
  assert.strictEqual(txOf('tx2').amount, 8000);
  assert.strictEqual(await email.handleEmail(bot, { messageId: 'tx3', subject: '', text: 'vừa tăng 5.000 VND. Mô tả: PAYZZZZZZ' }), 'not_found');
  assert.strictEqual(txOf('tx3').result, 'not_found');
  assert.strictEqual(txOf('tx3').order_id, null);
});

test('email không có mã đơn thì không ghi; cùng email xử lý hai lần chỉ một dòng', async () => {
  await email.handleEmail(bot, { messageId: 'tx4', subject: 'Khuyến mãi', text: 'không có mã' });
  assert.strictEqual(txOf('tx4'), undefined);
  transactionService.record({ messageId: 'tx1', code: 'X', amount: 1, result: 'khac' });
  assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM payment_transactions WHERE message_id = 'tx1'").get().c, 1);
  assert.strictEqual(txOf('tx1').result, 'delivered', 'không bị ghi đè');
});

test('list: mới nhất trước, có phân trang', () => {
  const { rows, total } = transactionService.list({ pageSize: 2 });
  assert.strictEqual(total, 3);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].message_id, 'tx3');
});

test('trang Giao dịch: chủ shop xem được (kết quả tiếng Việt), nhân viên bị chặn', async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  const cms = await startTestCms({ bot });
  try {
    const owner = cms.newClient(); await owner.login('chushop', PASS);
    const staff = cms.newClient(); await staff.login('nhanvien', PASS);
    const r = await owner.get('/transactions');
    assert.strictEqual(r.status, 200);
    for (const s of ['Đã giao tự động', 'Chuyển thiếu', 'Không khớp đơn', 'PAYZZZZZZ', '8.000']) assert.ok(r.text.includes(s), s);
    assert.strictEqual((await staff.get('/transactions')).status, 403);
  } finally { await cms.close(); }
});
