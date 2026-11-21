// Ví và nạp tiền: sổ cái, nạp tự động qua email, tiền thừa/thiếu/trùng vào ví, trả bằng số dư, CMS điều chỉnh
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-wal-'));
process.env.DB_PATH = path.join(tmp, 'wal.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';

const db = require('../src/database');
const wallet = require('../src/services/walletService');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const email = require('../src/services/emailPayment');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [], photos = [];
const telegram = { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } };
const bot = { telegram };
let cms, owner, staff, seq = 0;
const balance = (id) => wallet.getBalance(id);
const toUser = (id) => sent.filter((s) => s.id === id).map((s) => s.text).join('\n');
const addStock = (pid, n) => { for (let i = 0; i < n; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, `acc-${pid}-${++seq}`); };
const newOrder = (uid, price = 8000, pid = 1) => orderService.create(uid, pid, 1, price, 'PAYV' + String(++seq).padStart(5, '0'));
const mail = (code, amount, id) => email.handleEmail(bot, { messageId: id || 'm' + (++seq), subject: '', text: `vừa tăng ${amount.toLocaleString('de-DE')} VND. Mô tả: ${code}` });

function fakeTelegramBot() {
  const actions = [], commands = {};
  const b = new Proxy({ telegram }, {
    get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => actions.push({ pattern: pt, fn }) : p === 'command' ? (n, fn) => { commands[n] = fn; } : () => {}),
  });
  return { b, actions, commands };
}
const ctxFor = (id, extra = {}) => {
  const log = { replies: [], answers: [], photos: [] };
  return { log, telegram, from: { id, first_name: 'Lan' }, chat: { type: 'private' },
    reply: async (t, e) => log.replies.push({ t, e }), replyWithHTML: async (t, e) => log.replies.push({ t, e }),
    replyWithPhoto: async (p, o) => { log.photos.push({ p, o }); photos.push(o); }, answerCbQuery: async (t) => log.answers.push(t), ...extra };
};
const press = async (fb, data, uid) => {
  const a = fb.actions.find((x) => (typeof x.pattern === 'string' ? x.pattern === data : x.pattern.test(data)));
  assert.ok(a, 'không có handler ' + data);
  const ctx = ctxFor(uid, { match: typeof a.pattern === 'string' ? [data] : data.match(a.pattern) });
  await a.fn(ctx);
  return ctx;
};

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan'), (701, 'Minh'), (702, 'Hoa')").run();
  staffService.create({ username: 'chushop', password: PASS, role: 'owner', telegramId: '444' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

// ── Sổ cái ──
test('sổ cái: cộng/trừ ghi số dư sau giao dịch; không trừ quá số dư; cùng mã tham chiếu chỉ cộng một lần', () => {
  wallet.credit(702, 50000, 'adjust', { ref: 'thu:1', note: 'thử' });
  wallet.debit(702, 20000, 'purchase', { ref: 'order:x' });
  assert.strictEqual(balance(702), 30000);
  const h = wallet.history(702);
  assert.deepStrictEqual(h.map((r) => [r.amount, r.balance_after]), [[-20000, 30000], [50000, 50000]]);
  assert.throws(() => wallet.debit(702, 30001, 'purchase'), /không đủ/);
  assert.strictEqual(balance(702), 30000);
  assert.strictEqual(wallet.credit(702, 10000, 'topup', { ref: 'email:same' }), true);
  assert.strictEqual(wallet.credit(702, 10000, 'topup', { ref: 'email:same' }), false, 'trùng mã tham chiếu → bỏ qua');
  assert.strictEqual(balance(702), 40000);
  assert.throws(() => wallet.credit(702, -5, 'adjust'), /lớn hơn 0/);
});

// ── Nạp tiền ──
test('nạp tiền: /nap tạo mã TRANO + QR; email về thì TỰ cộng đúng số tiền thực nhận, báo khách và admin', async () => {
  const fb = fakeTelegramBot();
  require('../src/commands/nap')(fb.b);
  const ctx = ctxFor(700, { message: { text: '/nap 50000' } });
  await fb.commands.nap(ctx);
  assert.strictEqual(ctx.log.photos.length, 1);
  const code = (ctx.log.photos[0].o.caption.match(/TRANO[A-Z0-9]{6}/) || [])[0];
  assert.ok(code, 'có mã nạp trong chú thích QR');
  sent.length = 0;
  assert.strictEqual(await mail(code, 50000), 'topup');
  assert.strictEqual(balance(700), 50000);
  assert.ok(/Đã nạp 50\.000đ/.test(toUser(700)) && /50\.000đ/.test(toUser(700)));
  assert.ok(sent.some((s) => s.id === 111 && /NẠP VÍ/.test(s.text)));
  assert.strictEqual(db.prepare('SELECT status FROM topups WHERE code = ?').get(code).status, 'paid');
  // chuyển khác số đã đặt → cộng đúng số thực nhận
  const t2 = wallet.createTopup(700, 100000);
  await mail(t2.code, 30000);
  assert.strictEqual(balance(700), 80000);
});

test('/nap: số tiền sai báo hướng dẫn; mã nạp lạ thì báo admin, không cộng', async () => {
  const fb = fakeTelegramBot();
  require('../src/commands/nap')(fb.b);
  for (const t of ['/nap', '/nap abc', '/nap 5000', '/nap 999999999']) {
    const ctx = ctxFor(700, { message: { text: t } });
    await fb.commands.nap(ctx);
    assert.strictEqual(ctx.log.photos.length, 0, t);
  }
  const before = balance(700);
  assert.strictEqual(await mail('NAPZZZZZZ', 50000), 'not_found');
  assert.strictEqual(balance(700), before);
});

test('email nạp cùng một thư xử lý hai lần chỉ cộng một lần', async () => {
  const t = wallet.createTopup(701, 50000);
  await mail(t.code, 50000, 'trung-1');
  await mail(t.code, 50000, 'trung-1');
  assert.strictEqual(balance(701), 50000);
});

// ── Tiền lệch vào ví ──
test('chuyển THỪA: giao hàng và cộng phần thừa vào ví', async () => {
  addStock(1, 1);
  const o = newOrder(702, 8000);
  const before = balance(702);
  assert.strictEqual(await mail(o.payment_code, 10000), 'delivered');
  assert.strictEqual(balance(702), before + 2000);
  assert.ok(/thừa 2\.000đ/.test(toUser(702)));
});

test('chuyển THIẾU: không giao, số đã chuyển vào ví, khách được hướng dẫn trả bằng số dư', async () => {
  const o = newOrder(702, 60000);
  const before = balance(702);
  sent.length = 0;
  assert.strictEqual(await mail(o.payment_code, 50000), 'underpaid');
  assert.strictEqual(orderService.getById(o.id).status, 'pending');
  assert.strictEqual(balance(702), before + 50000);
  assert.ok(/thiếu/i.test(toUser(702)) && /số dư/i.test(toUser(702)));
});

test('chuyển TRÙNG cho đơn đã giao: cộng vào ví; nghi tiền ra thì không cộng', async () => {
  addStock(1, 1);
  const o = newOrder(701, 8000);
  await mail(o.payment_code, 8000);
  const before = balance(701);
  assert.strictEqual(await mail(o.payment_code, 8000), 'not_pending');
  assert.strictEqual(balance(701), before + 8000);
  const o2 = newOrder(701, 8000);
  await email.handleEmail(bot, { messageId: 'ra-1', subject: '', text: `vừa giảm 8.000 VND. Mô tả: ${o2.payment_code}` });
  assert.strictEqual(balance(701), before + 8000);
});

// ── Trả bằng số dư ──
test('trả bằng số dư: có nút khi đủ tiền; bấm là trừ ví và giao ngay; bấm hai lần chỉ trừ một lần', async () => {
  const fb = fakeTelegramBot();
  require('../src/handlers/quantitySelect')(fb.b);
  addStock(1, 3);
  wallet.credit(700, 100000, 'adjust', { ref: 'thu:2' });
  const ctx = await press(fb, 'qty_1_1', 700);
  const kb = JSON.stringify(ctx.log.photos[0].o.reply_markup);
  const m = kb.match(/paywallet_(\d+)/);
  assert.ok(m, 'có nút trả bằng số dư');
  const before = balance(700);
  sent.length = 0;
  await Promise.all([press(fb, `paywallet_${m[1]}`, 700), press(fb, `paywallet_${m[1]}`, 700)]);
  assert.strictEqual(balance(700), before - 8000, 'chỉ trừ một lần');
  assert.strictEqual(orderService.getById(Number(m[1])).status, 'delivered');
  assert.ok(sent.some((s) => s.id === 700 && /acc-1-/.test(s.text)), 'giao hàng cho khách');
});

test('trả bằng số dư: không đủ tiền thì báo, hết hàng thì hoàn lại ví; người khác không trả hộ được', async () => {
  const fb = fakeTelegramBot();
  require('../src/handlers/quantitySelect')(fb.b);
  const poor = newOrder(701, 9999999);
  let ctx = await press(fb, `paywallet_${poor.id}`, 701);
  assert.ok(ctx.log.answers.concat(ctx.log.replies.map((r) => r.t)).some((t) => /không đủ/.test(t)));
  db.prepare('DELETE FROM stock WHERE product_id = 3 AND is_sold = 0').run();
  const noStock = newOrder(700, 8000, 3);
  const before = balance(700);
  ctx = await press(fb, `paywallet_${noStock.id}`, 700);
  assert.strictEqual(balance(700), before, 'không trừ ví khi hết hàng');
  assert.ok(ctx.log.answers.concat(ctx.log.replies.map((r) => r.t)).some((t) => /hết hàng|Không đủ hàng/.test(t)));
  const other = newOrder(701, 8000);
  ctx = await press(fb, `paywallet_${other.id}`, 700);
  assert.strictEqual(orderService.getById(other.id).status, 'pending');
});

// ── CMS ──
test('CMS: danh sách khách có số dư; chi tiết có lịch sử ví (nhân viên xem được)', async () => {
  const list = await staff.get('/customers');
  assert.ok(list.text.includes('Số dư'));
  const d = await staff.get('/customers/700');
  assert.ok(d.text.includes('Lịch sử ví') && d.text.includes('Nạp tiền'));
});

test('CMS: chỉ chủ shop điều chỉnh ví, phải có lý do + mật khẩu; báo khách và chủ shop; không trừ quá số dư', async () => {
  await owner.get('/customers/702');
  const before = balance(702);
  let r = await owner.post('/customers/702/wallet', { amount: '15000', reason: 'Hoàn tiền đơn lỗi', password: 'sai-mat-khau-1' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/customers/702/wallet', { amount: '15000', reason: '', password: PASS });
  assert.strictEqual(r.status, 400);
  sent.length = 0;
  r = await owner.post('/customers/702/wallet', { amount: '15000', reason: 'Hoàn tiền đơn lỗi', password: PASS });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(balance(702), before + 15000);
  assert.ok(/Hoàn tiền đơn lỗi/.test(toUser(702)));
  assert.ok(sent.some((s) => s.id === 444 && /ví/.test(s.text)));
  r = await owner.post('/customers/702/wallet', { amount: '-999999999', reason: 'trừ', password: PASS });
  assert.strictEqual(r.status, 400);
  assert.strictEqual((await staff.post('/customers/702/wallet', { amount: '1000', reason: 'x', password: PASS })).status, 403);
  assert.strictEqual(balance(702), before + 15000);
});
