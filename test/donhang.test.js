// /donhang: khách xem lại các đơn đã mua và tài khoản đã nhận (kể cả tài khoản đổi bảo hành)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-dh-'));
process.env.DB_PATH = path.join(tmp, 'dh.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const i18n = require('../src/i18n');
const orderService = require('../src/services/orderService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');

const telegram = { sendMessage: async () => {} };
const bot = { telegram };
const h = { actions: [], commands: {} };
const fake = new Proxy({ telegram }, {
  get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => h.actions.push({ pt, fn }) : p === 'command' ? (n, fn) => { for (const x of [].concat(n)) h.commands[x] = fn; } : () => {}),
});
require('../src/commands/donhang')(fake);

let seq = 0;
const ctxFor = (id, extra = {}) => {
  const log = { replies: [], answers: [] };
  const push = async (t, e) => log.replies.push({ t, e });
  return { log, telegram, from: { id }, chat: { type: 'private', id }, reply: push, replyWithHTML: push,
    answerCbQuery: async (t) => log.answers.push(t), editMessageText: push, ...extra };
};
const text = (ctx) => ctx.log.replies.map((r) => r.t).join('\n') + ctx.log.answers.join('\n');
const kb = (ctx) => JSON.stringify(ctx.log.replies.map((r) => r.e));
const cmd = async (uid, extra) => { const c = ctxFor(uid, { message: { text: '/donhang' }, ...extra }); await h.commands.donhang(c); return c; };
const press = async (data, uid) => {
  const a = h.actions.find((x) => (typeof x.pt === 'string' ? x.pt === data : x.pt.test(data)));
  assert.ok(a, 'không có handler ' + data);
  const c = ctxFor(uid, { match: typeof a.pt === 'string' ? [data] : data.match(a.pt), callbackQuery: { data } });
  await a.fn(c);
  return c;
};
async function buy(uid, pid, accs) {
  for (const a of accs) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, a);
  const o = orderService.create(uid, pid, accs.length, 1000 * accs.length, 'PAYD' + String(++seq).padStart(5, '0'));
  assert.ok((await deliverOrder(bot, o.id)).success);
  return o.id;
}

test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan'), (701, 'Minh')").run();
  db.prepare("INSERT INTO products (id, name, name_zh, price, guide, guide_zh, warranty_days, is_active) VALUES (60, 'Netflix 4K', 'Netflix 4K 会员', 1000, 'Đăng nhập TV', '电视登录', 7, 1), (61, 'Capcut <Pro>', NULL, 1000, NULL, NULL, 0, 1)").run();
});

test('chưa có đơn đã giao: báo rõ và chỉ sang /checkpay', async () => {
  const c = await cmd(700);
  assert.ok(/chưa có đơn/i.test(text(c)) && /\/checkpay/.test(text(c)));
});

test('danh sách đơn đã giao (mới nhất trước), bấm vào xem lại tài khoản + hướng dẫn + nút bảo hành', async () => {
  const o1 = await buy(700, 60, ['nf-user-1|pass1']);
  const o2 = await buy(700, 61, ['cc-a', 'cc-b']);
  orderService.create(700, 60, 1, 1000, 'PAYDPEND'); // đơn chờ: không hiện
  const c = await cmd(700);
  assert.ok(/2 đơn/.test(text(c)), text(c));
  const k = kb(c);
  assert.ok(k.indexOf(`myorder_${o2}`) < k.indexOf(`myorder_${o1}`), 'mới nhất trước');
  assert.ok(!/PAYDPEND/.test(k));

  let d = await press(`myorder_${o1}`, 700);
  assert.ok(/nf-user-1\|pass1/.test(text(d)) && /Đăng nhập TV/.test(text(d)), text(d));
  assert.ok(new RegExp(`wr_${o1}`).test(kb(d)), 'có nút bảo hành');
  d = await press(`myorder_${o2}`, 700);
  assert.ok(/cc-a/.test(text(d)) && /cc-b/.test(text(d)) && /Capcut &lt;Pro&gt;/.test(text(d)));
  assert.ok(!/wr_/.test(kb(d)), 'không bảo hành thì không có nút');
});

test('không xem được đơn của người khác', async () => {
  const mine = db.prepare("SELECT id FROM orders WHERE user_id = 700 AND status = 'delivered' LIMIT 1").get().id;
  const d = await press(`myorder_${mine}`, 701);
  assert.ok(!/nf-user-1|cc-a/.test(text(d)), text(d));
});

test('tài khoản đổi bảo hành cũng hiện', async () => {
  const o = db.prepare("SELECT id FROM orders WHERE user_id = 700 AND product_id = 60").get().id;
  const claim = db.prepare("INSERT INTO warranty_claims (order_id, user_id, product_id, reason, status, replaced_count) VALUES (?, 700, 60, 'login', 'replaced', 1)").run(o).lastInsertRowid;
  db.prepare("INSERT INTO stock (product_id, data, is_sold, sold_to, claim_id) VALUES (60, 'nf-moi-2', 1, 700, ?)").run(claim);
  const d = await press(`myorder_${o}`, 700);
  assert.ok(/nf-moi-2/.test(text(d)) && /bảo hành/i.test(text(d)));
});

test('đơn giao tay (bot không lưu tài khoản): hướng dẫn liên hệ admin', async () => {
  const id = db.prepare("INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status, delivered_at) VALUES (700, 61, 1, 1000, 'PAYDTAY', 'delivered', CURRENT_TIMESTAMP)").run().lastInsertRowid;
  const d = await press(`myorder_${id}`, 700);
  assert.ok(/giao tay/.test(text(d)) && /liên hệ/.test(text(d)));
});

test('nhiều đơn thì chia trang', async () => {
  for (let i = 0; i < 9; i++) await buy(701, 61, ['p' + i]);
  const c = await cmd(701);
  assert.ok(/myorders_1/.test(kb(c)), 'có nút trang sau');
  const p2 = await press('myorders_1', 701);
  assert.ok(/myorder_\d+/.test(kb(p2)) && /myorders_0/.test(kb(p2)));
});

test('trong nhóm thì không hiện tài khoản (bảo mật)', async () => {
  const c = await cmd(700, { chat: { type: 'group', id: -5 } });
  assert.ok(/nhắn riêng/.test(text(c)) && !/myorder_/.test(kb(c)));
});

test('khách tiếng Trung: danh sách và tài khoản bằng tiếng Trung, tên + hướng dẫn tiếng Trung', async () => {
  i18n.setLang(700, 'zh');
  const c = await cmd(700);
  assert.ok(/已购订单/.test(text(c)) && /Netflix 4K 会员/.test(kb(c)));
  const o = db.prepare("SELECT id FROM orders WHERE user_id = 700 AND product_id = 60").get().id;
  const d = await press(`myorder_${o}`, 700);
  assert.ok(/账号/.test(text(d)) && /电视登录/.test(text(d)) && !/Đăng nhập TV/.test(text(d)));
});
