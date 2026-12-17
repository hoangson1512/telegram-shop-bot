// Ngôn ngữ: chọn Tiếng Việt / 中文 khi mở bot, nút đổi ngôn ngữ, bot nói tiếng Trung với khách đã chọn
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-i18n-'));
process.env.DB_PATH = path.join(tmp, 'i18n.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';

const db = require('../src/database');
const i18n = require('../src/i18n');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const wallet = require('../src/services/walletService');
const email = require('../src/services/emailPayment');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const telegram = { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } };
let seq = 0;

function fakeBot() {
  const h = { actions: [], commands: {}, start: null, on: [] };
  const b = new Proxy({ telegram }, {
    get: (t, p) => {
      if (p in t) return t[p];
      if (p === 'action') return (pt, fn) => h.actions.push({ pattern: pt, fn });
      if (p === 'command') return (n, fn) => { for (const x of [].concat(n)) h.commands[x] = fn; };
      if (p === 'start') return (fn) => { h.start = fn; };
      if (p === 'on') return (ev, fn) => h.on.push({ ev, fn });
      return () => {};
    },
  });
  for (const f of ['../src/commands/start', '../src/commands/menu', '../src/commands/product', '../src/commands/nap',
    '../src/commands/checkpay', '../src/commands/support', '../src/handlers/warranty', '../src/handlers/productSelect',
    '../src/handlers/quantitySelect', '../src/handlers/paymentConfirm']) require(f)(b);
  return h;
}
const H = fakeBot();

const ctxFor = (id, extra = {}) => {
  const log = { replies: [], answers: [], photos: [], edits: [] };
  const push = async (t, e) => { log.replies.push({ t, e }); };
  return {
    log, telegram, session: {}, from: { id, first_name: 'Li', language_code: extra.language_code }, chat: { type: 'private', id },
    reply: push, replyWithHTML: push,
    replyWithPhoto: async (p, o) => log.photos.push({ p, o }),
    answerCbQuery: async (t) => log.answers.push(t),
    editMessageText: async (t, e) => log.edits.push({ t, e }),
    ...extra,
  };
};
const all = (ctx) => [...ctx.log.replies.map((r) => r.t), ...ctx.log.edits.map((r) => r.t), ...ctx.log.answers, ...ctx.log.photos.map((p) => p.o.caption)].join('\n');
const kb = (ctx) => JSON.stringify([...ctx.log.replies.map((r) => r.e), ...ctx.log.edits.map((r) => r.e), ...ctx.log.photos.map((p) => p.o)]);
const press = async (data, uid, extra = {}) => {
  const a = H.actions.find((x) => (typeof x.pattern === 'string' ? x.pattern === data : x.pattern.test(data)));
  assert.ok(a, 'không có handler ' + data);
  const ctx = ctxFor(uid, { match: typeof a.pattern === 'string' ? [data] : data.match(a.pattern), callbackQuery: { data }, ...extra });
  await a.fn(ctx);
  return ctx;
};
const cmd = async (name, uid, text, extra = {}) => {
  const ctx = ctxFor(uid, { message: { text: text || '/' + name }, ...extra });
  await (name === 'start' ? H.start : H.commands[name])(ctx);
  return ctx;
};

let cms, owner;
test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  cms = await startTestCms({ bot: { telegram } });
  owner = cms.newClient(); await owner.login('chushop', PASS);
});
test.after(async () => { await cms.close(); });

test('bảng dịch: mọi câu tiếng Việt đều có bản tiếng Trung', () => {
  const missing = Object.keys(i18n.dict.vi).filter((k) => !(k in i18n.dict.zh));
  assert.deepStrictEqual(missing, []);
});

test('mở bot lần đầu: hiện 2 lựa chọn Tiếng Việt / 中文, chưa hiện lời chào', async () => {
  const ctx = await cmd('start', 900);
  assert.ok(/lang_vi/.test(kb(ctx)) && /lang_zh/.test(kb(ctx)));
  assert.ok(/Tiếng Việt/.test(kb(ctx)) && /中文/.test(kb(ctx)));
  assert.ok(!/Chào mừng/.test(all(ctx)));
});

test('chọn 中文: lưu lại, chào bằng tiếng Trung, có nút đổi ngôn ngữ; lần sau /start không hỏi lại', async () => {
  let ctx = await press('lang_zh', 900);
  assert.strictEqual(i18n.getLang(900), 'zh');
  assert.ok(/欢迎/.test(all(ctx)), all(ctx));
  assert.ok(/lang_menu/.test(kb(ctx)), 'có nút đổi ngôn ngữ');
  ctx = await cmd('start', 900);
  assert.ok(/欢迎/.test(all(ctx)) && !/lang_zh/.test(kb(ctx).replace(/lang_menu/g, '')));
});

test('nút đổi ngôn ngữ và lệnh /lang: hiện lại lựa chọn, đổi sang Tiếng Việt thì chào tiếng Việt', async () => {
  let ctx = await press('lang_menu', 900);
  assert.ok(/lang_vi/.test(kb(ctx)) && /lang_zh/.test(kb(ctx)));
  ctx = await cmd('lang', 900);
  assert.ok(/lang_vi/.test(kb(ctx)));
  ctx = await press('lang_vi', 900);
  assert.strictEqual(i18n.getLang(900), 'vi');
  assert.ok(/Chào mừng/.test(all(ctx)));
  await press('lang_zh', 900);
});

test('Telegram máy tiếng Trung, chưa chọn: link "Mua ngay" mở sản phẩm bằng tiếng Trung', async () => {
  db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run('acc-zh-' + (++seq));
  const ctx = await cmd('start', 901, '/start buy_1', { startPayload: 'buy_1', language_code: 'zh-hans' });
  assert.ok(/请选择购买数量/.test(all(ctx)), all(ctx));
  assert.strictEqual(i18n.getLang(901), null, 'chưa chọn thì không tự lưu');
});

test('khách tiếng Trung: danh sách, chọn số lượng, QR thanh toán đều tiếng Trung; dùng tên SP tiếng Trung nếu có', async () => {
  db.prepare("UPDATE products SET name_zh = 'ChatGPT Plus 一个月' WHERE id = 1").run();
  for (let i = 0; i < 3; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run('acc-zh-' + (++seq));
  let ctx = await cmd('product', 900);
  assert.ok(/请选择商品分类/.test(all(ctx)) && /cat_1/.test(kb(ctx)), all(ctx) + kb(ctx));
  ctx = await press('cat_1', 900);
  assert.ok(/请选择/.test(all(ctx)) && /ChatGPT Plus 一个月/.test(kb(ctx)), all(ctx) + kb(ctx));
  ctx = await press('product_1', 900);
  assert.ok(/ChatGPT Plus 一个月/.test(all(ctx)) && /数量/.test(all(ctx)));
  require('../src/services/settingsService').set('usdt_enabled','1');
  require('../src/services/settingsService').set('usdt_address','TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G');
  ctx = await press('qty_1_1', 900);
  assert.ok(/TRC20/.test(all(ctx)) && /ChatGPT Plus 一个月/.test(all(ctx)), all(ctx));
  assert.ok(/取消/.test(kb(ctx)));
});

test('khách tiếng Trung: giao hàng, hướng dẫn tiếng Trung, tin nạp ví, /menu, /checkpay, /support, /baohanh', async () => {
  db.prepare("UPDATE products SET guide = 'Đăng nhập rồi đổi mật khẩu', guide_zh = '登录后修改密码', warranty_days = 7 WHERE id = 1").run();
  const o = orderService.create(900, 1, 1, 8000, 'PAYZH' + String(++seq).padStart(4, '0'));
  sent.length = 0;
  await email.handleEmail({ telegram }, { messageId: 'zh-' + seq, subject: '', text: `vừa tăng 8.000 VND. Mô tả: ${o.payment_code}` });
  const toMe = sent.filter((s) => s.id === 900).map((s) => s.text + JSON.stringify(s.extra || {})).join('\n');
  assert.ok(/购买成功|成功/.test(toMe) && /登录后修改密码/.test(toMe) && !/Đăng nhập rồi/.test(toMe), toMe);
  assert.ok(/保修/.test(toMe), 'nút bảo hành tiếng Trung');

  const t = wallet.createTopup(900, 50000);
  sent.length = 0;
  await email.handleEmail({ telegram }, { messageId: 'zh-nap-' + seq, subject: '', text: `vừa tăng 50.000 VND. Mô tả: ${t.code}` });
  assert.ok(sent.some((s) => s.id === 900 && /已充值/.test(s.text)));

  assert.ok(/余额/.test(all(await cmd('menu', 900))));
  assert.ok(/订单/.test(all(await cmd('checkpay', 900))));
  assert.ok(/客服|帮助/.test(all(await cmd('support', 900))));
  assert.ok(/保修/.test(all(await cmd('baohanh', 900))));
  const nap = await cmd('nap', 900, '/nap 50000');
  assert.ok(/充值/.test(nap.log.photos[0].o.caption) && /TRANO[A-Z0-9]{6}/.test(nap.log.photos[0].o.caption));
});

test('khách tiếng Việt không bị ảnh hưởng', async () => {
  let ctx = await cmd('product', 902);
  assert.ok(/Chọn danh mục/.test(all(ctx)));
  ctx = await press('cat_1', 902);
  assert.ok(/Chọn sản phẩm/.test(all(ctx)) && /ChatGPT Plus/.test(kb(ctx)) && !/一个月/.test(kb(ctx)));
});

test('CMS: chủ shop nhập tên và hướng dẫn tiếng Trung cho sản phẩm', async () => {
  const form = await owner.get('/products/1/edit');
  assert.ok(form.text.includes('name="name_zh"') && form.text.includes('name="guide_zh"'));
  const r = await owner.post('/products/1', { name: 'ChatGPT Plus', price: '8000', type: 'Account', name_zh: 'ChatGPT 会员', guide_zh: '中文说明', is_active: '1', warranty_days: '7', warranty_max: '1' });
  assert.strictEqual(r.status, 302, r.text.slice(0, 300));
  const p = db.prepare('SELECT name_zh, guide_zh FROM products WHERE id = 1').get();
  assert.deepStrictEqual({ ...p }, { name_zh: 'ChatGPT 会员', guide_zh: '中文说明' });
});

test('Trạng thái đơn: thanh toán, giao thiếu, gửi lỗi, hỗ trợ kèm mã và bảo vệ chủ đơn', async () => {
 const id=db.prepare("INSERT INTO products(name,price,is_active) VALUES('<Fake status>',10000,1)").run().lastInsertRowid;
 const o=orderService.create(900,id,1,10000,'FAKE-STATUS');
 let c=await press('orderstatus_'+o.id,900);
 assert.ok(/尚未确认收款/.test(all(c)));
 assert.ok(all(c).includes('&lt;Fake status&gt;'));
 assert.ok(kb(c).includes('ordersupport_'+o.id));
 for(const [status,supplier,sent,expect] of [['paid','partial',0,'等待补齐'],['paid','unknown',0,'核对货源'],['delivered',null,0,'发送失败'],['delivered',null,1,'商品已发送'],['refunded',null,0,'已退款']]) {
   db.prepare('UPDATE orders SET status=?,supplier_status=?,delivery_sent=? WHERE id=?').run(status,supplier,sent,o.id);
   c=await press('orderstatus_'+o.id,900); assert.ok(all(c).includes(expect),all(c));
 }
 let other=await press('orderstatus_'+o.id,901);assert.ok(!all(other).includes('Fake status'));
 other=await press('ordersupport_'+o.id,901);assert.ok(!kb(other).includes('?text='));
 const group=await press('orderstatus_'+o.id,900,{chat:{type:'group'}});assert.ok(!all(group).includes('Fake status'));
 require('../src/services/supportService').create({name:'Fake support',telegram:'@fake_support',active:'1'},null);
 c=await press('ordersupport_'+o.id,900);
 assert.ok(kb(c).includes('?text='));assert.ok(kb(c).includes(encodeURIComponent('#'+o.id)));
 const vi=await press('orderstatus_'+o.id,901);assert.ok(!all(vi).includes('Fake status'));
 const ownVi=orderService.create(901,id,1,10000,'FAKE-STATUS-VI');
 c=await press('orderstatus_'+ownVi.id,901);assert.ok(all(c).includes('Chưa xác nhận nhận tiền'));
 const list=ctxFor(901);
 await require('../src/commands/donhang').showList(list);
 assert.ok(kb(list).includes('myorder_'+ownVi.id));
 const closed=orderService.create(901,id,1,10000,'FAKE-OLD-HIDDEN');
 db.prepare("UPDATE orders SET status='expired',created_at='2020-01-01',closed_status_at='2020-01-01' WHERE id=?").run(closed.id);
 db.prepare("UPDATE orders SET closed_status_at='2020-01-01' WHERE id=?").run(closed.id);
 const visible=ctxFor(901);await require('../src/commands/donhang').showList(visible);
 assert.ok(!kb(visible).includes('myorder_'+closed.id+'"'));

});
