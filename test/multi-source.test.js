// Một sản phẩm, nhiều nguồn: khách thấy 1 dòng (số còn cộng các nguồn), bot mua ở nguồn rẻ nhất còn hàng,
// nguồn lỗi chắc chắn thì chuyển nguồn kế tiếp, chưa rõ (quá thời gian) thì DỪNG để không mua 2 lần
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-multi-'));
process.env.DB_PATH = path.join(tmp, 'multi.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

process.env.BOT_ENV_FILE = path.join(tmp,'fake.env');
process.env.BACKUP_DIR = tmp;
process.env.CMS_PORT = '43810';
process.env.BOT_LOCK_PORT = '43811';
fs.writeFileSync(process.env.BOT_ENV_FILE,'GMAIL_USER=\nGMAIL_APP_PASSWORD=\n');
const db = require('../src/database');
const sup = require('../src/services/supplierService');
const orderService = require('../src/services/orderService');
const productService = require('../src/services/productService');
const staffService = require('../src/services/staffService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

// 2 nguồn giả lập: A (nguon-a.test) và B (nguon-b.test), mỗi nguồn 1 món ChatGPT, tên khác nhau
const shops = {
  'nguon-a.test': { item: { id: 'gpt-a', name: 'GPT Plus 1M BHF', price: 45000, stock: 3 }, fail: null, buys: [] },
  'nguon-b.test': { item: { id: 'gpt-b', name: 'ChatGPT Plus 30 ngày', price: 40000, stock: 2 }, fail: null, buys: [] },
};
sup.setFetch(async (url, opt) => {
  const u = new URL(url);
  const shop = shops[u.hostname];
  const json = (o, st = 200) => ({ ok: st < 400, status: st, text: async () => JSON.stringify(o) });
  if (u.pathname === '/products') return json({ data: [shop.item] });
  if (u.pathname === '/buy') {
    const b = JSON.parse(opt.body);
    if (shop.fail === 'money') return json({ success: false, message: 'Số dư không đủ' });
    if (shop.fail === 'timeout') { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }
    if (shop.item.stock < b.quantity) return json({ success: false, message: 'Hết hàng' });
    shop.item.stock -= b.quantity;
    shop.buys.push(b);
    return json({ success: true, order_id: u.hostname + '-' + shop.buys.length, data: Array.from({ length: shop.fail === 'partial' ? b.quantity - 1 : b.quantity }, (_, i) => `${u.hostname}-acc${shop.buys.length}-${i}`) });
  }
  return json({ message: 'nf' }, 404);
});

const cfg = JSON.stringify({
  list: { method: 'GET', path: '/products', items: 'data', id: 'id', name: 'name', price: 'price', stock: 'stock' },
  buy: { method: 'POST', path: '/buy', bodyType: 'json', body: { product_id: '{id}', quantity: '{qty}' }, ok: 'success', accounts: 'data', orderId: 'order_id', error: 'message' },
});
const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); } } };
let A, B, pid, cms, owner, seq = 0;
const product = () => db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
const order = (qty = 1) => orderService.create(700, pid, qty, product().price * qty, 'PAYM' + String(++seq).padStart(5, '0'));

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
  A = sup.save({ preset: 'custom', name: 'Nguồn A', base_url: 'https://nguon-a.test', api_key: 'ka', config: cfg, markup: '', active: '1' }, null);
  B = sup.save({ preset: 'custom', name: 'Nguồn B', base_url: 'https://nguon-b.test', api_key: 'kb', config: cfg, markup: '', active: '1' }, null);
  assert.ok((await sup.sync(A.id)).ok && (await sup.sync(B.id)).ok);
  pid = await sup.linkProduct({ supplierId: A.id, itemId: 'gpt-a' }, null); // nguồn chính = A
  db.prepare("UPDATE products SET name = 'ChatGPT Plus – BH 1 tháng' WHERE id = ?").run(pid);
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
});
test.after(async () => { await cms.close(); });

test('trang sửa sản phẩm: thấy nguồn chính + chọn được món của nguồn khác (tên khác) làm nguồn dự phòng', async () => {
  let page = (await owner.get(`/products/${pid}/edit`)).text;
  assert.ok(/Nguồn hàng của sản phẩm này/.test(page) && /Chính/.test(page));
  assert.ok(page.includes(`value="${B.id}:gpt-b"`) && /ChatGPT Plus 30 ngày/.test(page));
  assert.ok(!page.includes(`value="${A.id}:gpt-a"`), 'không cho chọn lại nguồn chính');
  const r = await owner.post(`/products/${pid}/sources`, { source: `${B.id}:gpt-b` });
  assert.ok(/msg=source_added/.test(r.location), r.location);
  page = (await owner.get(`/products/${pid}/edit`)).text;
  assert.ok(/Dự phòng/.test(page) && /ChatGPT Plus 30 ngày/.test(page));
});

test('khách thấy 1 dòng: số còn = lượng lớn nhất mua được tại một nguồn; giá bán theo nguồn chính (A còn hàng)', () => {
  const p = productService.getById(pid);
  assert.strictEqual(p.display_stock, 3);
  assert.strictEqual(p.price, 55000, '45.000 + 10.000');
  assert.strictEqual(productService.getForBot().filter((x) => /ChatGPT/.test(x.name)).length, 1);
});

test('mua: bot chọn nguồn RẺ NHẤT còn hàng (B 40.000), lãi tính theo giá B', async () => {
  const o = order(1);
  const r = await deliverOrder(bot, o.id);
  assert.ok(r.success, r.error);
  assert.ok(/nguon-b\.test/.test(r.accounts[0]));
  const done = orderService.getById(o.id);
  assert.strictEqual(done.unit_cost, 40000);
  assert.strictEqual(done.source_supplier_id, B.id);
  assert.strictEqual(productService.getById(pid).display_stock, 3);
});

test('nguồn rẻ hết tiền → tự chuyển sang nguồn kia, khách vẫn nhận hàng ngay', async () => {
  shops['nguon-b.test'].fail = 'money';
  const o = order(1);
  const r = await deliverOrder(bot, o.id);
  assert.ok(r.success, r.error);
  assert.ok(/nguon-a\.test/.test(r.accounts[0]));
  assert.strictEqual(orderService.getById(o.id).source_supplier_id, A.id);
  shops['nguon-b.test'].fail = null;
});

test('đơn cần nhiều hơn số còn ở nguồn rẻ → mua ở nguồn đủ hàng', async () => {
  // B còn 1, A còn 2 → đơn 2 cái phải mua ở A
  const o = order(2);
  const r = await deliverOrder(bot, o.id);
  assert.ok(r.success, r.error);
  assert.ok(r.accounts.every((a) => /nguon-a\.test/.test(a)));
});

test('nguồn chưa rõ đã mua chưa (quá thời gian) → DỪNG, không mua ở nguồn khác (tránh mua 2 lần)', async () => {
  shops['nguon-b.test'].item.stock = 5;
  await sup.sync(B.id);
  shops['nguon-b.test'].fail = 'timeout';
  const buysA = shops['nguon-a.test'].buys.length;
  const o = order(1);
  const r = await deliverOrder(bot, o.id);
  assert.ok(!r.success && /quá thời gian/.test(r.error), r.error);
  assert.strictEqual(shops['nguon-a.test'].buys.length, buysA, 'không mua sang nguồn A');
  assert.strictEqual(orderService.getById(o.id).status, 'paid');
  assert.equal(orderService.getById(o.id).supplier_status,'unknown');
  assert.equal(orderService.getById(o.id).source_supplier_id,B.id);
  shops['nguon-b.test'].fail = null;
  assert.equal((await require('../src/services/walletService').refundOrder(bot,o.id,null)).ok,false);
  const page=await owner.get('/orders/'+o.id);
  assert.equal(page.status,200);
  assert.ok(page.text.includes('Đã đối soát'));
  const again = await deliverOrder(bot,o.id);
  assert.equal(again.success,false);
  assert.equal(shops['nguon-a.test'].buys.length,buysA);
  await owner.post('/orders/'+o.id+'/supplier-rejected',{});
  assert.equal(orderService.getById(o.id).supplier_status,'failed');
  assert.equal((await require('../src/services/walletService').refundOrder(bot,o.id,null)).ok,true);
  assert.equal((await require('../src/services/walletService').refundOrder(bot,o.id,null)).ok,false);
});

test('cả 2 nguồn đều không mua được → giữ đơn, báo chủ shop lý do từng nguồn', async () => {
  shops['nguon-a.test'].item.stock = 5;
  await sup.sync(A.id);
  shops['nguon-a.test'].fail = 'money';
  shops['nguon-b.test'].fail = 'money';
  sent.length = 0;
  const o = order(1);
  const r = await deliverOrder(bot, o.id);
  assert.ok(!r.success);
  assert.ok(/Nguồn A: Số dư không đủ/.test(r.error) && /Nguồn B: Số dư không đủ/.test(r.error), r.error);
  assert.ok(sent.some((s) => s.id === 111 && /đã thử các nguồn/.test(s.text)));
  shops['nguon-a.test'].fail = null;
  shops['nguon-b.test'].fail = null;
});

test('nguồn chính hết hàng → giá bán theo nguồn rẻ nhất còn hàng; tắt nguồn thì không cộng số còn', async () => {
  shops['nguon-a.test'].item.stock = 0;
  await sup.sync(A.id);
  let p = productService.getById(pid);
  assert.strictEqual(p.display_stock, shops['nguon-b.test'].item.stock);
  assert.strictEqual(p.price, 50000, 'theo B: 40.000 + 10.000');
  db.prepare('UPDATE suppliers SET active = 0 WHERE id = ?').run(B.id);
  sup.refreshProduct(pid);
  assert.strictEqual(productService.getById(pid).display_stock, 0);
  db.prepare('UPDATE suppliers SET active = 1 WHERE id = ?').run(B.id);
  sup.refreshProduct(pid);
});

test('bỏ nguồn dự phòng → quay về 1 nguồn như cũ', async () => {
  await owner.get(`/products/${pid}/edit`);
  const b = sup.backupsOf(pid)[0];
  const r = await owner.post(`/products/${pid}/sources/${b.id}/delete`, {});
  assert.ok(/msg=source_removed/.test(r.location));
  assert.strictEqual(sup.backupsOf(pid).length, 0);
  assert.strictEqual(productService.getById(pid).display_stock, 0, 'chỉ còn nguồn A (đang hết)');
});

test('xóa nguồn chính khi có nguồn dự phòng → nguồn dự phòng lên làm nguồn chính, vẫn bán tiếp', async () => {
  await sup.addBackup(pid, B.id, 'gpt-b', null);
  sup.remove(A.id, null);
  const p = product();
  assert.strictEqual(p.supplier_id, B.id);
  assert.strictEqual(p.supplier_item_id, 'gpt-b');
  assert.strictEqual(p.is_active, 1);
  assert.strictEqual(sup.backupsOf(pid).length, 0);
  assert.ok(p.supplier_stock > 0);
});

test('sản phẩm chưa nối nguồn / chọn trùng nguồn chính → báo lỗi rõ', async () => {
  const own = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('Tự nhập', 1000, 1)").run().lastInsertRowid;
  await assert.rejects(sup.addBackup(own, B.id, 'gpt-b', null), /chưa nối nguồn/);
  await assert.rejects(sup.addBackup(pid, B.id, 'gpt-b', null), /nguồn chính/);
});

test('Nguồn trả thiếu: giữ hàng, chặn hoàn toàn bộ, bổ sung kho giao đủ một lần', async () => {
  shops['nguon-b.test'].item.stock=10;
  shops['nguon-b.test'].fail='partial';
  await sup.sync(B.id);
  const o=order(2);
  const before=shops['nguon-b.test'].buys.length;
  const r=await deliverOrder(bot,o.id);
  assert.equal(r.success,false);
  assert.equal(orderService.getById(o.id).status,'paid');
  assert.equal(orderService.getById(o.id).supplier_status,'partial');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM stock WHERE order_id=?').get(o.id).n,1);
  assert.equal((await require('../src/services/walletService').refundOrder(bot,o.id,null)).ok,false);
  await deliverOrder(bot,o.id);
  assert.equal(shops['nguon-b.test'].buys.length,before+1);
  db.prepare("INSERT INTO stock(product_id,data,cost) VALUES(?,'hang-bu-gia',20000)").run(pid);
  db.prepare('UPDATE products SET supplier_id=NULL,supplier_item_id=NULL WHERE id=?').run(pid);
  const done=await deliverOrder(bot,o.id);
  assert.equal(done.success,true);
  assert.equal(done.accounts.length,2);
  assert.equal(orderService.getById(o.id).unit_cost,30000);
  assert.equal(orderService.getById(o.id).supplier_error,null);
  assert.equal((await deliverOrder(bot,o.id)).success,false);
  assert.equal(shops['nguon-b.test'].buys.length,before+1);
  shops['nguon-b.test'].fail=null;
});

test('CMS sản phẩm: kết hợp bộ lọc, phân trang sau lọc và quyền nhân viên', async () => {
 const prefix='UI-fake-';
 for(let i=0;i<31;i++) db.prepare('INSERT INTO products(name,price,is_active,sheet_stock) VALUES(?,10000,?,?)').run(prefix+i,i===30?0:1,i===29?0:3);
 let p=await owner.get('/products?q=UI-fake-&selling=on&stock=in&source=local');
 assert.equal(p.status,200);
 assert.ok(p.text.includes('29 sản phẩm'));
 assert.ok(p.text.includes('Trang 1 / 2'));
 assert.ok(p.text.includes('product-bulk" hidden'));
 assert.ok(p.text.includes('<summary class="btn btn-sm">Thao tác</summary>'));
 p=await owner.get('/products?q=UI-fake-&selling=on&stock=in&source=local&page=2');
 assert.equal(p.status,200);
 assert.ok(p.text.includes('Trang 2 / 2'));
 assert.equal((p.text.match(/class="cell-title"/g)||[]).length,4);
 p=await owner.get('/products?q=UI-fake-&selling=off');
 assert.equal((p.text.match(/class="cell-title"/g)||[]).length,1);
 p=await owner.get('/products?q=not-existing-fake');
 assert.equal(p.status,200);assert.ok(p.text.includes('0 sản phẩm'));
});

test('Dashboard việc cần xử lý: số đếm đúng, bộ lọc đúng, giữ quyền nhân viên', async () => {
 const before=Object.fromEntries(orderService.workQueue().map(x=>[x.key,x.count]));
 const id=db.prepare("INSERT INTO products(name,price,is_active) VALUES('QUEUE-FAKE',10000,1)").run().lastInsertRowid;
 const ids={};
 for(const [key,state,supplier,sentFlag] of [['waiting','paid',null,0],['partial','paid','partial',0],['review','paid','unknown',0],['unsent','delivered',null,0],['done','delivered',null,1],['cancel','cancelled',null,0]]) {
  const o=orderService.create(700,id,1,10000,'QUEUE-'+key);
  ids[key]=o.id;
  db.prepare('UPDATE orders SET status=?,supplier_status=?,delivery_sent=?,created_at=? WHERE id=?').run(state,supplier,sentFlag,'2020-01-01 00:00:00',o.id);
 }
 const counts=orderService.workQueue();
 for(const item of counts) {
  assert.equal(item.count,before[item.key]+1);
  const found=orderService.search({task:item.key}).rows.map(x=>x.id);
  assert.ok(found.includes(ids[item.key]));
  for(const other of Object.keys(ids).filter(x=>x!==item.key)) assert.ok(!found.includes(ids[other]));
  const page=await owner.get(item.href);
  assert.equal(page.status,200);
  assert.ok(page.text.includes('QUEUE-FAKE'));
 }
 const home=await owner.get('/');
 assert.equal(home.status,200);
 assert.ok(home.text.includes('Việc cần xử lý'));
 assert.ok(home.text.includes('/warranty?status=open'));
 const worker=staffService.create({username:'queue_staff',password:'Fake-Queue-Password-123',role:'staff'});
 const client=cms.newClient();await client.login('queue_staff','Fake-Queue-Password-123');
 assert.equal(orderService.workQueue(worker.id).find(x=>x.key==='unsent').count,0);
 let page=await client.get('/orders?task=unsent');
 assert.equal(page.status,200);assert.ok(!page.text.includes('QUEUE-FAKE'));
 db.prepare('UPDATE orders SET handled_by=? WHERE id=?').run(worker.id,ids.unsent);
 assert.equal(orderService.workQueue(worker.id).find(x=>x.key==='unsent').count,1);
 page=await client.get('/');assert.equal(page.status,200);assert.ok(page.text.includes('Việc cần xử lý'));
 db.prepare('UPDATE orders SET delivery_sent=1 WHERE id=?').run(ids.unsent);
 assert.equal(orderService.workQueue().find(x=>x.key==='unsent').count,before.unsent);
});
