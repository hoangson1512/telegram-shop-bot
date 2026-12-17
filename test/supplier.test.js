// Nguồn hàng sỉ qua API: đồng bộ catalog + giá (công thức kiểu Altivox), khách trả tiền là bot tự mua bên nguồn và giao,
// không bán lỗ, nguồn lỗi thì giữ đơn + báo chủ shop, mỗi đơn chỉ mua 1 lần.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-sup-'));
process.env.DB_PATH = path.join(tmp, 'sup.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const sup = require('../src/services/supplierService');
const orderService = require('../src/services/orderService');
const productService = require('../src/services/productService');
const wallet = require('../src/services/walletService');
const email = require('../src/services/emailPayment');
const { deliverOrder } = require('../src/handlers/paymentConfirm');

const sent = [];
const bot = { telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } };
let seq = 0;

// ── Nguồn giả lập (https://nguon.test) ──
const fake = { items: [{ id: 'A1', name: 'Gemini Pro 18 tháng', price: 50000, stock: 3 }, { id: 'B2', name: 'Capcut Pro', price: 12345, stock: 0 }],
  buys: [], fail: null, delay: 0, balance: 900000 };
sup.setFetch(async (url, opt) => {
  const u = new URL(url);
  const json = (o, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(o) });
  if (u.searchParams.get('api_key') !== 'KEY-1' && !(opt.body && opt.body.includes('KEY-1'))) return json({ success: false, message: 'Sai key' }, 401);
  if (u.pathname === '/api/products') return json({ success: true, data: fake.items });
  if (u.pathname === '/api/balance') return json({ balance: fake.balance });
  if (u.pathname === '/api/buy') {
    if (fake.delay) await new Promise((r) => setTimeout(r, fake.delay));
    const b = JSON.parse(opt.body);
    if (fake.fail) return json({ success: false, message: fake.fail });
    const it = fake.items.find((x) => x.id === b.product_id);
    fake.buys.push(b);
    it.stock -= Number(b.quantity);
    return json({ success: true, order_id: 'SRC-' + fake.buys.length, data: Array.from({ length: Number(b.quantity) }, (_, i) => `acc${fake.buys.length}-${i}|pass`) });
  }
  return json({ message: 'not found' }, 404);
});

let s;
const order = (uid, pid, qty, total) => orderService.create(uid, pid, qty, total, 'PAYS' + String(++seq).padStart(5, '0'));

test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan'), (701, 'Minh')").run();
});

test('cấu hình: chỉ https + tên miền công khai; bản đồ API phải có buy và list/item', () => {
  assert.throws(() => sup.checkBaseUrl('http://nguon.com'), /https/);
  assert.throws(() => sup.checkBaseUrl('https://127.0.0.1'), /nội bộ/);
  assert.throws(() => sup.checkBaseUrl('https://192.168.1.5'), /nội bộ/);
  assert.throws(() => sup.validateConfig('{"list":{"path":"/x"}}'), /buy/);
  assert.throws(() => sup.validateConfig('không phải json'), /JSON/);
  s = sup.save({ name: 'Nguồn A', base_url: 'https://nguon.test/', api_key: 'KEY-1', markup: '20', active: '1' }, null);
  assert.strictEqual(s.base_url, 'https://nguon.test');
  assert.deepStrictEqual([s.markup_type, s.markup_value], ['percent', 20]);
});

test('giá bán kiểu Altivox: % tăng giá, để trống = +10.000đ, làm tròn 1.000đ, không dưới giá nguồn', () => {
  const p = (src, m) => { const x = sup.parseMarkup(m); return sup.sellPrice(src, x.type, x.value); };
  assert.strictEqual(p(18000, ''), 28000);
  assert.strictEqual(p(18000, '20'), 22000);
  assert.strictEqual(p(12345, '10'), 14000, '13.579,5 → 14.000 (từ 500 làm tròn lên)');
  assert.strictEqual(p(20400, '0'), 21000, 'làm tròn xuống sẽ dưới giá nguồn → lên');
  assert.throws(() => sup.parseMarkup('abc'), /%/);
  assert.throws(() => sup.parseMarkup('600'), /500/);
});

test('đồng bộ: lấy catalog + số dư; bán 1 món nguồn → giá = nguồn + %, kho = kho nguồn; bot hiện đúng', async () => {
  const r = await sup.sync(s.id);
  assert.ok(r.ok, r.error);
  assert.strictEqual(sup.items(s.id).length, 2);
  assert.strictEqual(sup.get(s.id).balance, 900000);
  const pid = await sup.linkProduct({ supplierId: s.id, itemId: 'A1' }, null);
  const p = productService.getById(pid);
  assert.strictEqual(p.name, 'Gemini Pro 18 tháng');
  assert.strictEqual(p.price, 60000);
  assert.strictEqual(p.cost_price, 50000);
  assert.strictEqual(p.display_stock, 3);
  assert.ok(productService.getForBot().some((x) => x.id === pid));
  fake.items[0].price = 55000;
  await sup.sync(s.id);
  assert.strictEqual(productService.getById(pid).price, 66000, 'nguồn tăng giá → giá bán tự tăng');
  const pid2 = await sup.linkProduct({ supplierId: s.id, itemId: 'B2', markup: '' }, null);
  assert.strictEqual(productService.getById(pid2).price, 15000, 'lãi riêng để trống = theo % chung của nguồn (20%)');
  await sup.linkProduct({ supplierId: s.id, itemId: 'B2', productId: pid2, markup: '50' }, null);
  assert.strictEqual(productService.getById(pid2).price, 19000, 'lãi riêng 50%: 18.517,5 → 19.000');
  assert.strictEqual(productService.getById(pid2).display_stock, 0);
  fake.items[0].price = 50000;
  await sup.sync(s.id);
});

test('khách chuyển khoản → bot mua bên nguồn → giao ngay; có mã đối soát, giá vốn = giá nguồn; /donhang xem lại được', async () => {
  const pid = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'A1'").get().id;
  const o = order(700, pid, 1, 60000);
  sent.length = 0;
  assert.strictEqual(await email.handleEmail(bot, { messageId: 'sup-1', subject: '', text: `vừa tăng 60.000 VND. Mô tả: ${o.payment_code}` }), 'delivered');
  const d = orderService.getById(o.id);
  assert.strictEqual(d.status, 'delivered');
  assert.strictEqual(d.supplier_order_id, 'SRC-1');
  assert.strictEqual(d.unit_cost, 50000);
  assert.ok(sent.some((x) => x.id === 700 && /acc1-0\|pass/.test(x.text)));
  assert.deepStrictEqual(productService.getOrderAccounts(o.id), ['acc1-0|pass']);
  assert.strictEqual(productService.getById(pid).display_stock, 2, 'kho trừ ngay');
});

test('bấm giao 2 lần cùng lúc chỉ mua bên nguồn 1 lần', async () => {
  const pid = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'A1'").get().id;
  const o = order(701, pid, 1, 60000);
  const before = fake.buys.length;
  fake.delay = 50;
  const [a, b] = await Promise.all([deliverOrder(bot, o.id, { manual: true }), deliverOrder(bot, o.id, { manual: true })]);
  fake.delay = 0;
  assert.strictEqual(fake.buys.length - before, 1);
  assert.ok(a.success !== b.success, 'một lần thành công, một lần báo đã xử lý');
});

test('nguồn lỗi (hết tiền): giữ đơn "đã trả", báo chủ shop 1 lần, khách được báo; nạp xong "thử lại" là giao', async () => {
  const pid = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'A1'").get().id;
  fake.items[0].stock = 5;
  const o = order(700, pid, 1, 60000);
  fake.fail = 'Số dư không đủ';
  sent.length = 0;
  assert.strictEqual(await email.handleEmail(bot, { messageId: 'sup-2', subject: '', text: `vừa tăng 60.000 VND. Mô tả: ${o.payment_code}` }), 'paid_no_stock');
  const w = orderService.getById(o.id);
  assert.strictEqual(w.status, 'paid');
  assert.strictEqual(w.supplier_status, 'failed');
  assert.ok(/Số dư không đủ/.test(w.supplier_error));
  assert.strictEqual(sent.filter((x) => x.id === 111 && /không giao được/i.test(x.text)).length, 1, 'chỉ 1 tin báo chủ shop');
  assert.ok(sent.some((x) => x.id === 700 && /nhận được thanh toán/.test(x.text)));
  fake.fail = null;
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(r.success, r.error);
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
});

test('nguồn tăng giá cao hơn tiền khách đã trả: KHÔNG mua (tránh lỗ), giữ đơn, báo lý do', async () => {
  const pid = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'A1'").get().id;
  const o = order(700, pid, 1, 60000);
  fake.items[0].price = 70000;
  const before = fake.buys.length;
  sent.length = 0;
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(!r.success);
  assert.strictEqual(fake.buys.length, before, 'không gọi mua');
  assert.ok(sent.some((x) => x.id === 111 && /tránh lỗ/.test(x.text)));
  fake.items[0].price = 50000;
});

test('nguồn hết hàng / không đủ: không mua, giữ đơn', async () => {
  const pid2 = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'B2'").get().id;
  const o = order(700, pid2, 1, 22000);
  const before = fake.buys.length;
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(!r.success && /chỉ còn 0/.test(r.error));
  assert.strictEqual(fake.buys.length, before);
  assert.strictEqual(orderService.getById(o.id).status, 'paid');
});

test('trả bằng số dư: trừ ví rồi mua bên nguồn, giao ngay', async () => {
  const pid = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'A1'").get().id;
  wallet.credit(701, 100000, 'adjust', { ref: 'sup-test' });
  const o = order(701, pid, 1, 60000);
  sent.length = 0;
  const r = await wallet.payOrder(bot, o.id, 701);
  assert.ok(r.ok, r.error);
  assert.strictEqual(wallet.getBalance(701), 40000);
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  assert.ok(sent.some((x) => x.id === 701 && /\|pass/.test(x.text)));
});

test('nguồn kiểu 2 bước (mua trả mã đơn, rồi lấy hàng theo mã) và lấy giá từng sản phẩm', async () => {
  let polls = 0;
  sup.setFetch(async (url) => {
    const u = new URL(url);
    const json = (o) => ({ ok: true, status: 200, text: async () => JSON.stringify(o) });
    if (u.pathname === '/getStock') return json({ success: 'true', name: 'Gmail cổ', price: '8000', stock: '9' });
    if (u.pathname === '/buyProducts') return json({ success: 'true', order_id: 'TX77' });
    if (u.pathname === '/getProducts') { polls++; return json({ success: 'true', data: polls < 2 ? [] : [{ product: 'mail@x.com|pw' }] }); }
    return json({});
  });
  const s2 = sup.save({ name: 'Nguồn 2 bước', base_url: 'https://hai.test', api_key: 'K2', markup: '', active: '1', config: JSON.stringify({
    item: { path: '/getStock?kioskToken={id}&userToken={key}', name: 'name', price: 'price', stock: 'stock' },
    buy: { path: '/buyProducts?kioskToken={id}&userToken={key}&quantity={qty}', ok: 'success', orderId: 'order_id' },
    fetch: { path: '/getProducts?orderId={order}&userToken={key}', accounts: 'data', accountField: 'product', retries: 3, waitMs: 0 },
  }) }, null);
  const pid = await sup.linkProduct({ supplierId: s2.id, itemId: 'KIOSK1' }, null);
  await sup.sync(s2.id);
  const p = productService.getById(pid);
  assert.deepStrictEqual([p.name, p.price, p.display_stock], ['Gmail cổ', 18000, 9]);
  const o = order(700, pid, 1, 18000);
  const r = await deliverOrder(bot, o.id, { manual: true });
  assert.ok(r.success, r.error);
  assert.deepStrictEqual(r.accounts, ['mail@x.com|pw']);
  assert.strictEqual(orderService.getById(o.id).supplier_order_id, 'TX77');
  assert.strictEqual(polls, 2, 'chờ nguồn chuẩn bị hàng rồi lấy lại');
});

test('hàng nguồn sỉ không gây báo "hết hàng" kho tay', async () => {
  const pid = db.prepare("SELECT id FROM products WHERE supplier_item_id = 'A1'").get().id;
  sent.length = 0;
  await require('../src/services/stockAlert').check(bot, pid);
  assert.ok(!sent.some((x) => /HẾT HÀNG/.test(x.text)));
});

test('Laha Store: phân trang, giá Point lẻ, số dư VNĐ, chống mua trùng sau timeout và lỗi API', async () => {
  const calls = [], receipts = new Map();
  let timeout = false, deny = false, badPage = false, charges = 0;
  const response = (body, status = 200) => ({ok:status<400,status,text:async()=>JSON.stringify(body)});
  sup.setFetch(async (url, opt) => {
    const u = new URL(url);
    assert.strictEqual(u.origin, 'https://lahastore.store');
    assert.strictEqual(opt.headers['X-API-Key'], 'FAKE-LAHA-KEY');
    assert.ok(!url.includes('FAKE-LAHA-KEY'));
    calls.push({u,body:opt.body});
    if (u.pathname.endsWith('/products')) {
      const page = Number(u.searchParams.get('page'));
      if (page===2 && badPage) return response({ok:false,error:'Invalid key'},401);
      return response({ok:true,products:page===1 ? Array.from({length:50},(_,i)=>({id:i+1,name:'Laha '+i,price:0.125,stock:4})) : [{id:51,name:'Laha VND',priceVnd:41000,price:9,stock:2}]});
    }
    if (u.pathname.endsWith('/balance')) return response({ok:true,wallet:{point:1.5}});
    if (u.pathname.endsWith('/orders')) {
      const b=JSON.parse(opt.body);
      assert.strictEqual(typeof b.productId,'number');
      assert.strictEqual(typeof b.qty,'number');
      assert.strictEqual(b.currency,'point');
      if (deny) return response({ok:false,code:'INSUFFICIENT_BALANCE',error:'Không đủ Point'},402);
      if (!receipts.has(b.shopOrderId)) {charges++;receipts.set(b.shopOrderId,{ok:true,order:{orderCode:'LAHA-'+charges,status:'completed',accounts:['fake-laha|password']}});}
      if (timeout) {timeout=false;const e=new Error('timeout');e.name='TimeoutError';throw e;}
      return response(receipts.get(b.shopOrderId));
    }
    throw Error('Unexpected fake endpoint');
  });
  const source=sup.save({preset:'laha',name:'Laha giả',base_url:'https://lahastore.store/api/v1/docs',api_key:'FAKE-LAHA-KEY',markup:'',active:'1'},null);
  assert.strictEqual(source.base_url,'https://lahastore.store/api/v1');
  const rows=await sup.listItems(source);
  assert.strictEqual(rows.length,51);
  assert.strictEqual(rows[0].price,3250,'nhân trước khi làm tròn Point');
  assert.strictEqual(rows[50].price,41000,'giá VNĐ rõ ràng được ưu tiên');
  assert.strictEqual(await sup.getBalance(source),39000);
  const synced=await sup.sync(source.id);
  assert.ok(synced.ok,synced.error);
  const pid=await sup.linkProduct({supplierId:source.id,itemId:'1'},null);
  const o=order(700,pid,1,14000);
  timeout=true;
  const first=await deliverOrder(bot,o.id);
  assert.ok(!first.success);
  const retry=await deliverOrder(bot,o.id,{manual:true});
  assert.ok(!retry.success);
  assert.equal(orderService.getById(o.id).supplier_status,'unknown');
  const recovered=await sup.buy(source,'1',1,o.payment_code);
  assert.ok(recovered.accounts.length);
  assert.strictEqual(charges,1,'nguồn chỉ trừ tiền một lần');
  assert.strictEqual(orderService.getById(o.id).status,'paid');
  const ids=calls.filter(c=>c.body).map(c=>JSON.parse(c.body).shopOrderId);
  assert.strictEqual(ids[0],ids[1]);
  const replay=await deliverOrder(bot,o.id);
  assert.ok(!replay.success);
  assert.strictEqual(charges,1);
  await assert.rejects(sup.buy(source,'1',1,''),/mã đơn cố định/);
  deny=true;
  await assert.rejects(sup.buy(source,'1',1,'TEST-DENY'),e=>e.definite && /Không đủ Point/.test(e.message));
  badPage=true;
  await assert.rejects(sup.listItems(source),/401/);
});
