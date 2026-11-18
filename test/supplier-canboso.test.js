// Mẫu nguồn "Canboso" theo tài liệu https://canboso.com/api/swagger (telegram-buyer API, buyer key tgb_…)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-cbs-'));
process.env.DB_PATH = path.join(tmp, 'cbs.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const sup = require('../src/services/supplierService');
const orderService = require('../src/services/orderService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');

const KEY = 'tgb_1234567890abcdef1234567890abcdef1234567890abcdef';
const calls = [];
const state = { balance: 300000, noMoney: false, hosts: new Set() };
const seenIdem = new Map();
const bot = { telegram: { sendMessage: async () => {} } };

// Giả lập máy chủ Canboso: /api/v2/telegram-buyer/{products,balance,purchase}, key qua header x-buyer-key / ?key=
const fake = async (url, opt) => {
  const u = new URL(url);
  state.hosts.add(u.origin);
  const body = opt.body ? JSON.parse(opt.body) : null;
  calls.push({ path: u.pathname, query: u.searchParams, method: opt.method, headers: opt.headers, body });
  const json = (o, st = 200) => ({ ok: st < 400, status: st, text: async () => JSON.stringify(o) });
  if (opt.headers['x-buyer-key'] !== KEY) return json({ success: false, lang: 'vi', message: 'API key không hợp lệ' }, 401);
  const p = u.pathname.replace('/api/v2/telegram-buyer', '');
  if (p === '/products') {
    return json({ success: true, walletCurrency: 'VND', products: [
      { productId: '64f0aaa', name: 'ChatGPT Plus', productType: 'account', price: { amount: 50000, currency: 'VND', text: '50.000 ₫' }, availability: { available: 7, sold: 3 }, promotions: [] },
      { productId: '64f0bbb', name: 'Gemini Pro (không giới hạn)', productType: 'account', price: { amount: 30000, currency: 'VND', text: '30.000 ₫' }, availability: { available: null, sold: 0 }, promotions: [] },
      { productId: 'slot_chatgpt_business', name: 'Business Slot', productType: 'slot', price: { amount: 90000, currency: 'VND', text: '' }, availability: {}, promotions: [], purchaseRequirements: { customerEmail: true } },
    ] });
  }
  if (p === '/balance') return json({ success: true, walletCurrency: 'VND', balance: state.balance, balanceVnd: state.balance });
  if (p === '/purchase' && opt.method === 'POST') {
    const idem = opt.headers['Idempotency-Key'];
    if (!idem || idem.length < 8) return json({ success: false, message: 'Idempotency-Key required' }, 400);
    if (seenIdem.has(idem)) return json(seenIdem.get(idem)); // gọi lại cùng mã → trả lại kết quả cũ, không mua thêm
    if (body.key !== KEY || typeof body.quantity !== 'number') return json({ success: false, message: 'bad request' }, 400);
    if (state.noMoney) {
      const r = { success: false, message: 'Số dư ví không đủ', payment: { currency: 'VND', balance: 0 } };
      seenIdem.set(idem, r);
      return json(r, 400);
    }
    state.balance -= 50000 * body.quantity;
    const r = { success: true, lang: 'vi',
      order: { orderCode: 'ORDER' + calls.length, status: 'completed', productId: body.product_id, productType: 'account', quantity: body.quantity, bonusQuantity: 0, finalQuantity: body.quantity },
      payment: { amount: 50000 * body.quantity, currency: 'VND', balance: state.balance },
      delivery: { accounts: Array.from({ length: body.quantity }, (_, i) => ({ user: `gpt${i}@mail.com`, password: `pw${i}`, verifyEmail: null, expiryText: null, otherInfo: '' })) } };
    seenIdem.set(idem, r);
    return json(r);
  }
  return json({ success: false, message: 'Not found' }, 404);
};
sup.setFetch(fake);

let s, pid;
test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
});

test('có mẫu "Canboso"; chọn mẫu + dán buyer key là đủ, tự dùng https://canboso.com', () => {
  assert.ok(sup.PRESETS.canboso && /Canboso/.test(sup.PRESETS.canboso.label));
  s = sup.save({ preset: 'canboso', name: 'Canboso', base_url: '', api_key: KEY, markup: '', active: '1' }, null);
  assert.strictEqual(s.base_url, 'https://canboso.com');
  // dán nhầm link tài liệu → vẫn đúng
  const a = sup.save({ preset: 'canboso', name: 'Dán link docs', base_url: 'https://canboso.com/api/swagger', api_key: KEY, markup: '', active: '0' }, null);
  assert.strictEqual(a.base_url, 'https://canboso.com');
  // shop khác cùng kiểu API: dán link của shop đó → chỉ lấy tên miền
  const b = sup.save({ preset: 'canboso', name: 'Shop khác', base_url: 'https://shopkhac.com/api/swagger', api_key: KEY, markup: '', active: '0' }, null);
  assert.strictEqual(b.base_url, 'https://shopkhac.com');
});

test('đồng bộ: đọc giá (price.amount) + kho (availability.available); kho trống = không giới hạn; bỏ loại slot', async () => {
  const r = await sup.sync(s.id);
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(sup.items(s.id).map((i) => [i.item_id, i.price, i.stock]).sort(),
    [['64f0aaa', 50000, 7], ['64f0bbb', 30000, 999]]);
  assert.strictEqual(sup.get(s.id).balance, 300000);
  const c = calls.find((x) => x.path.endsWith('/products'));
  assert.strictEqual(c.headers['x-buyer-key'], KEY);
});

test('khách mua 2 cái → mua bên nguồn (Idempotency-Key theo mã đơn, quantity là số) → giao "user|password"', async () => {
  pid = await sup.linkProduct({ supplierId: s.id, itemId: '64f0aaa' }, null);
  assert.strictEqual(db.prepare('SELECT price FROM products WHERE id = ?').get(pid).price, 60000);
  const o = orderService.create(700, pid, 2, 120000, 'PAYCBS001');
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(r.success, r.error);
  assert.deepStrictEqual(r.accounts, ['gpt0@mail.com|pw0', 'gpt1@mail.com|pw1']);
  const buy = calls.filter((x) => x.path.endsWith('/purchase')).pop();
  assert.deepStrictEqual(buy.body, { key: KEY, product_id: '64f0aaa', quantity: 2 });
  assert.strictEqual(buy.headers['Idempotency-Key'], 'shopbot-PAYCBS001');
  assert.ok(/^ORDER/.test(orderService.getById(o.id).supplier_order_id));
});

test('nguồn hết tiền → giữ đơn; nạp tiền rồi "thử lại" dùng mã chống trùng MỚI nên mua được', async () => {
  state.noMoney = true;
  const o = orderService.create(700, pid, 1, 60000, 'PAYCBS002');
  let r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(!r.success && /không đủ/.test(r.error), r.error);
  assert.strictEqual(orderService.getById(o.id).status, 'paid');
  state.noMoney = false;
  r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(r.success, r.error);
  const idems = calls.filter((x) => x.path.endsWith('/purchase')).slice(-2).map((x) => x.headers['Idempotency-Key']);
  assert.deepStrictEqual(idems, ['shopbot-PAYCBS002', 'shopbot-PAYCBS002-R1']);
});

test('nguồn không trả lời (quá thời gian) → thử lại GIỮ NGUYÊN mã chống trùng (không mua 2 lần)', async () => {
  const o = orderService.create(700, pid, 1, 60000, 'PAYCBS003');
  const real = calls.length;
  let first = true;
  // lần 1: nguồn đã mua nhưng mình không nhận được trả lời
  sup.setFetch(async (url, opt) => {
    const res = await fake(url, opt);
    if (first && url.includes('/purchase')) { first = false; const e = new Error('timeout'); e.name = 'TimeoutError'; throw e; }
    return res;
  });
  let r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(!r.success && /quá thời gian/.test(r.error));
  // thử lại sau 10 phút treo
  db.prepare("UPDATE orders SET supplier_attempt_at = 0 WHERE id = ?").run(o.id);
  const before = state.balance;
  r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(r.success, r.error);
  assert.strictEqual(state.balance, before, 'lần 2 trả lại kết quả cũ, nguồn không trừ thêm tiền');
  const idems = calls.slice(real).filter((x) => x.path.endsWith('/purchase')).map((x) => x.headers['Idempotency-Key']);
  assert.deepStrictEqual(idems, ['shopbot-PAYCBS003', 'shopbot-PAYCBS003']);
  sup.setFetch(fake);
});

test('buyer key sai: báo lỗi rõ khi đồng bộ', async () => {
  const bad = sup.save({ preset: 'canboso', name: 'Key sai', api_key: 'tgb_sai', markup: '', active: '1' }, null);
  const r = await sup.sync(bad.id);
  assert.ok(!r.ok && /không hợp lệ/.test(r.error), JSON.stringify(r));
});
