const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-stock-'));
process.env.DB_PATH = path.join(tmp, 'stock.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const productService = require('../src/services/productService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
let cms, owner, staff;
const unsold = (pid) => db.prepare('SELECT data FROM stock WHERE product_id = ? AND is_sold = 0 ORDER BY id').all(pid).map((r) => r.data);

test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('addStockLines: bỏ dòng trống, trùng trong lần dán và trùng với kho; xử lý CRLF', () => {
  db.prepare("INSERT INTO stock (product_id, data) VALUES (1, 'b')").run();
  const r = productService.addStockLines(1, 'a\r\n\r\nb\r\na\r\nc');
  assert.deepStrictEqual(r, { added: 2, skipped: 2 });
  assert.deepStrictEqual(unsold(1), ['b', 'a', 'c']);
  assert.deepStrictEqual(productService.addStockLines(1, '  d  \n\n'), { added: 1, skipped: 0 }, 'cắt khoảng trắng hai đầu');
});

test('addStockLines: quá 5.000 dòng → lỗi rõ ràng, không thêm dòng nào', () => {
  const before = unsold(2).length;
  const big = Array.from({ length: 10000 }, (_, i) => 'acc' + i).join('\n');
  assert.throws(() => productService.addStockLines(2, big), /5\.000/);
  assert.strictEqual(unsold(2).length, before);
});

test('nhân viên thêm hàng qua CMS được, trang báo số đã thêm/bỏ qua', async () => {
  await staff.get('/products/2/stock');
  const r = await staff.post('/products/2/stock', { lines: 'nv1@mail.com|pw1\nnv2@mail.com|pw2\nnv1@mail.com|pw1' });
  assert.strictEqual(r.status, 302);
  const page = await staff.get(r.location);
  assert.ok(page.text.includes('Đã thêm 2') && page.text.includes('bỏ qua 1'));
  assert.deepStrictEqual(unsold(2), ['nv1@mail.com|pw1', 'nv2@mail.com|pw2']);
});

test('trang kho mặc định KHÔNG chứa nội dung tài khoản (cả chủ shop lẫn nhân viên)', async () => {
  for (const c of [owner, staff]) {
    const r = await c.get('/products/2/stock');
    assert.strictEqual(r.status, 200);
    assert.ok(!r.text.includes('nv1@mail.com'));
    assert.ok(r.text.includes('2 / 2'), 'hiển thị còn/tổng');
  }
});

test('chủ shop bấm "Hiện nội dung" → thấy tài khoản, có ghi nhật ký (không ghi nội dung)', async () => {
  await owner.get('/products/2/stock');
  const r = await owner.post('/products/2/stock/reveal', {});
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('nv1@mail.com|pw1'));
  const logs = db.prepare("SELECT * FROM audit_log WHERE action = 'xem-noi-dung-kho'").all();
  assert.strictEqual(logs.length, 1);
  assert.ok(!JSON.stringify(logs).includes('nv1@mail.com'));
});

test('nhân viên KHÔNG xem được nội dung kho (403)', async () => {
  await staff.get('/products/2/stock');
  const r = await staff.post('/products/2/stock/reveal', {});
  assert.strictEqual(r.status, 403);
  assert.ok(!r.text.includes('nv1@mail.com'));
});

test('dán quá 1 MB → báo quá lớn, không thêm', async () => {
  await owner.get('/products/2/stock');
  const before = unsold(2).length;
  const r = await owner.post('/products/2/stock', { lines: 'x'.repeat(1.2 * 1024 * 1024) });
  assert.strictEqual(r.status, 413);
  assert.ok(r.text.includes('quá lớn'));
  assert.strictEqual(unsold(2).length, before);
});

test('dán quá 5.000 dòng qua CMS → báo lỗi trên trang', async () => {
  await owner.get('/products/2/stock');
  const big = Array.from({ length: 6000 }, (_, i) => 'k' + i).join('\n');
  const r = await owner.post('/products/2/stock', { lines: big });
  assert.strictEqual(r.status, 400);
  assert.ok(r.text.includes('5.000'));
});
