// Khách chọn 中文: MỌI chữ phải là tiếng Trung — kể cả tên sản phẩm / danh mục / hướng dẫn / khuyến mãi shop tự gõ
// (bot tự dịch và lưu lại), giá hiện "VND", tin shop gõ tay (lý do từ chối, thông báo hàng loạt, nhắn riêng) cũng được dịch.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-zhf-'));
process.env.DB_PATH = path.join(tmp, 'zhf.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const i18n = require('../src/i18n');
const tr = require('../src/services/translateService');
const settings = require('../src/services/settingsService');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const warranty = require('../src/services/warrantyService');
const broadcast = require('../src/services/broadcastService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

// Bộ dịch giả lập theo đúng định dạng Google Dịch: [[["译文","原文"]]]
let calls = 0, down = false;
const DICT = { 'ChatGPT Plus 1 tháng': 'ChatGPT Plus 1个月', 'Đăng nhập rồi đổi mật khẩu': '登录后修改密码', 'Mua 10 tặng 2': '买10送2',
  'Tài khoản AI': 'AI账号', 'Tài khoản đã hết hạn bảo hành': '账号已过保修期', 'Hàng mới về, giảm giá 10%': '新货到，打九折',
  'Chào bạn, đơn của bạn đã xong': '您好，您的订单已完成' };
tr.setFetch(async (url) => {
  calls++;
  if (down) throw new Error('offline');
  const u = new URL(url);
  const q = u.searchParams.get('q');
  const out = DICT[q] || ('ZH:' + q);
  // Giả lập MyMemory (dịch vụ chính) — Google chỉ là dự phòng
  if (u.hostname.includes('mymemory')) return { ok: true, status: 200, text: async () => JSON.stringify({ responseData: { translatedText: out }, responseStatus: 200, quotaFinished: false }) };
  return { ok: true, status: 200, text: async () => JSON.stringify([[[out, q]]]) };
});

const sent = [];
const telegram = { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } };
const bot = { telegram };
const h = { actions: [], commands: {} };
const fake = new Proxy({ telegram }, {
  get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => h.actions.push({ pt, fn }) : p === 'command' ? (n, fn) => { for (const x of [].concat(n)) h.commands[x] = fn; } : () => {}),
});
for (const f of ['../src/commands/product', '../src/handlers/productSelect', '../src/handlers/quantitySelect', '../src/handlers/paymentConfirm']) require(f)(fake);

const ctxFor = (id, extra = {}) => {
  const log = [];
  const push = async (t, e) => log.push({ t, e });
  return { log, telegram, from: { id }, chat: { type: 'private', id }, reply: push, replyWithHTML: push, editMessageText: push,
    replyWithPhoto: async (p, o) => log.push({ t: o.caption, e: o }), answerCbQuery: async () => {}, ...extra };
};
const all = (c) => c.log.map((x) => x.t + ' ' + JSON.stringify(x.e || {})).join('\n');
const press = async (data, uid) => {
  const a = h.actions.find((x) => (typeof x.pt === 'string' ? x.pt === data : x.pt.test(data)));
  const c = ctxFor(uid, { match: typeof a.pt === 'string' ? [data] : data.match(a.pt), callbackQuery: { data } });
  await a.fn(c);
  return c;
};
const VI = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

let pid;
test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name, language) VALUES (900, 'Li', 'zh'), (901, 'Lan', 'vi')").run();
  db.prepare("INSERT INTO categories (id, name, emoji, sort_order) VALUES (1, 'Tài khoản AI', '🤖', 1)").run();
  pid = db.prepare("INSERT INTO products (category_id, name, price, guide, promotion, is_active, warranty_days) VALUES (1, 'ChatGPT Plus 1 tháng', 80000, 'Đăng nhập rồi đổi mật khẩu', 'Mua 10 tặng 2', 1, 7)").run().lastInsertRowid;
  for (let i = 0; i < 3; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, 'tài-khoản-' + i);
});

test('bot tự dịch tên sản phẩm, hướng dẫn, khuyến mãi, danh mục (lưu lại, lần sau không dịch nữa)', async () => {
  const n = await tr.fillMissing();
  assert.strictEqual(n, 4);
  const p = db.prepare('SELECT name_zh, guide_zh, promotion_zh FROM products WHERE id = ?').get(pid);
  assert.deepStrictEqual({ ...p }, { name_zh: 'ChatGPT Plus 1个月', guide_zh: '登录后修改密码', promotion_zh: '买10送2' });
  assert.strictEqual(db.prepare('SELECT name_zh FROM categories WHERE id = 1').get().name_zh, 'AI账号');
  const before = calls;
  await tr.fillMissing();
  assert.strictEqual(calls, before, 'đã dịch rồi thì không gọi lại');
});

test('khách 中文: danh mục, danh sách, chọn số lượng, QR đều tiếng Trung, giá USD (tỷ giá 27.000); không còn chữ tiếng Việt', async () => {
  let c = ctxFor(900, { message: { text: '/product' } });
  await h.commands.product(c);
  assert.ok(/AI账号/.test(all(c)) && !VI.test(all(c)), all(c));
  c = await press('cat_1', 900);
  assert.ok(/ChatGPT Plus 1个月/.test(all(c)) && /2\.97 USDT/.test(all(c)) && !/VND/.test(all(c)) && /买10送2/.test(all(c)) && !VI.test(all(c)), all(c));
  c = await press(`product_${pid}`, 900);
  assert.ok(/2\.97 USDT/.test(all(c)) && !/VND/.test(all(c)) && !VI.test(all(c)), all(c));
  require('../src/services/settingsService').set('usdt_enabled','1');
  require('../src/services/settingsService').set('usdt_address','TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G');
  c = await press(`qty_${pid}_1`, 900);
  assert.ok(/TRC20/.test(all(c)) && /2\.97/.test(c.log[0].t) && !/đ\b/.test(c.log[0].t) && !VI.test(c.log[0].t), c.log[0].t);
});

test('khách 中文 nhận hàng: hướng dẫn tiếng Trung; tài khoản giao KHÔNG bị dịch', async () => {
  const o = orderService.create(900, pid, 1, 80000, 'PAYZHF01');
  sent.length = 0;
  const callsBefore = calls;
  assert.ok((await deliverOrder(bot, o.id)).success);
  const msg = sent.filter((s) => s.id === 900).map((s) => s.text).join('\n');
  assert.ok(/登录后修改密码/.test(msg) && /tài-khoản-0/.test(msg), msg);
  assert.strictEqual(calls, callsBefore, 'không gửi tài khoản đi dịch');
});

test('khách tiếng Việt không bị ảnh hưởng', async () => {
  const c = await press('cat_1', 901);
  assert.ok(/ChatGPT Plus 1 tháng/.test(all(c)) && /80\.000đ/.test(all(c)) && !/VND/.test(all(c)));
});

test('tin shop gõ tay được dịch cho khách 中文: lý do từ chối bảo hành, thông báo hàng loạt', async () => {
  const o = db.prepare("SELECT id FROM orders WHERE payment_code = 'PAYZHF01'").get().id;
  const claim = await warranty.createClaim(bot, { orderId: o, userId: 900, reason: 'login' });
  sent.length = 0;
  await warranty.reject(bot, claim.id, 'Tài khoản đã hết hạn bảo hành', { id: null, username: 'chu' });
  assert.ok(sent.some((s) => s.id === 900 && /账号已过保修期/.test(s.text)));
  sent.length = 0;
  await broadcast.send(bot, 'Hàng mới về, giảm giá 10%', { recipients: [900, 901], sleep: async () => {} });
  assert.strictEqual(sent.find((s) => s.id === 900).text, '新货到，打九折');
  assert.strictEqual(sent.find((s) => s.id === 901).text, 'Hàng mới về, giảm giá 10%');
});

test('CMS: nhắn riêng cho khách 中文 được dịch; tên tiếng Trung chủ shop tự gõ không bị dịch đè', async () => {
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  const cms = await startTestCms({ bot });
  const owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  await owner.get('/customers/900');
  sent.length = 0;
  await owner.post('/customers/900/message', { text: 'Chào bạn, đơn của bạn đã xong' });
  assert.ok(sent.some((s) => s.id === 900 && s.text === '您好，您的订单已完成'));
  await owner.get(`/products/${pid}/edit`);
  await owner.post(`/products/${pid}`, { name: 'ChatGPT Plus 1 tháng (mới)', name_zh: 'GPT会员（店主自译）', price: '80000', type: 'Account', is_active: '1', warranty_days: '7', warranty_max: '1' });
  await tr.fillMissing();
  assert.strictEqual(db.prepare('SELECT name_zh FROM products WHERE id = ?').get(pid).name_zh, 'GPT会员（店主自译）');
  await cms.close();
});

test('đổi tên tiếng Việt → bản bot tự dịch được dịch lại; dịch lỗi / tắt dịch → dùng nguyên văn, bot vẫn chạy', async () => {
  db.prepare("UPDATE categories SET name = 'Tài khoản AI mới' WHERE id = 1").run();
  await tr.fillMissing();
  assert.strictEqual(db.prepare('SELECT name_zh FROM categories WHERE id = 1').get().name_zh, 'ZH:Tài khoản AI mới');
  down = true;
  assert.strictEqual(await tr.forLang('Câu chưa từng dịch', 'zh'), 'Câu chưa từng dịch');
  down = false;
  settings.set('auto_translate', '0');
  const before = calls;
  assert.strictEqual(await tr.forLang('Một câu khác nữa', 'zh'), 'Một câu khác nữa');
  assert.strictEqual(calls, before, 'tắt dịch thì không gọi mạng');
  settings.set('auto_translate', '1');
  assert.strictEqual(await tr.forLang('已经是中文', 'zh'), '已经是中文', 'chữ Hán sẵn thì không dịch');
});
test('MyMemory hết lượt / bị chặn → thử Google; Google trả trang chặn → dùng nguyên văn', async () => {
  tr.setFetch(async (url) => {
    const u = new URL(url);
    if (u.hostname.includes('mymemory')) return { ok: true, status: 200, text: async () => JSON.stringify({ responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' }, responseStatus: 429, quotaFinished: true }) };
    return { ok: true, status: 200, text: async () => JSON.stringify([[['谷歌译文', u.searchParams.get('q')]]]) };
  });
  assert.strictEqual(await tr.forLang('Câu thử dự phòng', 'zh'), '谷歌译文');
  tr.setFetch(async () => ({ ok: true, status: 200, text: async () => '<html><title>Sorry...</title></html>' }));
  assert.strictEqual(await tr.forLang('Câu bị chặn hết', 'zh'), 'Câu bị chặn hết');
});

test('đổi tỷ giá trên CMS: giá USD của khách 中文 đổi theo; khách tiếng Việt vẫn thấy giá đồng', async () => {
  const i18n2 = require('../src/i18n');
  settings.set('usd_rate', '25000');
  assert.strictEqual(i18n2.usd(80000), '$3.20');
  const c = await press('cat_0', 900);
  assert.ok(/3\.20 USDT/.test(all(c)), all(c));
  const v = await press('cat_0', 901);
  assert.ok(/80\.000đ/.test(all(v)) && !/\$/.test(all(v)));
  settings.set('usd_rate', '27000');
  assert.strictEqual(i18n2.usd(1234567), '$45.72');
});
