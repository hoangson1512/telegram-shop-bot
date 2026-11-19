// Sửa nhiều sản phẩm một lúc (chuyển danh mục, bật/tắt bán) + bán nhiều món của nguồn cùng lúc vào một danh mục
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-bulk-'));
process.env.DB_PATH = path.join(tmp, 'bulk.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

let cms, owner, staff, catGpt, catGem, sid;
const prod = (id) => db.prepare('SELECT * FROM products WHERE id = ?').get(id);

test.before(async () => {
  catGpt = db.prepare("INSERT INTO categories (name, emoji, sort_order) VALUES ('ChatGPT', '🤖', 1)").run().lastInsertRowid;
  catGem = db.prepare("INSERT INTO categories (name, emoji, sort_order) VALUES ('Gemini', '✨', 2)").run().lastInsertRowid;
  for (const n of ['GPT Plus', 'GPT Team', 'Gemini Pro']) db.prepare('INSERT INTO products (name, price, is_active) VALUES (?, 50000, 1)').run(n);
  sid = db.prepare(`INSERT INTO suppliers (name, base_url, api_key, config, markup_type, markup_value, active)
    VALUES ('Nguon', 'https://nguon.test', 'k', ?, 'fixed', 10000, 1)`).run(JSON.stringify({ list: { path: '/p' }, buy: { path: '/b' } })).lastInsertRowid;
  for (const [id, name, price] of [['a1', 'Nguồn GPT 1', 40000], ['a2', 'Nguồn GPT 2', 45000], ['a3', 'Nguồn Gemini', 30000]]) {
    db.prepare('INSERT INTO supplier_items (supplier_id, item_id, name, price, stock) VALUES (?, ?, ?, ?, 5)').run(sid, id, name, price);
  }
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  staffService.create({ username: 'nhanvien', password: 'MatKhau-Rat-Dai-1', role: 'staff' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  staff = cms.newClient(); await staff.login('nhanvien', 'MatKhau-Rat-Dai-1');
});
test.after(async () => { await cms.close(); });

test('trang Sản phẩm: có ô tích từng dòng, ô chọn tất cả, thanh sửa nhiều món; lọc "Chưa có danh mục"', async () => {
  const r = await owner.get('/products');
  assert.ok(/name="ids" value="1" form="bulk"/.test(r.text));
  assert.ok(/data-check-all="ids"/.test(r.text) && /Chuyển vào danh mục/.test(r.text));
  assert.ok(/Chưa có danh mục \(3\)/.test(r.text));
  const none = await owner.get('/products?cat=none');
  assert.ok(/GPT Plus/.test(none.text) && /Gemini Pro/.test(none.text));
});

test('tích 2 món → chuyển vào danh mục ChatGPT cùng lúc; không tích gì thì báo', async () => {
  await owner.get('/products');
  let r = await owner.post('/products/bulk', { ids: ['1', '2'], action: 'category', category_id: String(catGpt) });
  assert.strictEqual(r.status, 302);
  assert.ok(/msg=bulk&n=2/.test(r.location));
  assert.strictEqual(prod(1).category_id, catGpt);
  assert.strictEqual(prod(2).category_id, catGpt);
  assert.strictEqual(prod(3).category_id, null);
  r = await owner.post('/products/bulk', { action: 'category', category_id: String(catGpt) });
  assert.ok(/err=/.test(r.location));
  r = await owner.post('/products/bulk', { ids: '3', action: 'category', category_id: '' });
  assert.ok(/err=/.test(r.location) && prod(3).category_id === null, 'chưa chọn danh mục thì không đổi');
  // lọc theo danh mục: đang ở ChatGPT thì sửa xong quay lại đúng trang lọc
  r = await owner.post('/products/bulk', { ids: '1', action: 'category', category_id: 'none', back: `?cat=${catGpt}` });
  assert.ok(r.location.startsWith(`/products?cat=${catGpt}&msg=bulk`));
  assert.strictEqual(prod(1).category_id, null);
});

test('bật / tắt bán nhiều món cùng lúc', async () => {
  await owner.get('/products');
  await owner.post('/products/bulk', { ids: ['1', '2', '3'], action: 'off' });
  assert.deepStrictEqual([1, 2, 3].map((i) => prod(i).is_active), [0, 0, 0]);
  await owner.post('/products/bulk', { ids: ['2', '3'], action: 'on' });
  assert.deepStrictEqual([1, 2, 3].map((i) => prod(i).is_active), [0, 1, 1]);
});

test('nhân viên không sửa hàng loạt được', async () => {
  const page = await staff.get('/products');
  assert.ok(!/form="bulk"/.test(page.text));
  const r = await staff.post('/products/bulk', { ids: ['3'], action: 'off' });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(prod(3).is_active, 1);
});

test('nguồn sỉ: tích nhiều món → bán cùng lúc vào 1 danh mục; món đã bán tích lại chỉ đổi danh mục, giữ % riêng', async () => {
  const page = await owner.get(`/suppliers/${sid}`);
  assert.ok(/name="item_ids" value="a1" form="linkmany"/.test(page.text) && /data-check-all="item_ids"/.test(page.text));
  let r = await owner.post(`/suppliers/${sid}/link-many`, { item_ids: ['a1', 'a2'], category_id: String(catGpt) });
  assert.ok(/msg=linked_many&n=2/.test(r.location), r.location);
  const linked = db.prepare('SELECT * FROM products WHERE supplier_id = ? ORDER BY supplier_item_id').all(sid);
  assert.deepStrictEqual(linked.map((p) => [p.supplier_item_id, p.category_id, p.price]), [['a1', catGpt, 50000], ['a2', catGpt, 55000]]);
  // đặt % riêng cho a1, rồi tích lại a1 + a3 vào Gemini
  db.prepare("UPDATE products SET markup_type = 'percent', markup_value = 50 WHERE supplier_item_id = 'a1'").run();
  r = await owner.post(`/suppliers/${sid}/link-many`, { item_ids: ['a1', 'a3'], category_id: String(catGem) });
  assert.ok(/n=2/.test(r.location));
  const a1 = db.prepare("SELECT * FROM products WHERE supplier_item_id = 'a1'").get();
  assert.strictEqual(a1.category_id, catGem);
  assert.deepStrictEqual([a1.markup_type, a1.markup_value], ['percent', 50], 'giữ % riêng');
  assert.strictEqual(db.prepare("SELECT category_id FROM products WHERE supplier_item_id = 'a3'").get().category_id, catGem);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM products WHERE supplier_id = ?').get(sid).c, 3, 'không tạo trùng');
  r = await owner.post(`/suppliers/${sid}/link-many`, { category_id: String(catGem) });
  assert.ok(/err=/.test(r.location));
  r = await owner.post(`/suppliers/${sid}/link-many`, { item_ids: 'a2', category_id: '9999' });
  assert.ok(/err=/.test(r.location) && /Danh/.test(decodeURIComponent(r.location)));
});
