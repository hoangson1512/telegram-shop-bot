// Tùy chọn bot và Kênh/Nhóm của shop (lấy ý tưởng từ trang cấu hình Altivox)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-opt-'));
process.env.DB_PATH = path.join(tmp, 'opt.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';

const config = require('../src/config');
const db = require('../src/database');
const settings = require('../src/services/settingsService');
const productService = require('../src/services/productService');
const staffService = require('../src/services/staffService');
const channelService = require('../src/services/channelService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const memberStatus = {}; // userId -> status | 'error'
const telegram = {
  sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); return { message_id: 1 }; },
  sendDocument: async () => {},
  getChatMember: async (chat, userId) => {
    const s = memberStatus[userId];
    if (s === 'error') throw new Error('Bad Request: member list is inaccessible');
    return { status: s || 'left' };
  },
};
const bot = { telegram, botInfo: { username: 'pikabushop_bot' } };
let cms, owner, staff;

// bot giả để chạy handler Telegram (action/command/start/use)
function fakeTelegramBot() {
  const actions = [], commands = {}; let startFn = null;
  const b = new Proxy({ telegram, botInfo: bot.botInfo }, {
    get: (t, p) => {
      if (p in t) return t[p];
      if (p === 'action') return (pattern, fn) => actions.push({ pattern, fn });
      if (p === 'command') return (n, ...f) => { commands[n] = f; };
      if (p === 'start') return (fn) => { startFn = fn; };
      return () => {};
    },
  });
  return { b, actions, commands, start: () => startFn };
}
const ctxFor = (id, extra = {}) => {
  const log = { replies: [], answers: [] };
  return { log, telegram, from: { id, first_name: 'Khach' }, chat: { type: 'private' }, reply: async (t, e) => log.replies.push({ t, e }), replyWithHTML: async (t, e) => log.replies.push({ t, e }),
    replyWithPhoto: async () => {}, answerCbQuery: async (t) => log.answers.push(t), editMessageText: async (t, e) => log.replies.push({ t, e }), ...extra };
};

test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Khach'), (701, 'Khach 2')").run();
  db.prepare("UPDATE products SET name = 'Gemini Pro' WHERE id = 1").run();
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

// ── Tùy chọn bot ──
test('mặc định vẫn hiện sản phẩm hết hàng; bật "ẩn hết hàng" thì bot chỉ hiện SP còn hàng (SP liên hệ luôn hiện)', async () => {
  db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run('acc-1');
  const all = productService.getForBot().map((p) => p.id);
  assert.ok(all.includes(1) && all.includes(2), 'mặc định hiện cả SP hết hàng');
  await owner.get('/settings');
  const r = await owner.post('/settings/bot-options', { hide_out_of_stock: '1', notify_new_order: '1', email_poll_seconds: '30' });
  assert.strictEqual(r.status, 302);
  const shown = productService.getForBot();
  assert.ok(shown.some((p) => p.id === 1), 'còn hàng thì hiện');
  assert.ok(!shown.some((p) => p.id === 2 && !p.contact_only), 'hết hàng thì ẩn');
  assert.ok(shown.some((p) => p.contact_only), 'SP chỉ liên hệ vẫn hiện');
});

test('tốc độ đọc Gmail chỉnh trên CMS (10–300 giây), có hiệu lực ngay', async () => {
  await owner.get('/settings');
  await owner.post('/settings/bot-options', { hide_out_of_stock: '0', notify_new_order: '1', email_poll_seconds: '15' });
  assert.strictEqual(config.EMAIL.INTERVAL, 15);
  for (const bad of ['5', '301', 'abc']) {
    assert.strictEqual((await owner.post('/settings/bot-options', { hide_out_of_stock: '0', notify_new_order: '1', email_poll_seconds: bad })).status, 400, bad);
  }
  assert.strictEqual(config.EMAIL.INTERVAL, 15);
});

test('tắt "báo đơn mới" → khách đặt đơn không làm phiền chủ shop; bật lại thì báo', async () => {
  const { b, actions } = fakeTelegramBot();
  require('../src/handlers/quantitySelect')(b);
  const press = async () => {
    const a = actions.find((x) => String(x.pattern).includes('qty_'));
    await a.fn(ctxFor(700, { match: 'qty_1_1'.match(a.pattern) }));
  };
  await owner.get('/settings');
  await owner.post('/settings/bot-options', { hide_out_of_stock: '0', notify_new_order: '0', email_poll_seconds: '30' });
  sent.length = 0; await press();
  assert.ok(!sent.some((s) => s.id === 111 && /ĐƠN HÀNG MỚI/.test(s.text)));
  db.prepare("UPDATE orders SET status = 'cancelled'").run();
  await owner.post('/settings/bot-options', { hide_out_of_stock: '0', notify_new_order: '1', email_poll_seconds: '30' });
  sent.length = 0; await press();
  assert.ok(sent.some((s) => s.id === 111 && /ĐƠN HÀNG MỚI/.test(s.text)));
});

// ── Kênh/Nhóm của shop ──
test('cấu hình kênh: kiểm tra dữ liệu; gửi tin thử vào kênh (đúng topic)', async () => {
  await owner.get('/settings');
  for (const bad of [{ channel_chat: 'kenh khong hop le' }, { channel_link: 'http://t.me/abc' }, { channel_topic_id: 'x' }]) {
    const r = await owner.post('/settings/channel', { channel_chat: '@pikapu_kenh', channel_link: 'https://t.me/pikapu_kenh', channel_topic_id: '', ...bad });
    assert.strictEqual(r.status, 400, JSON.stringify(bad));
  }
  const r = await owner.post('/settings/channel', { channel_chat: '-1001234567890', channel_link: 'https://t.me/+AbCdEf', channel_topic_id: '5', notify_restock: '1', broadcast_to_channel: '1', force_join: '0' });
  assert.strictEqual(r.status, 302);
  sent.length = 0;
  const t = await owner.post('/settings/channel/test', {});
  assert.strictEqual(t.status, 302);
  const m = sent.find((s) => s.id === '-1001234567890' || s.id === -1001234567890);
  assert.ok(m, 'gửi vào kênh');
  assert.strictEqual(m.extra.message_thread_id, 5);
});

test('hàng về: thêm hàng trên CMS → đăng lên kênh kèm nút "Mua ngay" mở thẳng sản phẩm trong bot', async () => {
  sent.length = 0;
  await staff.get('/products/1/stock');
  await staff.post('/products/1/stock', { lines: 'moi-1\nmoi-2' });
  const post = sent.find((s) => String(s.id) === '-1001234567890');
  assert.ok(post && post.text.includes('Gemini Pro') && post.text.includes('3'), 'tên SP + số còn lại');
  const btn = JSON.stringify(post.extra.reply_markup);
  assert.ok(btn.includes('https://t.me/pikabushop_bot?start=buy_1'));
});

test('tắt "hàng về" thì thêm hàng không đăng kênh', async () => {
  settings.set('notify_restock', '0');
  sent.length = 0;
  productService.addStockLines(1, 'moi-3');
  await channelService.notifyRestock(bot, 1, 1);
  assert.ok(!sent.some((s) => String(s.id) === '-1001234567890'));
  settings.set('notify_restock', '1');
});

test('gửi thông báo hàng loạt cũng đăng vào kênh khi bật', async () => {
  sent.length = 0;
  await owner.get('/broadcast');
  const pv = await owner.post('/broadcast/preview', { text: 'Khuyến mãi cuối tuần' });
  const token = pv.text.match(/name="token" value="([a-f0-9]+)"/)[1];
  await owner.post('/broadcast/send', { token });
  const t0 = Date.now();
  while (!sent.some((s) => String(s.id) === '-1001234567890') && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
  assert.ok(sent.some((s) => String(s.id) === '-1001234567890' && s.text === 'Khuyến mãi cuối tuần'));
});

test('bắt buộc tham gia kênh: chặn khách chưa vào kênh, cho qua khi đã vào; admin miễn; lỗi kiểm tra thì vẫn cho dùng', async () => {
  settings.set('force_join', '1');
  const mw = channelService.forceJoinMiddleware();
  const run = async (id, extra = {}) => {
    let passed = false; const ctx = ctxFor(id, { updateType: 'message', message: { text: '/product' }, ...extra });
    await mw(ctx, async () => { passed = true; });
    return { passed, log: ctx.log };
  };
  memberStatus[700] = 'left';
  let r = await run(700);
  assert.strictEqual(r.passed, false);
  assert.ok(r.log.replies[0].t.includes('tham gia'));
  assert.ok(JSON.stringify(r.log.replies[0].e).includes('https://t.me/+AbCdEf'));
  assert.ok(JSON.stringify(r.log.replies[0].e).includes('check_join'));

  memberStatus[700] = 'member';
  r = await run(700, { updateType: 'callback_query', callbackQuery: { data: 'check_join' } });
  assert.strictEqual(r.passed, false, 'nút "Tôi đã tham gia" được trả lời ngay');
  assert.ok(r.log.answers[0].includes('Cảm ơn'));
  assert.strictEqual((await run(700)).passed, true);

  assert.strictEqual((await run(111)).passed, true, 'admin không bị chặn');
  memberStatus[701] = 'error';
  assert.strictEqual((await run(701)).passed, true, 'bot chưa là admin kênh → không chặn nhầm khách');
  assert.strictEqual((await run(702, { chat: { type: 'group' } })).passed, true, 'chỉ áp dụng chat riêng với bot');
  settings.set('force_join', '0');
  memberStatus[703] = 'left';
  assert.strictEqual((await run(703)).passed, true, 'tắt thì không chặn');
});

test('link "Mua ngay" (/start buy_ID) mở thẳng phần chọn số lượng của sản phẩm', async () => {
  const fb = fakeTelegramBot();
  require('../src/commands/start')(fb.b);
  const ctx = ctxFor(701, { startPayload: 'buy_1', message: { text: '/start buy_1' } });
  await fb.start()(ctx);
  assert.ok(ctx.log.replies.some((r) => String(r.t).includes('Gemini Pro')));
  assert.ok(JSON.stringify(ctx.log.replies.map((r) => r.e)).includes('qty_1_'));
});

test('nhân viên không vào được các cài đặt này', async () => {
  await staff.get('/');
  for (const p of ['/settings/bot-options', '/settings/channel', '/settings/channel/test']) {
    assert.strictEqual((await staff.post(p, { email_poll_seconds: '10', channel_chat: '@x' })).status, 403, p);
  }
});

test('đang tạm dừng bán thì link "Mua ngay" từ kênh cũng bị chặn', async () => {
  const { isPurchaseEntry } = require('../src/services/maintenance');
  assert.strictEqual(isPurchaseEntry({ message: { text: '/start buy_1' } }), true);
  assert.strictEqual(isPurchaseEntry({ message: { text: '/start' } }), false);
});


test('Cài đặt thu gọn 12 mục, có tóm tắt và giữ các biểu mẫu hiện tại', async () => {
  const page = await owner.get('/settings');
  assert.strictEqual(page.status,200);
  assert.ok(page.text.includes('data-settings-filter'));
  assert.strictEqual((page.text.match(/class="card settings-section"/g)||[]).length,12);
  for (const id of ['ban-hang','sao-luu','thong-tin-shop','tuy-chon-bot','kenh-thong-bao','ngan-hang','doc-email','usdt','gmail','admin-telegram','nhat-ky']) {
    assert.ok(page.text.includes(`id="${id}"`));
  }
  assert.ok(page.text.includes('settings-summary'));
  for (const route of ['/settings','/settings/bot-options','/settings/channel','/settings/payment','/settings/email-test','/settings/email-format','/settings/usdt','/settings/gmail','/settings/admin']) {
    assert.ok(page.text.includes(`action="${route}"`),route);
  }
  const error = await owner.post('/settings',{shop_name:'',order_expire_minutes:'0'});
  assert.strictEqual(error.status,400);
  assert.ok(/id="thong-tin-shop" open/.test(error.text),'biểu mẫu lỗi mở sẵn để sửa');
});

test('tìm cài đặt không cần dấu, tự mở mục khớp và phục hồi khi xóa tìm kiếm', () => {
  const vm = require('node:vm');
  const listeners = {};
  const sections = [
    {textContent:'Đơn hàng và Ngân hàng',dataset:{},open:false,hidden:false},
    {textContent:'Nhận USDT · Tỷ giá',dataset:{},open:true,hidden:false},
  ];
  const empty = {hidden:true};
  const context = {document:{
    addEventListener:(type,fn)=>{(listeners[type]??=[]).push(fn);},
    querySelectorAll:selector=>selector==='[data-settings-list] .settings-section'?sections:[],
    querySelector:selector=>selector==='[data-settings-empty]'?empty:null,
    getElementById:()=>null,
  },window:{addEventListener:()=>{}},location:{hash:''}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/cms/public/app.js'),'utf8'),context);
  const input={value:'don hang',matches:selector=>selector==='[data-settings-filter]',closest:()=>null};
  for (const fn of listeners.input) fn({target:input});
  assert.strictEqual(sections[0].hidden,false);assert.strictEqual(sections[0].open,true);
  assert.strictEqual(sections[1].hidden,true);
  input.value='khong co muc nay';for(const fn of listeners.input)fn({target:input});
  assert.strictEqual(empty.hidden,false);
  input.value='';for(const fn of listeners.input)fn({target:input});
  assert.ok(sections.every(section=>!section.hidden));
  assert.strictEqual(sections[0].open,false);assert.strictEqual(sections[1].open,true);
  assert.strictEqual(empty.hidden,true);
});
