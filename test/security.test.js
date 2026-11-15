const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-')), 'sec.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');

// bot giả ghi lại command (cả chuỗi middleware) và action
const commands = {}; const actions = [];
const fakeBot = new Proxy({}, {
  get: (_, prop) => {
    if (prop === 'command') return (name, ...fns) => { commands[name] = fns; };
    if (prop === 'action') return (pattern, fn) => { actions.push({ pattern, fn }); };
    return () => {};
  },
});
for (const f of ['adminActions', 'quantitySelect', 'paymentConfirm']) require(`../src/handlers/${f}`)(fakeBot);

const ctxFor = (id, extra = {}) => {
  const log = { answers: [], replies: [] };
  return { log, from: { id }, answerCbQuery: async (t) => log.answers.push(t), reply: async (t) => log.replies.push(t),
    replyWithHTML: async (t) => log.replies.push(t), editMessageText: async () => {}, ...extra };
};
const press = async (data, userId) => {
  for (const { pattern, fn } of actions) {
    const m = typeof pattern === 'string' ? (pattern === data ? [data] : null) : data.match(pattern);
    if (m) { const c = ctxFor(userId, { match: m, callbackQuery: { message: { text: '' } } }); await fn(c); return c.log; }
  }
  throw new Error('không có handler cho ' + data);
};

db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (222, 'chu don'), (333, 'ke la')").run();
const newOrder = () => orderService.create(222, 1, 1, 8000, 'PAY' + Math.random().toString(36).slice(2, 8).toUpperCase());

test('người lạ không hủy được đơn của người khác', async () => {
  const o = newOrder();
  const log = await press(`cancel_order_${o.id}`, 333);
  assert.ok(log.answers.some((t) => t.includes('⛔')));
  assert.strictEqual(orderService.getById(o.id).status, 'pending');
});

test('chủ đơn và admin hủy được đơn', async () => {
  const a = newOrder(); await press(`cancel_order_${a.id}`, 222);
  assert.strictEqual(orderService.getById(a.id).status, 'cancelled');
  const b = newOrder(); await press(`cancel_order_${b.id}`, 111);
  assert.strictEqual(orderService.getById(b.id).status, 'cancelled');
});

test('người lạ không xem được trạng thái đơn của người khác', async () => {
  const o = newOrder();
  const log = await press(`check_paid_${o.id}`, 333);
  assert.deepStrictEqual(log.answers, ['❌ Đơn hàng không tồn tại']);
  assert.strictEqual(log.replies.length, 0);
});

test('khách thường bấm nút admin xác nhận/hủy -> bị từ chối', async () => {
  const o = newOrder();
  const l1 = await press(`admin_confirm_${o.id}`, 333);
  const l2 = await press(`admin_cancel_${o.id}`, 333);
  assert.ok(l1.answers.includes('⛔') && l2.answers.includes('⛔'));
  assert.strictEqual(orderService.getById(o.id).status, 'pending');
});

test('mọi lệnh admin đều bị chặn với người không phải admin', async () => {
  const adminCmds = ['admin', 'sync', 'listproduct', 'addproduct', 'addcategory', 'editprice', 'editname', 'setguide',
    'toggleproduct', 'deleteproduct', 'addstock', 'viewstock', 'clearstock', 'confirm', 'pending', 'cancelorder',
    'orders', 'setbank', 'setshop', 'stats', 'users', 'broadcast', 'resend', 'backup'];
  for (const name of adminCmds) {
    assert.ok(commands[name], `thiếu lệnh /${name}`);
    const c = ctxFor(333, { message: { text: `/${name} 1 x` } });
    let reached = false;
    const chain = commands[name];
    await chain[0](c, async () => { reached = true; });
    assert.strictEqual(reached, false, `/${name} KHÔNG chặn người ngoài`);
    assert.ok(c.log.replies.some((t) => t.includes('⛔')), `/${name} phải báo không có quyền`);
  }
});

test('nút bấm khu vực admin (adm_*) không chạy với người ngoài', async () => {
  for (const d of ['adm_products', 'adm_pending', 'adm_stats', 'adm_sync']) {
    const log = await press(d, 333);
    assert.strictEqual(log.replies.length, 0, `${d} đã trả dữ liệu cho người ngoài`);
  }
});
