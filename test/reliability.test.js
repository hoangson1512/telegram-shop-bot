const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-rel-'));
process.env.DB_PATH = path.join(tmp, 'rel.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';

const config = require('../src/config');
const db = require('../src/database');
const orderService = require('../src/services/orderService');
const productService = require('../src/services/productService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const email = require('../src/services/emailPayment');

// ---- bot giả: ghi lại command / action / tin nhắn gửi đi ----
const commands = {};
const actions = [];
const sent = []; // { chatId, text }
let failUserSends = null; // null = gửi bình thường; hoặc hàm (chatId) => lỗi cần ném
const telegram = {
  sendMessage: async (chatId, text) => {
    const err = failUserSends && failUserSends(chatId);
    if (err) throw err;
    sent.push({ chatId, text });
  },
};
const fakeBot = new Proxy({ telegram }, {
  get: (target, prop) => {
    if (prop in target) return target[prop];
    if (prop === 'command') return (name, ...fns) => { commands[name] = fns; };
    if (prop === 'action') return (pattern, fn) => { actions.push({ pattern, fn }); };
    return () => {};
  },
});
for (const f of ['adminActions', 'quantitySelect', 'paymentConfirm']) require('../src/handlers/' + f)(fakeBot);

const mkCtx = (userId, extra = {}) => {
  const log = { answers: [], replies: [], photos: [] };
  return {
    log,
    from: { id: userId, first_name: 'Khach' },
    answerCbQuery: async (t) => log.answers.push(t),
    reply: async (t) => log.replies.push(t),
    replyWithHTML: async (t, extra2) => log.replies.push({ t, extra2 }),
    replyWithPhoto: async (photo, opts) => log.photos.push({ photo, caption: opts.caption }),
    editMessageText: async () => {},
    ...extra,
  };
};
const press = async (data, userId) => {
  for (const { pattern, fn } of actions) {
    const m = typeof pattern === 'string' ? (pattern === data ? [data] : null) : data.match(pattern);
    if (m) { const c = mkCtx(userId, { match: m, callbackQuery: { message: { text: '' } } }); await fn(c); return c.log; }
  }
  throw new Error('không có handler cho ' + data);
};
const runAdminCmd = async (name, text, userId = 111) => {
  const c = mkCtx(userId, { message: { text } });
  const [guard, handler] = commands[name];
  await guard(c, () => handler(c));
  return c.log;
};
const addStock = (productId, n) => { for (let i = 0; i < n; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(productId, `acc${i}|pw<&>${i}`); };
const user = (id) => db.prepare('INSERT OR IGNORE INTO users (telegram_id, full_name) VALUES (?, ?)').run(id, 'u' + id);
let seq = 0;
const newOrder = (userId, productId = 1, qty = 1, price = 8000) => {
  user(userId);
  return orderService.create(userId, productId, qty, price, 'PAYR' + String(++seq).padStart(5, '0'));
};

// ================= MỤC 3: liên kết đơn-hàng, gửi lỗi, /resend =================
test('giao hàng liên kết tài khoản với đơn và ghi nhận đã gửi', async () => {
  addStock(1, 3);
  failUserSends = null;
  const o = newOrder(222);
  const r = await deliverOrder(fakeBot, o.id);
  assert.strictEqual(r.success, true);
  assert.strictEqual(r.sent, true);
  assert.strictEqual(orderService.getById(o.id).delivery_sent, 1);
  assert.deepStrictEqual(productService.getOrderAccounts(o.id), r.accounts);
});

test('gửi cho khách thất bại: vẫn trừ kho, ghi delivery_sent=0, báo admin, /resend gửi lại được', async () => {
  failUserSends = (chatId) => (chatId === 222 ? { code: 403, description: 'Forbidden: bot was blocked by the user' } : null);
  sent.length = 0;
  const o = newOrder(222);
  const r = await deliverOrder(fakeBot, o.id);
  assert.strictEqual(r.success, true);
  assert.strictEqual(r.sent, false);
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  assert.strictEqual(orderService.getById(o.id).delivery_sent, 0);
  assert.strictEqual(productService.getOrderAccounts(o.id).length, 1, 'tài khoản vẫn được lưu để giao lại');
  const alert = sent.find((s) => s.chatId === 111);
  assert.ok(alert && alert.text.includes('/resend ' + o.id), 'phải báo admin và hướng dẫn /resend');

  // khách bỏ chặn bot -> /resend gửi được, và tin có escape ký tự đặc biệt trong mật khẩu
  failUserSends = null;
  sent.length = 0;
  const log = await runAdminCmd('resend', '/resend ' + o.id);
  assert.ok(String(log.replies[0].t || log.replies[0]).includes('Đã gửi lại'));
  assert.strictEqual(orderService.getById(o.id).delivery_sent, 1);
  const msg = sent.filter((s) => s.chatId === 222).map((s) => s.text).join(' ');
  assert.ok(msg.includes('&lt;&amp;&gt;'), 'mật khẩu có < & > phải được escape');
});

test('lỗi mạng thoáng qua: tự thử lại và vẫn gửi được', async () => {
  let n = 0;
  failUserSends = (chatId) => (chatId === 222 && n++ === 0 ? new Error('ETIMEDOUT') : null);
  const o = newOrder(222);
  const r = await deliverOrder(fakeBot, o.id);
  assert.strictEqual(r.sent, true);
  failUserSends = null;
});

test('email thanh toán: gửi thất bại thì không báo "tự động giao hàng thành công"', async () => {
  addStock(1, 1);
  failUserSends = (chatId) => (chatId === 222 ? { code: 403, description: 'blocked' } : null);
  sent.length = 0;
  const o = newOrder(222);
  const res = await email.handleEmail(fakeBot, { messageId: 'rel1', subject: '', text: 'vừa tăng 8.000 VND. Mô tả: ' + o.payment_code });
  assert.strictEqual(res, 'delivered_send_failed');
  assert.ok(!sent.some((s) => s.chatId === 111 && s.text.includes('Tự động giao hàng')));
  failUserSends = null;
});

test('/resend: đơn chưa giao, đơn cũ không có dữ liệu, người ngoài, sai cú pháp', async () => {
  const pending = newOrder(222);
  let log = await runAdminCmd('resend', '/resend ' + pending.id);
  assert.ok(String(log.replies[0]).includes('chưa được giao'));

  // đơn đã giao từ trước khi có tính năng liên kết (không có hàng gắn với đơn)
  const old = newOrder(222);
  db.prepare("UPDATE orders SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP WHERE id = ?").run(old.id);
  log = await runAdminCmd('resend', '/resend ' + old.id);
  assert.ok(String(log.replies[0].t || log.replies[0]).includes('Không tìm thấy tài khoản'));

  log = await runAdminCmd('resend', '/resend 999999');
  assert.ok(String(log.replies[0]).includes('không tồn tại'));
  log = await runAdminCmd('resend', '/resend');
  assert.ok(String(log.replies[0].t || log.replies[0]).includes('Cách dùng'));

  log = await runAdminCmd('resend', '/resend 1', 333);
  assert.ok(String(log.replies[0].t || log.replies[0]).includes('⛔'));
});

test('hết hàng: không trừ kho nửa chừng (giao dịch nguyên tử)', async () => {
  db.prepare('DELETE FROM stock').run();
  addStock(1, 1);
  const o = newOrder(222, 1, 2, 16000); // cần 2, kho chỉ có 1
  const before = db.prepare('SELECT COUNT(*) c FROM stock WHERE is_sold = 0').get().c;
  const r = orderService.confirmAndDeliver(o.id);
  assert.strictEqual(r.success, false);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE is_sold = 0').get().c, before);
  assert.strictEqual(orderService.getById(o.id).status, 'pending');
});

test('nâng cấp database cũ: thêm cột và gắn hàng đã bán vào đơn cũ', () => {
  const dbFile = path.join(tmp, 'old.db');
  const dbModule = path.resolve(__dirname, '../src/database.js').split(path.sep).join('/');
  const env = { ...process.env, DB_PATH: dbFile };
  // 1) tạo DB bản mới rồi "lùi" về schema cũ + thêm dữ liệu đã giao
  let r = spawnSync(process.execPath, ['-e', `
    const db = require('${dbModule}');
    db.exec('ALTER TABLE stock DROP COLUMN order_id; ALTER TABLE orders DROP COLUMN delivery_sent;');
    db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (5, 'k')").run();
    db.prepare("INSERT INTO orders (id, user_id, product_id, quantity, total_price, payment_code, status, delivered_at) VALUES (7, 5, 1, 1, 8000, 'PAYOLD001', 'delivered', '2026-01-01 10:00:00')").run();
    db.prepare("INSERT INTO stock (product_id, data, is_sold, sold_to, sold_at) VALUES (1, 'old|acc', 1, 5, '2026-01-01 10:00:00')").run();
    db.close();
  `], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  // 2) mở lại bằng code mới -> migration chạy
  r = spawnSync(process.execPath, ['-e', `
    const db = require('${dbModule}');
    const s = db.prepare("SELECT order_id FROM stock WHERE data = 'old|acc'").get();
    const o = db.prepare('SELECT delivery_sent FROM orders WHERE id = 7').get();
    console.log(JSON.stringify({ order_id: s.order_id, delivery_sent: o.delivery_sent }));
  `], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepStrictEqual(out, { order_id: 7, delivery_sent: 1 });
});

// ================= MỤC 4: báo admin khi Gmail lỗi / hồi phục =================
test('Gmail lỗi: lỗi thoáng qua không báo, lỗi kéo dài báo 1 lần, nhắc sau 6 giờ, báo hồi phục', async () => {
  const msgs = []; let t = 1_000_000;
  const h = email.createHealthTracker(async (m) => msgs.push(m), () => t);
  await h.fail(new Error('ETIMEDOUT')); await h.fail(new Error('ETIMEDOUT'));
  assert.strictEqual(msgs.length, 0, 'mới 2 lần lỗi chưa báo');
  await h.ok(); // thoáng qua rồi ổn lại
  assert.strictEqual(msgs.length, 0, 'chưa từng báo thì không báo hồi phục');

  await h.fail(new Error('ETIMEDOUT')); await h.fail(new Error('ETIMEDOUT')); await h.fail(new Error('ETIMEDOUT'));
  assert.strictEqual(msgs.length, 1);
  assert.ok(msgs[0].includes('KHÔNG tự giao'));
  await h.fail(new Error('ETIMEDOUT'));
  assert.strictEqual(msgs.length, 1, 'không báo lặp liên tục');
  t += 6 * 3600 * 1000 + 1;
  await h.fail(new Error('ETIMEDOUT'));
  assert.strictEqual(msgs.length, 2, 'nhắc lại sau 6 giờ');
  await h.ok();
  assert.strictEqual(msgs.length, 3);
  assert.ok(msgs[2].includes('Đã đọc lại được Gmail'));
});

test('Gmail lỗi đăng nhập (mật khẩu ứng dụng sai/thu hồi): báo ngay, escape nội dung lỗi', async () => {
  const msgs = [];
  const h = email.createHealthTracker(async (m) => msgs.push(m));
  await h.fail(Object.assign(new Error('Invalid credentials <script>'), { authenticationFailed: true }));
  assert.strictEqual(msgs.length, 1);
  assert.ok(msgs[0].includes('&lt;script&gt;'));
});

// ================= MỤC 5: chống spam đơn, giới hạn rộng, bấm nhầm =================
test('bấm lại cùng một đơn: gửi lại đúng QR cũ, không tạo đơn mới, không báo admin lần nữa', async () => {
  db.prepare('DELETE FROM stock').run();
  addStock(1, 20); user(400);
  failUserSends = null; sent.length = 0;

  const first = await press('qty_1_1', 400);
  assert.strictEqual(first.photos.length, 1);
  assert.strictEqual(orderService.countPendingByUser(400), 1);
  const adminMsgs1 = sent.filter((s) => s.chatId === 111).length;
  assert.strictEqual(adminMsgs1, 1);

  const again = await press('qty_1_1', 400);
  assert.strictEqual(orderService.countPendingByUser(400), 1, 'không tạo đơn thứ hai');
  assert.ok(again.photos[0].caption.includes('đã có đơn này'));
  const code = db.prepare('SELECT payment_code FROM orders WHERE user_id = 400').get().payment_code;
  assert.ok(again.photos[0].caption.includes(code), 'QR gửi lại phải cùng mã đơn');
  assert.strictEqual(sent.filter((s) => s.chatId === 111).length, adminMsgs1, 'admin không bị báo lại');
});

test('bấm hai lần cùng lúc (double-tap) vẫn chỉ tạo một đơn', async () => {
  user(401);
  await Promise.all([press('qty_1_1', 401), press('qty_1_1', 401)]);
  assert.strictEqual(orderService.countPendingByUser(401), 1);
});

test('giới hạn đơn chờ rộng: vượt mới chặn, có nút hủy hết, hủy xong đặt lại được', async () => {
  user(402);
  const old = config.ORDER_MAX_PENDING_PER_USER;
  config.ORDER_MAX_PENDING_PER_USER = 3; // thu nhỏ để test nhanh (mặc định 8)
  try {
    for (const q of [1, 2, 3]) await press('qty_1_' + q, 402);
    assert.strictEqual(orderService.countPendingByUser(402), 3);

    const blocked = await press('qty_1_4', 402);
    assert.strictEqual(orderService.countPendingByUser(402), 3, 'không tạo thêm khi vượt giới hạn');
    const reply = blocked.replies[0];
    assert.ok(reply.t.includes('/checkpay') && reply.t.includes('đừng hủy'));
    assert.ok(JSON.stringify(reply.extra2).includes('cancel_all_pending'));

    const cancelled = await press('cancel_all_pending', 402);
    assert.ok(cancelled.answers[0].includes('3'));
    assert.strictEqual(orderService.countPendingByUser(402), 0);

    await press('qty_1_4', 402);
    assert.strictEqual(orderService.countPendingByUser(402), 1);
  } finally { config.ORDER_MAX_PENDING_PER_USER = old; }
});

test('giới hạn theo thời gian (số đơn tạo trong 10 phút) và admin không bị giới hạn', async () => {
  user(403); user(111);
  const old = config.ORDER_MAX_PER_10MIN;
  config.ORDER_MAX_PER_10MIN = 2;
  try {
    await press('qty_1_1', 403); await press('qty_1_2', 403);
    const blocked = await press('qty_1_3', 403);
    assert.strictEqual(orderService.countCreatedByUserSince(403, 10), 2);
    assert.ok(blocked.replies[0].t.includes('khá nhiều đơn'));

    for (const q of [1, 2, 3]) await press('qty_1_' + q, 111);
    assert.strictEqual(orderService.countPendingByUser(111), 3, 'admin không bị chặn');
  } finally { config.ORDER_MAX_PER_10MIN = old; }
});

test('mặc định giới hạn rộng: 8 đơn chờ, 20 đơn / 10 phút', () => {
  assert.strictEqual(config.ORDER_MAX_PENDING_PER_USER, 8);
  assert.strictEqual(config.ORDER_MAX_PER_10MIN, 20);
});
