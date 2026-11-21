// Nội dung chuyển khoản TRANO + 6 ký tự cho cả mua hàng và nạp ví (không còn chữ PAY/NAP); mã cũ vẫn nhận
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-trano-'));
process.env.DB_PATH = path.join(tmp, 'trano.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const tc = require('../src/utils/transferCode');
const paymentService = require('../src/services/paymentService');
const wallet = require('../src/services/walletService');
const orderService = require('../src/services/orderService');
const email = require('../src/services/emailPayment');

const sent = [];
const bot = { telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } };
let seq = 0;
const mail = (content, amount) => email.handleEmail(bot, { messageId: 'm' + (++seq), subject: '', text: `TK 0123 vừa tăng ${amount.toLocaleString('de-DE')} VND. Mô tả: ${content}` });
let pid;

test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
  pid = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('GPT', 50000, 1)").run().lastInsertRowid;
  for (let i = 0; i < 3; i++) db.prepare("INSERT INTO stock (product_id, data) VALUES (?, ?)").run(pid, 'acc' + i);
});

test('mã mới: TRANO + 6 ký tự, không chứa PAY/NAP, không có chữ dễ nhầm O/0 I/1', () => {
  for (let i = 0; i < 50; i++) {
    const c = tc.newCode();
    assert.match(c, /^TRANO[A-HJ-NP-Z2-9]{6}$/);
  }
  assert.match(paymentService.generatePayment(50000, 0).paymentCode, /^TRANO[A-Z0-9]{6}$/);
  assert.match(wallet.createTopup(700, 50000).code, /^TRANO[A-Z0-9]{6}$/);
});

test('đọc mã trong email: "TRANOABC234", "trano abc234", "TRANO-ABC234"; mã cũ PAY/NAP vẫn đọc được', () => {
  assert.strictEqual(tc.extract('ND: TRANOABC234 chuyen tien'), 'TRANOABC234');
  assert.strictEqual(tc.extract('nd: trano abc234'), 'TRANOABC234');
  assert.strictEqual(tc.extract('MBVCB.123.TRANO-ABC234.CT'), 'TRANOABC234');
  assert.strictEqual(email.extractCode('Mô tả: PAY ABC123'), 'PAYABC123');
  assert.strictEqual(email.extractCode('Mô tả: NAPABC123'), 'NAPABC123');
});

test('tiền vào với mã TRANO của lệnh NẠP → cộng ví (không nhầm thành đơn hàng)', async () => {
  const t = wallet.createTopup(700, 100000);
  const before = wallet.getBalance(700);
  assert.strictEqual(await mail(t.code, 100000), 'topup');
  assert.strictEqual(wallet.getBalance(700), before + 100000);
});

test('tiền vào với mã TRANO của ĐƠN MUA → giao hàng (không nhầm thành nạp ví)', async () => {
  const pay = paymentService.generatePayment(50000, 0);
  const o = orderService.create(700, pid, 1, 50000, pay.paymentCode);
  const before = wallet.getBalance(700);
  assert.strictEqual(await mail(pay.paymentCode, 50000), 'delivered');
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  assert.strictEqual(wallet.getBalance(700), before);
});

test('mã TRANO không có trong hệ thống → không cộng, không giao, báo chủ shop', async () => {
  sent.length = 0;
  assert.strictEqual(await mail('TRANOZZZ999', 50000), 'not_found');
  assert.ok(sent.some((s) => s.id === 111));
});

test('đơn tạo TRƯỚC khi đổi (mã PAY…) vẫn tự giao', async () => {
  const o = orderService.create(700, pid, 1, 50000, 'PAYOLD001'.slice(0, 9));
  assert.strictEqual(await mail(o.payment_code, 50000), 'delivered');
});

test('QR nạp tiền có nút "💰 Kiểm tra số dư ví"', async () => {
  const fb = { actions: [], commands: {} };
  const b = new Proxy({ telegram: bot.telegram }, { get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => fb.actions.push({ pt, fn }) : p === 'command' ? (n, fn) => { fb.commands[n] = fn; } : () => {}) });
  require('../src/commands/nap')(b);
  const photos = [];
  const ctx = { from: { id: 700 }, chat: { id: 700 }, message: { text: '/nap 50000' }, replyWithPhoto: async (p, o) => photos.push(o), replyWithHTML: async () => {} };
  await fb.commands.nap(ctx);
  assert.ok(/TRANO[A-Z0-9]{6}/.test(photos[0].caption));
  assert.ok(JSON.stringify(photos[0].reply_markup).includes('home_wallet') && /Kiểm tra số dư ví/.test(JSON.stringify(photos[0].reply_markup)));
});
