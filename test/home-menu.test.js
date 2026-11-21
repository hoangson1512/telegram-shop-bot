// Menu mới của bot: lời chào tự viết + số dư, menu nút bấm, nút tùy chỉnh (thông tin / link), menu nhanh dưới cùng
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-home-'));
process.env.DB_PATH = path.join(tmp, 'home.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const i18n = require('../src/i18n');
const settings = require('../src/services/settingsService');
const wallet = require('../src/services/walletService');
const staffService = require('../src/services/staffService');
const translate = require('../src/services/translateService');
const { startTestCms } = require('./helpers/cmsClient');

const telegram = { sendMessage: async () => ({}), setMyCommands: async () => true };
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
  for (const f of ['../src/commands/start', '../src/commands/menu', '../src/commands/home', '../src/commands/product', '../src/commands/nap',
    '../src/commands/donhang', '../src/commands/support', '../src/handlers/warranty', '../src/handlers/productSelect',
    '../src/handlers/quantitySelect', '../src/handlers/paymentConfirm']) require(f)(b);
  return h;
}
const H = fakeBot();

const ctxFor = (id, extra = {}) => {
  const log = { replies: [], answers: [], photos: [] };
  const push = async (t, e) => { log.replies.push({ t, e }); return {}; };
  return {
    log, telegram, session: {}, from: { id, first_name: 'Sosoon' }, chat: { type: 'private', id },
    reply: push, replyWithHTML: push, replyWithPhoto: async (p, o) => log.photos.push({ p, o }),
    answerCbQuery: async (t) => log.answers.push(t), editMessageText: async () => {},
    ...extra,
  };
};
const all = (ctx) => ctx.log.replies.map((r) => r.t).join('\n');
const kb = (ctx) => JSON.stringify(ctx.log.replies.map((r) => r.e));
const press = async (data, uid) => {
  const a = H.actions.find((x) => (typeof x.pattern === 'string' ? x.pattern === data : x.pattern.test(data)));
  assert.ok(a, 'không có nút ' + data);
  const ctx = ctxFor(uid, { match: typeof a.pattern === 'string' ? [data] : data.match(a.pattern), callbackQuery: { data } });
  await a.fn(ctx);
  return ctx;
};
const type = async (text, uid, session) => {
  const ctx = ctxFor(uid, { message: { text }, ...(session ? { session } : {}) });
  let i = 0;
  const handlers = H.on.filter((x) => x.ev === 'text');
  const next = async () => { const hh = handlers[i++]; if (hh) await hh.fn(ctx, next); };
  await next();
  return ctx;
};

let cms, owner, staff;
test.before(async () => {
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  staffService.create({ username: 'nhanvien', password: 'MatKhau-Rat-Dai-1', role: 'staff' });
  cms = await startTestCms({ bot: { telegram } });
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  staff = cms.newClient(); await staff.login('nhanvien', 'MatKhau-Rat-Dai-1');
  const cat = db.prepare("INSERT INTO categories (name, emoji, sort_order) VALUES ('Instagram', '📸', 1)").run().lastInsertRowid;
  db.prepare('INSERT INTO products (category_id, name, price, is_active) VALUES (?, ?, 70000, 1)').run(cat, 'IG Meta One');
});
test.after(async () => { await cms.close(); });

test('chọn ngôn ngữ xong: gắn menu nhanh ở thanh dưới + lời chào + số dư + menu nút bấm (không còn danh sách lệnh)', async () => {
  wallet.credit(500, 25000, 'adjust', { ref: 'seed-500', note: 't' });
  const ctx = await press('lang_vi', 500);
  const replies = ctx.log.replies;
  assert.ok(replies[0].e.reply_markup.keyboard, 'tin đầu gắn bàn phím dưới cùng');
  assert.ok(JSON.stringify(replies[0].e.reply_markup.keyboard).includes('🛒 Mua hàng'));
  assert.ok(replies[0].e.reply_markup.is_persistent);
  const home = all(ctx);
  assert.ok(/Chào mừng/.test(home) && /Số dư của bạn: <b>25\.000đ<\/b>/.test(home), home);
  assert.ok(!/Danh sách lệnh/.test(home));
  for (const cb of ['buy_again', 'home_wallet', 'home_topup', 'myorders_0', 'home_warranty', 'home_support', 'lang_menu', '"home"']) {
    assert.ok(kb(ctx).includes(cb), 'thiếu nút ' + cb);
  }
});

test('nút menu: Ví (số dư + nạp), Nạp tiền (chọn nhanh từ mức tối thiểu), Hỗ trợ, Bảo hành, Làm mới', async () => {
  let ctx = await press('home_wallet', 500);
  assert.ok(/Số dư/.test(all(ctx)) && kb(ctx).includes('home_topup') && kb(ctx).includes('"home"'));
  ctx = await press('home_topup', 500);
  assert.ok(/tối thiểu 50\.000đ/.test(all(ctx)) && kb(ctx).includes('nap_50000') && kb(ctx).includes('nap_100000'));
  ctx = await press('home_support', 500);
  assert.ok(ctx.log.replies.length === 1);
  ctx = await press('home_warranty', 500);
  assert.ok(ctx.log.replies.length === 1);
  ctx = await press('home', 500);
  assert.ok(/Chào mừng/.test(all(ctx)));
});

test('menu nhanh dưới cùng: bấm "🛒 Mua hàng" ra danh mục, "💵 Nạp tiền" ra số tiền, "🏠 Menu" ra menu chính', async () => {
  let ctx = await type('🛒 Mua hàng', 500);
  assert.ok(/danh mục|sản phẩm/i.test(all(ctx)), all(ctx));
  ctx = await type('💵 Nạp tiền', 500);
  assert.ok(kb(ctx).includes('nap_50000'));
  ctx = await type('🏠 Menu', 500);
  assert.ok(/Chào mừng/.test(all(ctx)));
  ctx = await type('xin chào shop', 500);
  assert.strictEqual(ctx.log.replies.length, 0, 'chữ thường không bị bắt nhầm');
});

test('trang quản lý "Menu bot": chủ shop viết lời chào ({name}, {shop}) → khách thấy ngay', async () => {
  const page = await owner.get('/bot-menu');
  assert.ok(/Lời chào/.test(page.text) && /Nút tùy chỉnh/.test(page.text));
  assert.ok(/href="\/bot-menu"/.test((await owner.get('/')).text), 'có trong menu trái');
  await owner.post('/bot-menu/welcome', { welcome_text: '👋 Chào {name} đến với {shop}\nChuyên Instagram có sẵn nút Meta One\n✅ Bảo hành lần bật đầu tiên <vip>', welcome_text_zh: '' });
  const ctx = await press('home', 500);
  const text = all(ctx);
  assert.ok(/👋 Chào <b>Sosoon<\/b> đến với <b>/.test(text), text);
  assert.ok(/Chuyên Instagram có sẵn nút Meta One/.test(text) && /&lt;vip&gt;/.test(text), 'chữ của chủ shop được escape');
  assert.ok(/Số dư của bạn/.test(text));
});

test('nút tùy chỉnh: nút thông tin (bấm hiện nội dung) + nút link (mở trang), theo thứ tự', async () => {
  await owner.get('/bot-menu');
  let r = await owner.post('/bot-menu/buttons', { label: '❓ Cách đăng nhập nick', kind: 'info', content: 'Bước 1: mở Instagram\nBước 2: đăng nhập', sort_order: '2' });
  assert.ok(/msg=added/.test(r.location));
  r = await owner.post('/bot-menu/buttons', { label: '🎬 Video hướng dẫn', kind: 'link', url: 'https://youtube.com/watch?v=abc', sort_order: '1' });
  assert.ok(/msg=added/.test(r.location));
  const ctx = await press('home', 500);
  const k = kb(ctx);
  assert.ok(k.includes('https://youtube.com/watch?v=abc'));
  assert.ok(k.indexOf('Video hướng dẫn') < k.indexOf('Cách đăng nhập nick'), 'thứ tự nhỏ đứng trước');
  const id = db.prepare("SELECT id FROM menu_buttons WHERE kind = 'info'").get().id;
  assert.ok(k.includes(`mb_${id}`));
  const info = await press(`mb_${id}`, 500);
  assert.ok(/Cách đăng nhập nick/.test(all(info)) && /Bước 1: mở Instagram/.test(all(info)) && kb(info).includes('"home"'));
});

test('nút sai: link không phải https, nút thông tin trống → báo lỗi; ẩn nút thì khách không thấy; xóa nút', async () => {
  await owner.get('/bot-menu');
  let r = await owner.post('/bot-menu/buttons', { label: 'Link xấu', kind: 'link', url: 'javascript:alert(1)' });
  assert.strictEqual(r.status, 400);
  assert.ok(/https:\/\//.test(r.text));
  r = await owner.post('/bot-menu/buttons', { label: 'Trống', kind: 'info', content: '' });
  assert.strictEqual(r.status, 400);
  const b = db.prepare("SELECT * FROM menu_buttons WHERE kind = 'link'").get();
  await owner.post(`/bot-menu/buttons/${b.id}`, { label: b.label, kind: 'link', url: b.url, sort_order: '1' }); // bỏ tích "Đang hiện"
  assert.ok(!kb(await press('home', 500)).includes('youtube.com'));
  r = await owner.post(`/bot-menu/buttons/${b.id}/delete`, {});
  assert.ok(/msg=deleted/.test(r.location));
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM menu_buttons WHERE id = ?').get(b.id).c, 0);
});

test('nhân viên không vào được trang Menu bot', async () => {
  assert.strictEqual((await staff.get('/bot-menu')).status, 403);
  assert.strictEqual((await staff.post('/bot-menu/welcome', { welcome_text: 'x' })).status, 403);
});

test('khách 中文: lời chào + tên nút + nội dung tự dịch (giữ {name}); menu nhanh tiếng Trung hoạt động', async () => {
  translate.setFetch(async (url) => {
    const q = decodeURIComponent(new URL(url).searchParams.get('q'));
    const map = { '❓ Cách đăng nhập nick': '❓ 如何登录账号', 'Bước 1: mở Instagram\nBước 2: đăng nhập': '第一步：打开 Instagram' };
    const out = map[q] || ('译:' + q);
    return { ok: true, text: async () => JSON.stringify({ responseStatus: 200, responseData: { translatedText: out } }) };
  });
  settings.set('auto_translate', '1');
  await translate.fillMissing();
  translate.setFetch(null);
  i18n.setLang(501, 'zh');
  const ctx = await press('home', 501);
  const text = all(ctx);
  assert.ok(/译:/.test(text) && /<b>Sosoon<\/b>/.test(text), text);
  assert.ok(/余额/.test(text) && kb(ctx).includes('如何登录账号') && kb(ctx).includes('购买商品'));
  const id = db.prepare("SELECT id FROM menu_buttons WHERE kind = 'info'").get().id;
  assert.ok(/第一步/.test(all(await press(`mb_${id}`, 501))));
  const w = await type('💰 我的钱包', 501);
  assert.ok(/余额/.test(all(w)));
});

test('nạp tiền "✍️ Nhập số tiền khác": khách gõ số → QR đúng số tiền + nội dung TRANOxxxxxx; gõ sai thì hỏi lại; hủy được', async () => {
  const paymentService = require('../src/services/paymentService');
  const qrCalls = [];
  const orig = paymentService.generateQRImage;
  paymentService.generateQRImage = async (amount, content, bank) => { qrCalls.push({ amount, content }); return orig.call(paymentService, amount, content, bank); };
  const session = {};
  try {
    let ctx = await press('home_topup', 502);
    assert.ok(kb(ctx).includes('home_topup_custom') && /Nhập số tiền khác/.test(kb(ctx)));
    const a = H.actions.find((x) => x.pattern === 'home_topup_custom');
    ctx = ctxFor(502, { callbackQuery: { data: 'home_topup_custom' }, session });
    await a.fn(ctx);
    assert.ok(/NHẬP SỐ TIỀN/.test(all(ctx)) && /150000/.test(all(ctx)) && kb(ctx).includes('home_topup_cancel'));
    // gõ sai / dưới mức tối thiểu → hỏi lại, chưa tạo lệnh nạp
    ctx = await type('abc', 502, session);
    assert.ok(/chưa đúng/.test(all(ctx)));
    ctx = await type('20000', 502, session);
    assert.ok(/chưa đúng/.test(all(ctx)));
    assert.strictEqual(qrCalls.length, 0);
    // gõ đúng (cả kiểu 150.000 / 150k) → QR
    ctx = await type('150.000', 502, session);
    assert.strictEqual(ctx.log.photos.length, 1, 'gửi ảnh QR');
    const cap = ctx.log.photos[0].o.caption;
    const code = (cap.match(/TRANO[A-Z0-9]{6}/) || [])[0];
    assert.ok(code && /150\.000đ/.test(cap), cap);
    assert.deepStrictEqual(qrCalls[0], { amount: 150000, content: code }, 'QR chứa đúng số tiền + nội dung chuyển khoản');
    const payload = paymentService.buildVietQRPayload({ bin: '963388', account: '0123456789', amount: 150000, content: code });
    assert.ok(payload.includes('150000') && payload.includes(code), 'chuỗi VietQR có số tiền và mã nạp');
    assert.strictEqual(db.prepare('SELECT amount_requested FROM topups WHERE code = ?').get(code).amount_requested, 150000);
    assert.strictEqual(session.awaitTopup, false, 'xong thì thôi chờ');
    ctx = await type('xin chào', 502, session);
    assert.strictEqual(ctx.log.replies.length + ctx.log.photos.length, 0, 'tin sau không bị coi là số tiền');
    // "150k" + hủy thao tác
    await a.fn(ctxFor(502, { callbackQuery: { data: 'home_topup_custom' }, session }));
    const c = H.actions.find((x) => x.pattern === 'home_topup_cancel');
    ctx = ctxFor(502, { callbackQuery: { data: 'home_topup_cancel' }, session, editMessageReplyMarkup: async () => {} });
    await c.fn(ctx);
    assert.ok(/Đã hủy/.test(all(ctx)) && session.awaitTopup === false);
  } finally { paymentService.generateQRImage = orig; }
  const { parseAmount } = require('../src/commands/home');
  assert.deepStrictEqual(['150000', '150.000', '150,000', '150k', '1tr', '1.5tr', '200000đ', 'abc'].map(parseAmount),
    [150000, 150000, 150000, 150000, 1000000, 1500000, 200000, NaN]);
});

test('/menu mở menu chính', async () => {
  const ctx = ctxFor(500, { message: { text: '/menu' } });
  await H.commands.menu(ctx);
  assert.ok(/Số dư của bạn/.test(all(ctx)) && kb(ctx).includes('buy_again'));
});
