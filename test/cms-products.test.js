const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-prod-'));
process.env.DB_PATH = path.join(tmp, 'prod.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BOT_ENV_FILE = path.join(tmp, 'fake.env');
process.env.BACKUP_DIR = tmp;
process.env.CMS_PORT = '43100';
process.env.BOT_LOCK_PORT = '43101';
fs.writeFileSync(process.env.BOT_ENV_FILE, 'GMAIL_USER=\nGMAIL_APP_PASSWORD=\n');

const db = require('../src/database');
const productService = require('../src/services/productService');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
let cms, owner, staff;

test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

const form = (over = {}) => ({ name: 'Gemini Pro', price: '60000', description: 'Link kích hoạt', type: 'Link', category_id: '1', guide: '', is_active: '1', ...over });

test('lọc danh mục chỉ hiện đúng sản phẩm, gồm mục trống và chưa phân loại', async () => {
  const createCategory = name => Number(db.prepare('INSERT INTO categories (name) VALUES (?)').run(name).lastInsertRowid);
  const a = createCategory('Danh mục lọc A');
  const b = createCategory('Danh mục lọc B');
  const empty = createCategory('Danh mục lọc trống');
  const add = (name, cat) => db.prepare('INSERT INTO products (name, price, category_id) VALUES (?, 1000, ?)').run(name, cat);
  add('SANPHAM_LOC_A', a);
  add('SANPHAM_LOC_B', b);
  add('SANPHAM_LOC_NONE', null);
  const before = db.prepare('SELECT id, category_id FROM products ORDER BY id').all();
  for (const client of [owner, staff]) {
    for (const [cat, expected] of [[a, 'SANPHAM_LOC_A'], [b, 'SANPHAM_LOC_B'], ['none', 'SANPHAM_LOC_NONE'], [empty, null]]) {
      const page = await client.get('/products?cat=' + cat);
      assert.strictEqual(page.status, 200);
      assert.ok(page.text.includes('method="get" action="/products"'));
      assert.ok(page.text.includes('id="product-category-filter" name="cat"'));
      assert.ok(page.text.includes(`value="${cat}" selected`));
      for (const name of ['SANPHAM_LOC_A', 'SANPHAM_LOC_B', 'SANPHAM_LOC_NONE']) {
        assert.strictEqual(page.text.includes(name), name === expected, `cat=${cat}: ${name}`);
      }
    }
    const all = await client.get('/products?cat=');
    for (const name of ['SANPHAM_LOC_A', 'SANPHAM_LOC_B', 'SANPHAM_LOC_NONE']) assert.ok(all.text.includes(name));
  }
  assert.deepStrictEqual(db.prepare('SELECT id, category_id FROM products ORDER BY id').all(), before, 'lọc không chuyển danh mục hay sửa sản phẩm');
});

test('chọn ô lọc tự gửi form GET, ô chuyển danh mục không tự gửi', () => {
  const listeners = [];
  require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, '../src/cms/public/app.js'), 'utf8'), {
    document: { addEventListener: (type, fn) => { if (type === 'change') listeners.push(fn); } },
    window: { addEventListener() {} },
  });
  let filterSubmits = 0, bulkSubmits = 0;
  const fire = (filter, submit) => listeners.forEach(fn => fn({ target: {
    matches: selector => filter && selector === '[data-product-category-filter]',
    form: { requestSubmit: submit },
  } }));
  fire(true, () => filterSubmits++);
  fire(false, () => bulkSubmits++);
  assert.strictEqual(filterSubmits, 1);
  assert.strictEqual(bulkSubmits, 0);
});

test('danh sách sản phẩm: kho hiển thị "còn / tổng"', async () => {
  for (let i = 0; i < 5; i++) db.prepare('INSERT INTO stock (product_id, data, is_sold) VALUES (2, ?, ?)').run('x' + i, i < 2 ? 1 : 0);
  const r = await owner.get('/products');
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('3 / 5'), 'sản phẩm 2: còn 3 trên tổng 5');
  assert.ok(r.text.includes('Thêm sản phẩm'));
});

test('chủ shop sửa giá → bot thấy giá mới ngay (cùng database)', async () => {
  await owner.get('/products/1/edit');
  const r = await owner.post('/products/1', form({ name: 'ChatGPT Plus', price: '10.000' }));
  assert.strictEqual(r.status, 302);
  const p = productService.getById(1);
  assert.strictEqual(p.price, 10000, '"10.000" được hiểu là 10000đ');
  assert.strictEqual(p.name, 'ChatGPT Plus');
  assert.strictEqual(p.type, 'Link');
});

test('giá âm hoặc chữ → báo lỗi, không lưu', async () => {
  await owner.get('/products/1/edit');
  for (const bad of ['-5000', 'abc', '']) {
    const r = await owner.post('/products/1', form({ price: bad }));
    assert.strictEqual(r.status, 400, bad);
    assert.ok(r.text.includes('Giá phải là số'), bad);
  }
  assert.strictEqual(productService.getById(1).price, 10000);
  const r2 = await owner.post('/products/1', form({ name: '   ' }));
  assert.strictEqual(r2.status, 400);
  assert.ok(r2.text.includes('Tên sản phẩm'));
});

test('tên sản phẩm chứa mã độc được hiển thị dạng chữ (không chạy)', async () => {
  await owner.get('/products/new');
  const r = await owner.post('/products', form({ name: '<script>alert(1)</script>', description: '<img src=x onerror=alert(2)>' }));
  assert.strictEqual(r.status, 302);
  const list = await owner.get('/products');
  assert.ok(!list.text.includes('<script>alert(1)</script>'));
  assert.ok(!list.text.includes('<img src=x'));
  assert.ok(list.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('thêm sản phẩm trên CMS → bot bán được (có trong danh sách bot)', async () => {
  await owner.get('/products/new');
  await owner.post('/products', form({ name: 'Capcut Pro 7 ngày', price: '15000' }));
  assert.ok(productService.getAll().some((p) => p.name === 'Capcut Pro 7 ngày' && p.price === 15000));
});

test('nhân viên: không sửa giá/thêm/xóa/bật tắt (403), nhưng sửa được hướng dẫn', async () => {
  await staff.get('/products');
  assert.strictEqual((await staff.post('/products/1', form({ price: '1' }))).status, 403);
  assert.strictEqual((await staff.post('/products', form())).status, 403);
  assert.strictEqual((await staff.post('/products/1/toggle', {})).status, 403);
  assert.strictEqual((await staff.post('/products/1/delete', {})).status, 403);
  assert.strictEqual(productService.getById(1).price, 10000);

  const g = await staff.post('/products/1/guide', { guide: 'Bước 1: mở link\nBước 2: đăng nhập' });
  assert.strictEqual(g.status, 302);
  assert.strictEqual(productService.getById(1).guide, 'Bước 1: mở link\nBước 2: đăng nhập');
  const page = await staff.get('/products');
  assert.ok(!page.text.includes('/products/1/delete'), 'nhân viên không thấy nút xóa');
});

test('bật/tắt sản phẩm', async () => {
  await owner.get('/products');
  await owner.post('/products/1/toggle', {});
  assert.strictEqual(productService.getById(1).is_active, 0);
  await owner.post('/products/1/toggle', {});
  assert.strictEqual(productService.getById(1).is_active, 1);
});

test('xóa: sản phẩm đã có đơn chỉ bị tắt; sản phẩm trống thì xóa hẳn', async () => {
  db.prepare("INSERT OR IGNORE INTO users (telegram_id, full_name) VALUES (500, 'k')").run();
  orderService.create(500, 3, 1, 8000, 'PAYPRD001');
  await owner.get('/products');
  const r = await owner.post('/products/3/delete', {});
  assert.strictEqual(r.status, 302);
  assert.ok(productService.getById(3), 'vẫn còn vì có đơn');
  assert.strictEqual(productService.getById(3).is_active, 0);

  await owner.post('/products/4/delete', {});
  assert.strictEqual(productService.getById(4), undefined);
});

test('danh mục: chủ shop thêm/sửa; không xóa danh mục còn sản phẩm; nhân viên chỉ xem', async () => {
  await owner.get('/categories');
  assert.strictEqual((await owner.post('/categories', { name: 'VPN & Proxy', emoji: '🔒' })).status, 302);
  const cat = db.prepare("SELECT * FROM categories WHERE name = 'VPN & Proxy'").get();
  assert.ok(cat);
  await owner.post(`/categories/${cat.id}`, { name: 'VPN', emoji: '🛡️' });
  assert.strictEqual(db.prepare('SELECT name FROM categories WHERE id = ?').get(cat.id).name, 'VPN');

  const busy = await owner.post('/categories/1/delete', {});
  assert.strictEqual(busy.status, 400);
  assert.ok(busy.text.includes('còn sản phẩm'));
  await owner.post(`/categories/${cat.id}/delete`, {});
  assert.strictEqual(db.prepare('SELECT 1 FROM categories WHERE id = ?').get(cat.id), undefined);

  const v = await staff.get('/categories');
  assert.strictEqual(v.status, 200);
  assert.strictEqual((await staff.post('/categories', { name: 'x' })).status, 403);
});


test('CMS cấu hình giá USDT tiếng Trung, kiểm tra dữ liệu và để trống quay về quy đổi', async () => {
  await owner.get('/products/new');
  const result = await owner.post('/products', form({ name: 'Giá riêng thử', price_usdt_zh: '1,50' }));
  assert.strictEqual(result.status, 302);
  const p = db.prepare("SELECT * FROM products WHERE name='Giá riêng thử'").get();
  assert.strictEqual(p.price_usdt_zh, 150);
  const page = await owner.get(`/products/${p.id}/edit`);
  assert.ok(page.text.includes('name="price_usdt_zh"'));
  assert.ok(page.text.includes('value="1.50"'));
  for (const value of ['0', '-1', '1.149', 'abc', 'Infinity', '100001']) {
    assert.strictEqual((await owner.post(`/products/${p.id}`, form({ price_usdt_zh: value }))).status, 400);
    assert.strictEqual(productService.getById(p.id).price_usdt_zh, 150);
  }
  await owner.post(`/products/${p.id}`, form());
  assert.strictEqual(productService.getById(p.id).price_usdt_zh, 150, 'form cũ thiếu trường giữ giá đã cấu hình');
  await owner.post(`/products/${p.id}`, form({ price_usdt_zh: '' }));
  assert.strictEqual(productService.getById(p.id).price_usdt_zh, null);
});


test('CMS sửa tên ngắn, bot dùng đúng ngôn ngữ và xóa tên ngắn quay lại tên gốc', async () => {
  await owner.get('/products/new');
  await owner.post('/products',form({name:'Tên gốc dài dùng đối chiếu',display_name:'GPT · 30 ngày',display_name_zh:'GPT · 30天'}));
  const p = db.prepare("SELECT * FROM products WHERE name='Tên gốc dài dùng đối chiếu'").get();
  const i18n = require('../src/i18n');
  assert.strictEqual(i18n.productName(p,'vi'),'GPT · 30 ngày');
  assert.strictEqual(i18n.productName(p,'zh'),'GPT · 30天');
  const page = await owner.get(`/products/${p.id}/edit`);
  assert.ok(page.text.includes('value="GPT · 30 ngày"'));
  assert.ok(page.text.includes('value="GPT · 30天"'));
  await owner.post(`/products/${p.id}`,form({name:p.name}));
  assert.strictEqual(productService.getById(p.id).display_name,'GPT · 30 ngày','form cũ không xóa tên ngắn');
  const bad = await owner.post(`/products/${p.id}`,form({name:p.name,display_name:'x'.repeat(81)}));
  assert.strictEqual(bad.status,400);
  await owner.post(`/products/${p.id}`,form({name:p.name,display_name:'',display_name_zh:''}));
  assert.strictEqual(i18n.productName(productService.getById(p.id),'vi'),p.name);
});
