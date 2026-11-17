// Mẫu nguồn "Altivox" theo tài liệu https://api.altivoxai.com/api/docs (Internal Source API)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-alt-'));
process.env.DB_PATH = path.join(tmp, 'alt.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const sup = require('../src/services/supplierService');
const settings = require('../src/services/settingsService');
const orderService = require('../src/services/orderService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');

const KEY = 'isk_live_ABCDEF123456';
const calls = [];
const state = { stock: 5, balance: 200000, outOfStock: false };
const bot = { telegram: { sendMessage: async () => {} } };

// Giả lập máy chủ Altivox: header X-Source-Api-Key, đường dẫn /api/v1/internal-source/v1/...
sup.setFetch(async (url, opt) => {
  const u = new URL(url);
  calls.push({ path: u.pathname, method: opt.method, headers: opt.headers, body: opt.body ? JSON.parse(opt.body) : null });
  const json = (o, st = 200) => ({ ok: st < 400, status: st, text: async () => JSON.stringify(o) });
  assert.strictEqual(u.origin, 'https://api.altivoxai.com');
  if (opt.headers['X-Source-Api-Key'] !== KEY) return json({ statusCode: 403, message: 'Key is invalid / expired / revoked', error: 'Forbidden' }, 403);
  const p = u.pathname.replace('/api/v1/internal-source/v1', '');
  if (p === '/connect') return json({ ok: true }, 201);
  if (p === '/catalog') return json({ products: [{ id: 'clxyz123', name: 'Gemini Pro 18M', price: 45000, stock: state.stock }] });
  if (p === '/balance') return json({ balance: state.balance, connectionId: 'c1' });
  if (p === '/orders' && opt.method === 'POST') {
    const b = JSON.parse(opt.body);
    if (typeof b.quantity !== 'number') return json({ statusCode: 400, message: ['quantity must be a number'] }, 400);
    if (state.outOfStock) return json({ success: false, refunded: true, message: 'Out of stock, refunded' }, 201);
    state.balance -= 45000 * b.quantity;
    return json({ success: true, orderCode: 'SRC-20261117-AB12', deliveredText: Array.from({ length: b.quantity }, (_, i) => `gem${i}@mail.com|pw${i}`).join('\n') }, 201);
  }
  return json({ statusCode: 404, message: 'Not found' }, 404);
});

let s;
test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
  settings.set('bot_username', 'pikabushop_bot');
});

test('thêm nguồn Altivox: chỉ cần chọn mẫu + dán key; tự dùng địa chỉ API của Altivox', () => {
  s = sup.save({ preset: 'altivox', name: 'Altivox A', base_url: '', api_key: KEY, markup: '20', active: '1' }, null);
  assert.strictEqual(s.base_url, 'https://api.altivoxai.com/api/v1');
});

test('kết nối: báo bot của mình cho nguồn; đồng bộ catalog + số dư; key gửi qua header', async () => {
  assert.strictEqual(await sup.connect(s), true);
  const c = calls.find((x) => x.path.endsWith('/connect'));
  assert.deepStrictEqual(c.body, { clientName: require('../src/config').SHOP_NAME, botUsername: 'pikabushop_bot' });
  const r = await sup.sync(s.id);
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(sup.items(s.id).map((i) => [i.item_id, i.name, i.price, i.stock]), [['clxyz123', 'Gemini Pro 18M', 45000, 5]]);
  assert.strictEqual(sup.get(s.id).balance, 200000);
  assert.ok(calls.every((x) => !x.path.includes(KEY)), 'key không nằm trong đường dẫn');
});

test('khách mua 2 cái → đặt hàng Altivox (quantity là số, kèm mã đơn của mình) → giao 2 tài khoản, lưu orderCode', async () => {
  const pid = await sup.linkProduct({ supplierId: s.id, itemId: 'clxyz123' }, null);
  assert.strictEqual(db.prepare('SELECT price FROM products WHERE id = ?').get(pid).price, 54000);
  const o = orderService.create(700, pid, 2, 108000, 'PAYALT001');
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(r.success, r.error);
  assert.deepStrictEqual(r.accounts, ['gem0@mail.com|pw0', 'gem1@mail.com|pw1']);
  const buy = calls.filter((x) => x.path.endsWith('/orders')).pop();
  assert.deepStrictEqual(buy.body, { productId: 'clxyz123', quantity: 2, clientOrderCode: 'PAYALT001' });
  assert.strictEqual(orderService.getById(o.id).supplier_order_id, 'SRC-20261117-AB12');
});

test('Altivox hết hàng (tự hoàn tiền bên nguồn) → không giao, giữ đơn, lưu lý do', async () => {
  const pid = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'clxyz123'").get().id;
  state.outOfStock = true;
  const o = orderService.create(700, pid, 1, 54000, 'PAYALT002');
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(!r.success && /Out of stock/.test(r.error));
  assert.strictEqual(orderService.getById(o.id).status, 'paid');
  state.outOfStock = false;
});

test('key sai / hết hạn: báo lỗi rõ khi đồng bộ', async () => {
  const bad = sup.save({ preset: 'altivox', name: 'Key sai', api_key: 'sai', markup: '', active: '1' }, null);
  const r = await sup.sync(bad.id);
  assert.ok(!r.ok && /invalid/.test(r.error));
});

test('trường lạ trong catalog: báo rõ nguồn trả về những trường nào (để chỉnh nhanh)', async () => {
  sup.setFetch(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ products: [{ sku: 'x', title: 'A', cost: 1 }] }) }));
  const r = await sup.sync(s.id);
  assert.ok(!r.ok && /sku, title, cost/.test(r.error), r.error);
});

test('ô Endpoint dễ tính: quên https:// tự thêm; dán link tài liệu Altivox tự sửa; dán nhầm key thì báo rõ', () => {
  assert.strictEqual(sup.checkBaseUrl('api.nguon.com/'), 'https://api.nguon.com');
  assert.strictEqual(sup.checkBaseUrl(' https://api.nguon.com/v1 '), 'https://api.nguon.com/v1');
  const a = sup.save({ preset: 'altivox', name: 'Dán link docs', base_url: 'https://api.altivoxai.com/api/docs', api_key: 'k', markup: '', active: '1' }, null);
  assert.strictEqual(a.base_url, 'https://api.altivoxai.com/api/v1');
  const b = sup.save({ preset: 'altivox', name: 'Không https', base_url: 'api.altivoxai.com', api_key: 'k', markup: '', active: '1' }, null);
  assert.strictEqual(b.base_url, 'https://api.altivoxai.com/api/v1');
  assert.throws(() => sup.save({ preset: 'custom', name: 'Dán key', base_url: 'isk_live_ABCDEF123456', api_key: 'k', markup: '', active: '1' }, null), /đừng dán API key/);
});
