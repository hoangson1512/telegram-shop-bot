// Trang quản lý "Nguồn hàng sỉ": thêm nguồn (xác nhận), kiểm tra kết nối, catalog, bán món, % riêng, thử lại đơn lỗi
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-supcms-'));
process.env.DB_PATH = path.join(tmp, 'sc.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const sup = require('../src/services/supplierService');
const staffService = require('../src/services/staffService');
const orderService = require('../src/services/orderService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const SECRET = 'BUYER-KEY-RAT-BI-MAT-9876';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); } } };
const fake = { fail: null, items: [{ id: 'G1', name: 'Gemini Pro', price: 50000, stock: 4 }, { id: 'N2', name: 'Netflix', price: 30000, stock: 2 }] };
sup.setFetch(async (url, opt) => {
  const u = new URL(url);
  const json = (o, st = 200) => ({ ok: st < 400, status: st, text: async () => JSON.stringify(o) });
  const key = u.searchParams.get('api_key') || (opt.body && JSON.parse(opt.body).api_key);
  if (key !== SECRET) return json({ success: false, message: 'Sai buyer key' }, 401);
  if (u.pathname === '/api/products') return json({ success: true, data: fake.items });
  if (u.pathname === '/api/balance') return json({ balance: 500000 });
  if (u.pathname === '/api/buy') return fake.fail ? json({ success: false, message: fake.fail }) : json({ success: true, order_id: 'R1', data: ['acc|1'] });
  return json({}, 404);
});

let cms, owner, staff;
test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('chỉ chủ shop thấy và vào được trang Nguồn hàng sỉ', async () => {
  assert.ok((await owner.get('/')).text.includes('href="/suppliers"'));
  assert.ok(!(await staff.get('/')).text.includes('href="/suppliers"'));
  assert.strictEqual((await staff.get('/suppliers')).status, 403);
});

test('thêm nguồn: cần xác nhận; key sai báo lỗi kết nối; key đúng → kết nối tốt, có catalog + số dư; key không hiện lại', async () => {
  await owner.get('/suppliers');
  const form = { name: 'Nguồn A', base_url: 'https://nguon.test', api_key: SECRET, markup: '20' };
  let r = await owner.post('/suppliers', { ...form, password: 'sai-mat-khau-1' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/suppliers', { ...form, base_url: 'http://nguon.test', password: PASS });
  assert.strictEqual(r.status, 400);
  assert.ok(/https/.test(r.text));
  r = await owner.post('/suppliers', { ...form, api_key: 'sai', name: 'Nguồn sai', password: PASS });
  assert.strictEqual(r.status, 302);
  assert.ok(/sync=fail/.test(r.location));
  const bad = await owner.get(r.location);
  assert.ok(/Sai buyer key/.test(bad.text));
  r = await owner.post('/suppliers', { ...form, password: PASS });
  assert.ok(/sync=ok&n=2/.test(r.location), r.location);
  const page = await owner.get(r.location);
  assert.ok(/Kết nối tốt/.test(page.text) && /Gemini Pro/.test(page.text) && /500\.000đ/.test(page.text));
  assert.ok(/60\.000đ/.test(page.text), 'giá bán dự kiến 50.000 + 20%');
  assert.ok(!page.text.includes(SECRET) && page.text.includes('••••9876'));
});

test('bán món của nguồn, đặt % riêng; sản phẩm hiện trên danh sách với kho nguồn', async () => {
  const s = db.prepare("SELECT id FROM suppliers WHERE name = 'Nguồn A'").get();
  let r = await owner.post(`/suppliers/${s.id}/link`, { item_id: 'G1' });
  assert.ok(/msg=linked/.test(r.location));
  const p = db.prepare("SELECT * FROM products WHERE supplier_item_id = 'G1'").get();
  assert.deepStrictEqual([p.name, p.price, p.supplier_stock], ['Gemini Pro', 60000, 4]);
  r = await owner.post(`/suppliers/${s.id}/markup`, { product_id: String(p.id), markup: '' });
  assert.strictEqual(db.prepare('SELECT price FROM products WHERE id = ?').get(p.id).price, 60000, 'để trống = theo % chung');
  r = await owner.post(`/suppliers/${s.id}/markup`, { product_id: String(p.id), markup: '50' });
  assert.strictEqual(db.prepare('SELECT price FROM products WHERE id = ?').get(p.id).price, 75000);
  const list = await owner.get('/products');
  assert.ok(list.text.includes('🔗 4'));
  const form = await owner.get(`/products/${p.id}/edit`);
  assert.ok(/nguồn hàng sỉ/.test(form.text));
});

test('đơn lỗi nguồn: trang đơn hiện lý do + nút "Thử lấy lại từ nguồn" (chủ shop); thử lại thành công là giao', async () => {
  const p = db.prepare("SELECT * FROM products WHERE supplier_item_id = 'G1'").get();
  const o = orderService.create(700, p.id, 1, 75000, 'PAYCMS001');
  fake.fail = 'Số dư không đủ';
  await deliverOrder(bot, o.id, { manual: true });
  let page = await owner.get(`/orders/${o.id}`);
  assert.ok(/Số dư không đủ/.test(page.text) && page.text.includes(`/orders/${o.id}/supplier-retry`));
  assert.ok(!(await staff.get(`/orders/${o.id}`)).text.includes('supplier-retry'));
  assert.strictEqual((await staff.post(`/orders/${o.id}/supplier-retry`, {})).status, 403);
  fake.fail = null;
  const r = await owner.post(`/orders/${o.id}/supplier-retry`, {});
  assert.ok(/msg=supplier_ok/.test(r.location));
  page = await owner.get(`/orders/${o.id}`);
  assert.ok(/Mã đối soát nguồn/.test(page.text) && page.text.includes('R1'));
});

test('xóa nguồn: cần xác nhận; sản phẩm của nguồn bị tắt bán', async () => {
  const s = db.prepare("SELECT id FROM suppliers WHERE name = 'Nguồn A'").get();
  await owner.get(`/suppliers/${s.id}`);
  assert.strictEqual((await owner.post(`/suppliers/${s.id}/delete`, { password: 'sai-mat-khau-1' })).status, 400);
  const r = await owner.post(`/suppliers/${s.id}/delete`, { password: PASS });
  assert.strictEqual(r.status, 302);
  const p = db.prepare("SELECT * FROM products WHERE name = 'Gemini Pro'").get();
  assert.strictEqual(p.is_active, 0);
  assert.strictEqual(p.supplier_id, null);
});

test('bán món của nguồn kèm danh mục: món nằm đúng danh mục trên bot', async () => {
  db.prepare("INSERT INTO categories (id, name, emoji, sort_order) VALUES (50, 'Netflix', '🎬', 1)").run();
  const sId = db.prepare("SELECT id FROM suppliers WHERE name = 'Nguồn sai'").get().id;
  db.prepare("UPDATE suppliers SET api_key = ? WHERE id = ?").run(SECRET, sId);
  await owner.post(`/suppliers/${sId}/sync`, {});
  const page = await owner.get(`/suppliers/${sId}`);
  assert.ok(page.text.includes('name="category_id"') && page.text.includes('🎬 Netflix'));
  const r = await owner.post(`/suppliers/${sId}/link`, { item_id: 'N2', category_id: '50' });
  assert.ok(/msg=linked/.test(r.location), r.location);
  assert.strictEqual(db.prepare("SELECT category_id FROM products WHERE supplier_item_id = 'N2'").get().category_id, 50);
  const bad = await owner.post(`/suppliers/${sId}/link`, { item_id: 'N2', category_id: '9999' });
  assert.ok(/err=/.test(bad.location));
});


test('sửa tên ngắn và đồng bộ nguồn giữ đúng mã nguồn, mã sản phẩm và nút mua', async () => {
  const products = require('../src/services/productService');
  const i18n = require('../src/i18n');
  const p = db.prepare("SELECT * FROM products WHERE supplier_item_id='N2'").get();
  await owner.get(`/products/${p.id}/edit`);
  assert.strictEqual((await owner.post(`/products/${p.id}`,{name:p.name,price:String(p.price),type:p.type||'Account',is_active:'1',display_name:'Gemini gọn',display_name_zh:'Gemini 简称'})).status,302);
  await owner.post(`/suppliers/${p.supplier_id}/sync`,{});
  const fresh = products.getById(p.id);
  assert.strictEqual(fresh.supplier_id,p.supplier_id);
  assert.strictEqual(fresh.supplier_item_id,p.supplier_item_id);
  assert.strictEqual(fresh.name,p.name);
  assert.strictEqual(i18n.productName(fresh,'vi'),'Gemini gọn');
  assert.strictEqual(i18n.productName(fresh,'zh'),'Gemini 简称');
  const keyboard = JSON.stringify(require('../src/utils/keyboard').productListKeyboard([fresh]));
  assert.ok(keyboard.includes('Gemini gọn'));
  assert.ok(keyboard.includes(`product_${p.id}`));
});

test('CMS thêm Laha bằng API key, chỉ gọi đọc, quy đổi Point và không lộ key', async () => {
  const key='FAKE-LAHA-CMS-SECRET-1234';
  const list=await owner.get('/suppliers');
  assert.ok(list.text.includes('value="laha"') && list.text.includes('Laha Store'));
  sup.setFetch(async(url,opt)=>{
    assert.strictEqual(opt.method,'GET','thêm nguồn không mua hàng');
    assert.strictEqual(opt.headers['X-API-Key'],key);
    assert.ok(!url.includes(key));
    const u=new URL(url);
    const body=u.pathname.endsWith('/balance') ? {ok:true,wallet:{point:1.5}} : {ok:true,products:[{id:123,name:'Laha giả',price:0.5,stock:3}]};
    return {ok:true,status:200,text:async()=>JSON.stringify(body)};
  });
  const form={preset:'laha',name:'Laha CMS giả',api_key:key,base_url:'',markup:'',password:PASS};
  assert.strictEqual((await staff.post('/suppliers',form)).status,403);
  const created=await owner.post('/suppliers',form);
  assert.strictEqual(created.status,302);
  assert.ok(created.location.includes('sync=ok'));
  const page=await owner.get(created.location);
  assert.ok(page.text.includes('Laha giả') && page.text.includes('39.000đ') && page.text.includes('13.000đ'));
  assert.ok(!page.text.includes(key));
  assert.strictEqual(db.prepare("select count(*) n from orders where payment_code like 'LAHA%'").get().n,0);
});
