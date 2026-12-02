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


test('CMS lưu giá sỉ và bot hiện nội dung, Telegram, Zalo, WeChat vừa sửa', async () => {
  await owner.get('/bot-menu');
  const result = await owner.post('/bot-menu/wholesale', {
    content: 'Đại lý mua số lượng lớn <ưu đãi>', telegram: '@daily_shop',
    zalo: '0912345678', wechat: 'daily<&>123',
  });
  assert.strictEqual(result.status, 302);
  const page = await owner.get('/bot-menu');
  assert.ok(page.text.includes('Đại lý mua số lượng lớn &lt;ưu đãi&gt;'));
  assert.ok(JSON.stringify(require('../src/commands/home').homeKeyboard('vi')).includes('home_wholesale'));
  const ctx = await press('home_wholesale', 500);
  assert.ok(all(ctx).includes('Đại lý mua số lượng lớn &lt;ưu đãi&gt;'));
  assert.ok(all(ctx).includes('<code>daily&lt;&amp;&gt;123</code>'));
  assert.ok(kb(ctx).includes('https://t.me/daily_shop'));
  assert.ok(kb(ctx).includes('https://zalo.me/0912345678'));
  await staff.get('/bot-menu');
  assert.strictEqual((await staff.post('/bot-menu/wholesale', { content: 'ghi đè' })).status, 403);
  await owner.get('/bot-menu');
  assert.strictEqual((await owner.post('/bot-menu/wholesale', { content: 'Sai', telegram: 'javascript:abc' })).status, 400);
  assert.strictEqual(require('../src/services/menuService').wholesale().telegram, '@daily_shop');
});

test('đơn chờ thanh toán hiện mã ở đầu QR và khi khách kiểm tra lại', async () => {
  for (const lang of ['vi', 'zh']) {
    const caption = i18n.t(lang, 'payment_caption', { id: 765, total: '70.000đ', name: 'Test', qty: 1, code: 'TESTCODE', minutes: 30 });
    assert.ok(caption.split('\n')[0].includes('<code>#765</code>'));
  }
  const service = require('../src/services/orderService');
  const original = service.getById;
  service.getById = () => ({ id: 765, user_id: 500, status: 'pending', product_name: 'Test', quantity: 1, total_price: 70000, created_at: '2026-11-30' });
  try {
    const ctx = await press('check_paid_765', 500);
    assert.ok(all(ctx).includes('#765'));
    assert.ok(all(ctx).includes('Đang chờ thanh toán'));
    const other = await press('check_paid_765', 501);
    assert.strictEqual(other.log.replies.length, 0);
  } finally { service.getById = original; }
});


test('giá sỉ chỉ hiện một nút ở hai ngôn ngữ, CMS liệt kê nút trùng và giữ nội dung cũ', async () => {
  const menu = require('../src/services/menuService');
  await owner.get('/bot-menu');
  assert.strictEqual((await owner.post('/bot-menu/buttons',{label:'💰 Giá sỉ cho đại lý',label_zh:'代理批发价',kind:'info',content:'Nội dung đại lý cũ',sort_order:'0'})).status,302);
  const old = db.prepare("SELECT * FROM menu_buttons WHERE content='Nội dung đại lý cũ'").get();
  for (const lang of ['vi','zh']) {
    const buttons = require('../src/commands/home').homeKeyboard(lang).reply_markup.inline_keyboard.flat();
    assert.strictEqual(buttons.filter(b => b.callback_data === 'home_wholesale').length,1);
    assert.ok(!buttons.some(b => b.callback_data === `mb_${old.id}`));
  }
  const page = await owner.get('/bot-menu');
  assert.ok(page.text.includes('Danh sách nút menu bot'));
  assert.ok(page.text.includes('Trùng nút giá sỉ · đã ẩn'));
  assert.ok(page.text.includes(`href="#menu-button-${old.id}"`));
  assert.ok(page.text.includes('data-menu-filter'));
  assert.ok(page.text.includes('<details class="card menu-section" id="gia-si">'));
  assert.strictEqual(menu.get(old.id).content,'Nội dung đại lý cũ');
  await owner.post(`/bot-menu/buttons/${old.id}`,{label:'Hướng dẫn đại lý',label_zh:'代理指南',kind:'info',content:old.content,active:'1'});
  assert.ok(require('../src/commands/home').homeKeyboard('vi').reply_markup.inline_keyboard.flat().some(b=>b.callback_data===`mb_${old.id}`));
  const clicked = await press(`mb_${old.id}`,500);
  assert.ok(all(clicked).includes(old.content));
});

test('danh sách menu lọc theo chữ và mở mục thu gọn kể cả lồng nhau', () => {
  const vm = require('node:vm');
  const listeners = {};
  const rows = [{textContent:'Giá sỉ cho đại lý',hidden:false},{textContent:'Hỗ trợ',hidden:false}];
  const parent = {tagName:'DETAILS',open:false,parentElement:null};
  const child = {tagName:'DETAILS',open:false,parentElement:parent,scrollIntoView:()=>{}};
  const context = {
    document: {
      addEventListener:(name,fn)=>{(listeners[name]??=[]).push(fn);},
      getElementById:id=>id==='menu-button-1'?child:null,
      querySelectorAll:selector=>selector==='[data-menu-list] tr'?rows:[],
      querySelector:()=>null,
    },
    window:{addEventListener:()=>{}},location:{hash:'#menu-button-1'},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/cms/public/app.js'),'utf8'),context);
  const input={value:'giá sỉ',matches:selector=>selector==='[data-menu-filter]',closest:()=>null};
  for (const fn of listeners.input) fn({target:input});
  assert.strictEqual(rows[0].hidden,false);assert.strictEqual(rows[1].hidden,true);
  input.value='';for (const fn of listeners.input) fn({target:input});
  assert.ok(rows.every(r=>!r.hidden));
  for (const fn of listeners.DOMContentLoaded) fn();
  assert.strictEqual(child.open,true);assert.strictEqual(parent.open,true);
});


test('giao diện menu với route cũ thiếu menuItems vẫn hiện nút và cảnh báo đang chờ áp dụng', async () => {
  const menu = require('../src/services/menuService');
  const html = await require('ejs').renderFile(path.join(__dirname,'../src/cms/views/bot-menu.ejs'), {
    title:'Menu bot', user:{role:'owner',username:'Test'}, csrf:'test',shopName:'Shop giả', menu:[],path:'/bot-menu',assetVersion:'test',theme:'light',
    error:null,flash:null,welcome:'',welcomeZh:'',welcomeZhAuto:'',defaultWelcome:'',
    buttons:menu.list(),max:20,form:{},supportForm:{},supports:[],supportMax:10,wholesale:menu.wholesale(),
  });
  const body = html.match(/<tbody data-menu-list>([\s\S]*?)<\/tbody>/)[1];
  assert.ok((body.match(/<tr>/g)||[]).length>=9);
  assert.ok(body.includes('Giá sỉ cho đại lý'));
  assert.ok(body.includes('Hỗ trợ'));
  assert.ok(html.includes('CMS đang dùng tiến trình cũ'));
});


test('CMS lưu hướng dẫn nạp dài rồi bot tự điền số USDT và tách hướng dẫn dưới QR', async () => {
  const usdt=require('../src/services/usdtPayment');
  settings.set('usdt_enabled','1');settings.set('usdt_address','TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G');settings.set('usd_rate','27000');
  const prefix='Đúng {amount} USDT, lặp {amount} USDT, hạn {minutes} phút. ';
  const note=prefix+'x'.repeat(1200-prefix.length);
  await owner.get('/usdt');
  assert.strictEqual((await owner.post('/usdt/topup-settings',{minutes:'30',note})).status,302);
  const orderCount=db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
  const walletCount=db.prepare('SELECT COUNT(*) AS n FROM wallet_transactions').get().n;
  let ctx=await press('napusdt_106110',77777);
  assert.strictEqual(ctx.log.photos.length,1);
  assert.ok(ctx.log.photos[0].o.caption.length<=1024);
  assert.ok(all(ctx).includes('Đúng 3.93 USDT, lặp 3.93 USDT, hạn 30 phút.'));
  assert.ok(!all(ctx).includes('{amount}'));
  assert.ok(kb(ctx).includes('naphash_'));
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,orderCount);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM wallet_transactions').get().n,walletCount);
  const original=db.prepare('SELECT * FROM usdt_topups WHERE user_id=77777 ORDER BY id DESC').get();
  settings.set('usd_rate','30000');settings.set('usdt_topup_minutes','60');
  assert.ok(usdt.topupInstructions(original).includes('3.93 USDT'));
  assert.ok(usdt.topupInstructions(original).includes('30 phút'));
  settings.set('usd_rate','27000');
  await owner.get('/usdt');
  await owner.post('/usdt/topup-settings',{minutes:'30',note:'Cần nhận {amount} USDT.'});
  ctx=await press('napusdt_106110',77778);
  assert.strictEqual(ctx.log.photos.length,1);
  assert.ok(ctx.log.photos[0].o.caption.includes('Cần nhận 3.93 USDT.'));
  assert.strictEqual(ctx.log.replies.length,0,'hướng dẫn ngắn nằm trong chú thích ảnh');
});


test('nạp USDT dùng đúng hướng dẫn Việt / Trung, bản Trung dài có số tiền đúng và nút hash', async () => {
  const usdt=require('../src/services/usdtPayment');
  settings.set('usdt_enabled','1');settings.set('usdt_address','TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G');settings.set('usd_rate','27000');
  const zhPrefix='请准确到账 {amount} USDT，有效期 {minutes} 分钟。';
  const zh=zhPrefix+'文'.repeat(1200-zhPrefix.length);
  await owner.get('/usdt');
  assert.strictEqual((await owner.post('/usdt/topup-settings',{minutes:'30',note:'VIET_ONLY cần nhận {amount} USDT.',note_zh:zh})).status,302);
  i18n.setLang(77779,'zh');i18n.setLang(77780,'vi');
  let ctx=await press('napusdt_106110',77779);
  assert.strictEqual(ctx.log.photos.length,1);
  assert.ok(all(ctx).includes('请准确到账 3.93 USDT，有效期 30 分钟。'));
  assert.ok(!all(ctx).includes('VIET_ONLY'));
  assert.ok(kb(ctx).includes('提交 TX hash'));
  assert.ok(kb(ctx).includes('naphash_'));
  assert.ok(!all(ctx).includes('{amount}'));
  ctx=await press('napusdt_106110',77780);
  assert.ok(ctx.log.photos[0].o.caption.includes('VIET_ONLY cần nhận 3.93 USDT.'));
  assert.ok(!ctx.log.photos[0].o.caption.includes('请准确到账'));
  await owner.get('/usdt');
  await owner.post('/usdt/topup-settings',{minutes:'30',note:'VIET_ONLY {amount}',note_zh:''});
  ctx=await press('napusdt_106110',77779);
  const content=all(ctx)+ctx.log.photos.map(p=>p.o.caption).join('');
  assert.ok(content.includes('充值须知'));
  assert.ok(content.includes('3.93 USDT'));
  assert.ok(!content.includes('VIET_ONLY'));
  assert.ok(!content.includes('{amount}'));
  const deposit=db.prepare('SELECT * FROM usdt_topups WHERE user_id=77779 ORDER BY id DESC').get();
  settings.set('usd_rate','30000');settings.set('usdt_topup_minutes','60');
  assert.ok(usdt.topupInstructions(deposit,'zh').includes('3.93 USDT'));
  assert.ok(usdt.topupInstructions(deposit,'zh').includes('30 分钟'));
});
