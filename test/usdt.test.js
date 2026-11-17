// Thanh toán USDT mạng TRON (TRC20) cho khách chọn 中文: mỗi đơn một số USDT lẻ riêng, bot đọc ví qua TronGrid,
// tiền vào đúng số là tự giao; tiền lạ thì báo chủ shop; địa chỉ ví sai (gõ nhầm) thì không cho lưu.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-usdt-'));
process.env.DB_PATH = path.join(tmp, 'usdt.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const i18n = require('../src/i18n');
const settings = require('../src/services/settingsService');
const usdt = require('../src/services/usdtPayment');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

// Địa chỉ TRC20 thật (công khai) dùng làm ví shop trong test; địa chỉ gõ sai 1 ký tự phải bị chặn
const ADDR = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G';
const TYPO = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32H';
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

const chain = []; // giao dịch trên "mạng TRON" giả lập
let lastUrl = '';
usdt.setFetch(async (url, opt) => {
  lastUrl = url;
  const u = new URL(url);
  assert.ok(u.pathname.includes(ADDR));
  return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, data: chain.slice().reverse() }) };
});
const pay = (micro, from = 'TPtKNQuP9goF725MLLvtF3smX9SaAs2SuR', token = USDT) => {
  chain.push({ transaction_id: 'tx' + chain.length + Math.random().toString(16).slice(2, 8), token_info: { address: token, decimals: 6, symbol: 'USDT' },
    block_timestamp: Date.now(), from, to: ADDR, type: 'Transfer', value: String(micro) });
};

const sent = [];
const telegram = { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } };
const bot = { telegram };
const h = { actions: [] };
const fake = new Proxy({ telegram }, { get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => h.actions.push({ pt, fn }) : () => {}) });
require('../src/handlers/quantitySelect')(fake);
const press = async (data, uid) => {
  const a = h.actions.find((x) => (typeof x.pt === 'string' ? x.pt === data : x.pt.test(data)));
  assert.ok(a, 'không có handler ' + data);
  const log = [];
  const ctx = { log, telegram, from: { id: uid, first_name: 'Li' }, chat: { type: 'private', id: uid }, match: typeof a.pt === 'string' ? [data] : data.match(a.pt),
    callbackQuery: { data }, answerCbQuery: async () => {}, reply: async (t, e) => log.push({ t, e }), replyWithHTML: async (t, e) => log.push({ t, e }),
    replyWithPhoto: async (p, o) => log.push({ t: o.caption, e: o }), editMessageText: async (t, e) => log.push({ t, e }) };
  await a.fn(ctx);
  return ctx;
};
const text = (c) => c.log.map((x) => x.t + JSON.stringify(x.e || {})).join('\n');

let pid;
test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name, language) VALUES (900, 'Li', 'zh'), (901, 'Lan', 'vi')").run();
  pid = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('Gemini Pro', 80000, 1)").run().lastInsertRowid;
  for (let i = 0; i < 5; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, 'gem-' + i);
});

test('địa chỉ ví TRC20: kiểm tra mã kiểm (gõ nhầm 1 ký tự là chặn), chỉ nhận mạng TRON', () => {
  assert.ok(usdt.validAddress(ADDR));
  assert.ok(!usdt.validAddress(TYPO), 'sai 1 ký tự');
  assert.ok(!usdt.validAddress('0x742d35Cc6634C0532925a3b844Bc454e4438f44e'), 'ví ETH/BEP20 không nhận');
  assert.ok(!usdt.validAddress(''));
});

test('số USDT mỗi đơn: theo tỷ giá, làm tròn lên cent, thêm số lẻ riêng để không trùng đơn khác', () => {
  settings.set('usd_rate', '27000');
  const a = usdt.quoteMicro(80000); // 80.000 / 27.000 = 2,963 → 2,97 + số lẻ
  assert.ok(a > 2970000 && a < 2980000, String(a));
  assert.strictEqual(usdt.format(2970100), '2.9701');
});

test('chưa bật USDT: khách 中文 vẫn trả bằng chuyển khoản như cũ', async () => {
  const c = await press(`qty_${pid}_1`, 900);
  assert.ok(/转账备注/.test(text(c)) && !/TRC20/.test(text(c)));
});

test('bật USDT: khách 中文 nhận mã QR ví TRC20 + số USDT chính xác + cảnh báo mạng; có nút đổi sang chuyển khoản ngân hàng', async () => {
  settings.set('usdt_address', ADDR);
  settings.set('usdt_enabled', '1');
  const c = await press(`qty_${pid}_2`, 900);
  const o = db.prepare("SELECT * FROM orders WHERE user_id = 900 AND quantity = 2 ORDER BY id DESC").get();
  assert.strictEqual(o.pay_method, 'usdt');
  const amount = usdt.format(o.usdt_amount);
  const t = text(c);
  assert.ok(t.includes(ADDR) && t.includes(amount) && /TRC20/.test(t) && /精确|准确/.test(t), t);
  assert.ok(new RegExp(`paybank_${o.id}`).test(t), 'có nút đổi sang ngân hàng');
  assert.ok(c.log[0].e && c.log[0].e.reply_markup, 'ảnh QR có nút');
});

test('khách tiếng Việt: vẫn chuyển khoản ngân hàng như cũ', async () => {
  const c = await press(`qty_${pid}_1`, 901);
  assert.ok(/Nội dung CK/.test(text(c)) && !/TRC20/.test(text(c)));
});

test('tiền USDT đúng số vào ví → tự giao hàng, ghi giao dịch; xử lý mỗi giao dịch 1 lần', async () => {
  const o = db.prepare("SELECT * FROM orders WHERE user_id = 900 AND quantity = 2 ORDER BY id DESC").get();
  pay(o.usdt_amount);
  sent.length = 0;
  const r = await usdt.poll(bot);
  assert.strictEqual(r.delivered, 1);
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  assert.ok(sent.some((s) => s.id === 900 && /gem-/.test(s.text)));
  assert.ok(/only_confirmed=true/.test(lastUrl) && lastUrl.includes(USDT), 'chỉ đọc giao dịch USDT đã xác nhận');
  const tx = db.prepare("SELECT * FROM payment_transactions WHERE code = 'USDT' AND order_id = ?").get(o.id);
  assert.ok(tx && tx.result === 'delivered');
  assert.strictEqual((await usdt.poll(bot)).delivered, 0, 'không giao lại');
});

test('tiền lạ (không khớp đơn nào) / token khác USDT: không giao; tiền lạ báo chủ shop kèm link giao dịch, cộng ví được trên CMS', async () => {
  pay(5000000);
  pay(2970100, 'TPtKNQuP9goF725MLLvtF3smX9SaAs2SuR', 'TXLAQ63Xg1NAzckPwKHvzw7CSEmLMEqcdj');
  sent.length = 0;
  const r = await usdt.poll(bot);
  assert.strictEqual(r.delivered, 0);
  assert.ok(sent.some((s) => s.id === 111 && /5\.0000 USDT/.test(s.text) && /tronscan/.test(s.text)));
  const t = db.prepare("SELECT * FROM payment_transactions WHERE result = 'usdt_unmatched'").get();
  assert.ok(t && t.amount === 135000, 'quy ra 135.000đ theo tỷ giá');
  assert.ok(require('../src/services/transactionService').CREDITABLE.includes('usdt_unmatched'));
});

test('đơn USDT đổi sang chuyển khoản ngân hàng (và ngược lại)', async () => {
  await press(`qty_${pid}_1`, 900);
  const o = db.prepare("SELECT * FROM orders WHERE user_id = 900 AND status = 'pending' ORDER BY id DESC").get();
  let c = await press(`paybank_${o.id}`, 900);
  assert.ok(/转账备注/.test(text(c)));
  assert.strictEqual(orderService.getById(o.id).pay_method, 'bank');
  c = await press(`payusdt_${o.id}`, 900);
  assert.ok(text(c).includes(ADDR));
  assert.strictEqual(orderService.getById(o.id).pay_method, 'usdt');
  c = await press(`paybank_${o.id}`, 901);
  assert.ok(!/转账备注/.test(text(c)), 'người khác không đổi được đơn');
});

test('CMS: chủ shop bật USDT + địa chỉ ví (xác nhận mã/mật khẩu), địa chỉ gõ nhầm bị chặn, báo chủ shop khi đổi', async () => {
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner', telegramId: '444' });
  const cms = await startTestCms({ bot });
  const owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  const page = await owner.get('/settings');
  assert.ok(page.text.includes('name="usdt_address"'));
  let r = await owner.post('/settings/usdt', { usdt_enabled: '1', usdt_address: TYPO, password: 'MatKhau-Rat-Dai-1' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/settings/usdt', { usdt_enabled: '1', usdt_address: ADDR, password: 'sai-mat-khau' });
  assert.strictEqual(r.status, 400);
  sent.length = 0;
  r = await owner.post('/settings/usdt', { usdt_enabled: '1', usdt_address: ADDR, password: 'MatKhau-Rat-Dai-1' });
  assert.strictEqual(r.status, 302);
  assert.ok(sent.some((s) => s.id === 444 && /USDT/.test(s.text)));
  await cms.close();
});
