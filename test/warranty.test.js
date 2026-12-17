// Bảo hành bán tự động: khách gửi yêu cầu, NGƯỜI trong shop duyệt; bot không tự đổi
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-wr-'));
process.env.DB_PATH = path.join(tmp, 'wr.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SUPPORT_CONTACT = '@shop_hotro';
process.env.ZALO_URL = 'https://zalo.me/0912345678';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const productService = require('../src/services/productService');
const staffService = require('../src/services/staffService');
const warranty = require('../src/services/warrantyService');
const { sendDelivery } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const telegram = { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } };
const bot = { telegram };
let cms, owner, staff, nv, seq = 0;

const deliveredOrder = (uid, pid, { qty = 1, daysAgo = 1 } = {}) => {
  const o = orderService.create(uid, pid, qty, 8000 * qty, 'PAYW' + String(++seq).padStart(5, '0'));
  db.prepare(`UPDATE orders SET status = 'delivered', delivered_at = datetime('now', ?) WHERE id = ?`).run(`-${daysAgo} days`, o.id);
  for (let i = 0; i < qty; i++) db.prepare('INSERT INTO stock (product_id, data, is_sold, sold_to, order_id) VALUES (?, ?, 1, ?, ?)').run(pid, `cu-${o.id}-${i}|pw`, uid, o.id);
  return o;
};
const addStock = (pid, n) => { for (let i = 0; i < n; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, `moi-${pid}-${seq}-${i}|pw<&>`); };
const toUser = (id) => sent.filter((s) => s.id === id);

// bot giả để chạy handler Telegram
function fakeTelegramBot() {
  const actions = [], commands = {}, texts = [];
  const b = new Proxy({ telegram }, {
    get: (t, p) => {
      if (p in t) return t[p];
      if (p === 'action') return (pattern, fn) => actions.push({ pattern, fn });
      if (p === 'command') return (n, fn) => { commands[n] = fn; };
      if (p === 'on') return (ev, fn) => { if (ev === 'text') texts.push(fn); };
      return () => {};
    },
  });
  return { b, actions, commands, texts };
}
const ctxFor = (id, extra = {}) => {
  const log = { replies: [], answers: [] };
  return { log, telegram, session: {}, from: { id, first_name: 'Lan' }, chat: { type: 'private' },
    reply: async (t, e) => log.replies.push({ t, e }), replyWithHTML: async (t, e) => log.replies.push({ t, e }),
    answerCbQuery: async (t) => log.answers.push(t), editMessageText: async (t, e) => log.replies.push({ t, e }), ...extra };
};
const press = async (fb, data, ctx) => {
  const a = fb.actions.find((x) => (typeof x.pattern === 'string' ? x.pattern === data : x.pattern.test(data)));
  assert.ok(a, 'không có handler cho ' + data);
  ctx.match = typeof a.pattern === 'string' ? [data] : data.match(a.pattern);
  await a.fn(ctx);
  return ctx;
};

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan'), (701, 'Minh')").run();
  db.prepare("UPDATE products SET name = 'Gemini Pro', warranty_days = 7, warranty_max = 1 WHERE id = 1").run();
  db.prepare("UPDATE products SET name = 'Capcut', warranty_days = 0 WHERE id = 2").run();
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  nv = staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

// ── Điều kiện ──
test('chỉ đơn ĐÃ GIAO của CHÍNH khách, sản phẩm CÓ bảo hành, CÒN HẠN mới gửi được yêu cầu', () => {
  const ok = deliveredOrder(700, 1);
  assert.strictEqual(warranty.eligibility(ok.id, 700).ok, true);
  assert.match(warranty.eligibility(ok.id, 701).error, /không phải đơn của bạn/);
  const noWarranty = deliveredOrder(700, 2);
  assert.match(warranty.eligibility(noWarranty.id, 700).error, /không có bảo hành/);
  const old = deliveredOrder(700, 1, { daysAgo: 10 });
  assert.match(warranty.eligibility(old.id, 700).error, /hết hạn bảo hành/);
  const pending = orderService.create(700, 1, 1, 8000, 'PAYWPEND1');
  assert.match(warranty.eligibility(pending.id, 700).error, /chưa được giao/);
});

test('gửi yêu cầu: bot KHÔNG tự đổi (không lấy hàng), chỉ báo cho chủ shop và nhân viên; không gửi trùng khi đang chờ', async () => {
  addStock(1, 3);
  const o = deliveredOrder(700, 1);
  const before = db.prepare('SELECT COUNT(*) c FROM stock WHERE product_id = 1 AND is_sold = 0').get().c;
  sent.length = 0;
  const claim = await warranty.createClaim(bot, { orderId: o.id, userId: 700, reason: 'login', note: '' });
  assert.strictEqual(claim.status, 'open');
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE product_id = 1 AND is_sold = 0').get().c, before, 'không tự trừ kho');
  assert.ok(toUser(111).some((m) => /BẢO HÀNH/.test(m.text) && m.text.includes('Gemini Pro')), 'báo chủ shop');
  await assert.rejects(() => warranty.createClaim(bot, { orderId: o.id, userId: 700, reason: 'login' }), /đang chờ xử lý/);
});

// ── Telegram ──
test('nút bảo hành chỉ có trong tin giao hàng khi sản phẩm có bảo hành', async () => {
  sent.length = 0;
  const withW = deliveredOrder(701, 1), noW = deliveredOrder(701, 2);
  await sendDelivery(bot, orderService.getById(withW.id), ['a|b']);
  await sendDelivery(bot, orderService.getById(noW.id), ['c|d']);
  const kb = sent.filter((s) => s.id === 701).map((s) => JSON.stringify(s.extra || {}));
  assert.ok(kb.some((k) => k.includes(`wr_${withW.id}`)));
  assert.ok(!kb.some((k) => k.includes(`wr_${noW.id}`)));
});

test('Telegram: bấm Bảo hành → chọn lý do (có nút liên hệ admin) → tạo yêu cầu', async () => {
  const fb = fakeTelegramBot();
  require('../src/handlers/warranty')(fb.b);
  const o = deliveredOrder(701, 1);
  let ctx = await press(fb, `wr_${o.id}`, ctxFor(701));
  const kb = JSON.stringify(ctx.log.replies[0].e);
  assert.ok(kb.includes(`wrr_${o.id}_login`) && kb.includes(`wrr_${o.id}_other`));
  assert.ok(kb.includes('https://t.me/shop_hotro') && kb.includes('https://zalo.me/0912345678'), 'vẫn liên hệ được admin');
  ctx = await press(fb, `wrr_${o.id}_password`, ctxFor(701));
  assert.ok(ctx.log.replies.some((r) => /Đã gửi yêu cầu bảo hành/.test(r.t)));
  assert.ok(JSON.stringify(ctx.log.replies.map((r) => r.e)).includes('https://t.me/shop_hotro'));
  assert.ok(db.prepare("SELECT 1 FROM warranty_claims WHERE order_id = ? AND reason = 'password'").get(o.id));
});

test('Telegram: lý do "Khác" → khách gõ mô tả → tạo yêu cầu kèm ghi chú', async () => {
  const fb = fakeTelegramBot();
  require('../src/handlers/warranty')(fb.b);
  const o = deliveredOrder(701, 1);
  const session = {};
  let ctx = await press(fb, `wrr_${o.id}_other`, ctxFor(701, { session }));
  assert.ok(ctx.log.replies.some((r) => /mô tả/i.test(r.t)));
  ctx = ctxFor(701, { session, message: { text: 'Tài khoản báo <b>hết hạn</b> sau 2 ngày' } });
  let passed = false;
  await fb.texts[0](ctx, async () => { passed = true; });
  assert.strictEqual(passed, false);
  const c = db.prepare("SELECT * FROM warranty_claims WHERE order_id = ? AND reason = 'other'").get(o.id);
  assert.strictEqual(c.note, 'Tài khoản báo <b>hết hạn</b> sau 2 ngày');
  const other = ctxFor(701, { session: {}, message: { text: 'xin chào' } });
  let p2 = false; await fb.texts[0](other, async () => { p2 = true; });
  assert.strictEqual(p2, true, 'tin nhắn thường không bị chặn');
});

test('Telegram: /baohanh liệt kê đơn còn hạn; đơn không đủ điều kiện thì báo lỗi kèm liên hệ admin', async () => {
  const fb = fakeTelegramBot();
  require('../src/handlers/warranty')(fb.b);
  const ctx = ctxFor(701);
  await fb.commands.baohanh(ctx);
  assert.ok(JSON.stringify(ctx.log.replies[0].e).includes('wr_'));
  const noW = deliveredOrder(701, 2);
  const c2 = await press(fb, `wr_${noW.id}`, ctxFor(701));
  assert.ok(c2.log.replies.some((r) => /không có bảo hành/.test(r.t)));
  assert.ok(JSON.stringify(c2.log.replies.map((r) => r.e)).includes('https://t.me/shop_hotro'));
});

// ── CMS: người duyệt ──
test('CMS: nhân viên DUYỆT đổi → bot gửi tài khoản mới cho khách (có escape), trừ kho, ghi người duyệt', async () => {
  addStock(1, 2);
  const o = deliveredOrder(700, 1);
  const claim = await warranty.createClaim(bot, { orderId: o.id, userId: 700, reason: 'login' });
  sent.length = 0;
  await staff.get('/warranty');
  const r = await staff.post(`/warranty/${claim.id}/replace`, { count: '1' });
  assert.strictEqual(r.status, 302);
  const c = warranty.get(claim.id);
  assert.strictEqual(c.status, 'replaced');
  assert.strictEqual(c.replaced_count, 1);
  assert.strictEqual(c.staff_id, nv.id);
  const msg = toUser(700).map((m) => m.text).join('\n');
  assert.ok(msg.includes('Bảo hành') && msg.includes('&lt;&amp;&gt;'), 'gửi tài khoản mới, có escape');
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE claim_id = ?').get(claim.id).c, 1);
  // đã dùng hết lượt đổi (1 tài khoản × 1 lần) → không gửi yêu cầu mới được
  assert.match(warranty.eligibility(o.id, 700).error, /hết lượt/);
});

test('CMS: hết hàng thì không đổi được, yêu cầu vẫn chờ; vượt số lượt thì báo lỗi', async () => {
  db.prepare('DELETE FROM stock WHERE product_id = 1 AND is_sold = 0').run();
  const o = deliveredOrder(700, 1, { qty: 2 });
  const claim = await warranty.createClaim(bot, { orderId: o.id, userId: 700, reason: 'login' });
  await owner.get('/warranty');
  let r = await owner.post(`/warranty/${claim.id}/replace`, { count: '1' });
  assert.ok((await owner.get(r.location)).text.includes('Không đủ hàng'));
  assert.strictEqual(warranty.get(claim.id).status, 'open');
  addStock(1, 5);
  r = await owner.post(`/warranty/${claim.id}/replace`, { count: '3' });
  assert.ok((await owner.get(r.location)).text.includes('tối đa 2'));
  assert.strictEqual(warranty.get(claim.id).status, 'open');
});

test('CMS: TỪ CHỐI kèm lý do → khách nhận lý do + nút liên hệ admin', async () => {
  const o = deliveredOrder(701, 1);
  const claim = await warranty.createClaim(bot, { orderId: o.id, userId: 701, reason: 'other', note: 'đổi ý' });
  sent.length = 0;
  await owner.get('/warranty');
  assert.strictEqual((await owner.post(`/warranty/${claim.id}/reject`, { response: '' })).status, 400, 'phải ghi lý do');
  await owner.post(`/warranty/${claim.id}/reject`, { response: 'Tài khoản vẫn đăng nhập bình thường' });
  assert.strictEqual(warranty.get(claim.id).status, 'rejected');
  const m = toUser(701)[0];
  assert.ok(m.text.includes('Tài khoản vẫn đăng nhập bình thường'));
  assert.ok(JSON.stringify(m.extra).includes('https://t.me/shop_hotro'));
});

test('CMS: trang Bảo hành hiển thị yêu cầu (ghi chú lạ được escape), lọc theo trạng thái', async () => {
  const o = deliveredOrder(701, 1);
  await warranty.createClaim(bot, { orderId: o.id, userId: 701, reason: 'other', note: '<script>alert(1)</script>' });
  const r = await staff.get('/warranty');
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('&lt;script&gt;') && !r.text.includes('<script>alert(1)'));
  assert.ok((await owner.get('/warranty?status=rejected')).text.includes('Tài khoản vẫn đăng nhập bình thường'));
});

test('CMS: chủ shop đặt số ngày bảo hành và số lần đổi trên trang sản phẩm; kiểm tra giá trị', async () => {
  await owner.get('/products/2/edit');
  const base = { name: 'Capcut', price: '12000', type: 'Account', category_id: '', is_active: '1', guide: '' };
  let r = await owner.post('/products/2', { ...base, warranty_days: '30', warranty_max: '2' });
  assert.strictEqual(r.status, 302);
  const p = productService.getById(2);
  assert.strictEqual(p.warranty_days, 30); assert.strictEqual(p.warranty_max, 2);
  r = await owner.post('/products/2', { ...base, warranty_days: '-1', warranty_max: '1' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/products/2', { ...base, warranty_days: '7', warranty_max: '0' });
  assert.strictEqual(r.status, 400);
});

test('Hoàn bảo hành không vượt tiền đơn dù cho đổi nhiều lần; chia lẻ hoàn đủ tổng', async () => {
  const wallet=require('../src/services/walletService');
  const id=db.prepare("INSERT INTO products(name,price,is_active,warranty_days,warranty_max) VALUES('Fake warranty cap',10000,1,30,3)").run().lastInsertRowid;
  db.prepare("INSERT OR IGNORE INTO users(telegram_id,full_name) VALUES(9001,'Fake warranty')").run();
  const o=deliveredOrder(9001,id,{qty:3});
  db.prepare('UPDATE orders SET total_price=10001 WHERE id=?').run(o.id);
  const actor={id:null,role:'owner'};
  const before=wallet.getBalance(9001);
  let sum=0;
  for (let i=0;i<3;i++) {
    const c=await warranty.createClaim(bot,{orderId:o.id,userId:9001,reason:'login'});
    await assert.rejects(warranty.refund(bot,c.id,'1.5',actor));
    await assert.rejects(warranty.refund(bot,c.id,4,actor));
    const r=await warranty.refund(bot,c.id,1,actor);
    sum+=r.amount;
    await assert.rejects(warranty.refund(bot,c.id,1,actor));
  }
  assert.equal(sum,10001);
  assert.equal(wallet.getBalance(9001),before+10001);
  assert.equal(warranty.eligibility(o.id,9001).ok,false);
  await assert.rejects(warranty.createClaim(bot,{orderId:o.id,userId:9001,reason:'login'}));
});
