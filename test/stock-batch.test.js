// Giá nhập theo LÔ: mỗi lần thêm hàng là 1 lô có giá riêng; bán / đổi bảo hành tính đúng giá vốn của lô
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-batch-'));
process.env.DB_PATH = path.join(tmp, 'batch.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const productService = require('../src/services/productService');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

let cms, owner, staff, pid, seq = 0;
const prod = () => db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
const sell = (qty) => {
  const o = orderService.create(500, pid, qty, 60000 * qty, 'PAYB' + String(++seq).padStart(5, '0'));
  const r = orderService.confirmAndDeliver(o.id);
  assert.ok(r.success, r.error);
  return orderService.getById(o.id);
};
const lines = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i}@mail.com|pw`).join('\n');

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (500, 'Khach')").run();
  pid = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('ChatGPT Plus', 60000, 1)").run().lastInsertRowid;
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  staffService.create({ username: 'nhanvien', password: 'MatKhau-Rat-Dai-1', role: 'staff' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  staff = cms.newClient(); await staff.login('nhanvien', 'MatKhau-Rat-Dai-1');
});
test.after(async () => { await cms.close(); });

test('trang Kho: chủ shop thấy ô "giá nhập của lô"; nhân viên không thấy', async () => {
  assert.ok(/name="cost"/.test((await owner.get(`/products/${pid}/stock`)).text));
  assert.ok(!/name="cost"/.test((await staff.get(`/products/${pid}/stock`)).text));
});

test('ví dụ 2 lô: lô 1 giá 40.000, lô 2 giá 45.000 → bán hết lô 1 trước, lãi tính đúng từng lô', async () => {
  await owner.get(`/products/${pid}/stock`);
  let r = await owner.post(`/products/${pid}/stock`, { lines: lines('lo1-', 10), cost: '40.000' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(prod().cost_price, 40000, 'giá vốn chung = giá lô mới nhất');
  // bán 5 cái của lô 1
  for (let i = 0; i < 5; i++) assert.strictEqual(sell(1).unit_cost, 40000);
  // nhập lô 2 giá 45.000 trong khi lô 1 còn 5 cái
  r = await owner.post(`/products/${pid}/stock`, { lines: lines('lo2-', 10), cost: '45000' });
  assert.strictEqual(prod().cost_price, 45000);
  // 5 cái còn lại của lô 1 vẫn tính 40.000 (cách cũ sẽ tính sai thành 45.000)
  for (let i = 0; i < 5; i++) assert.strictEqual(sell(1).unit_cost, 40000);
  assert.strictEqual(sell(1).unit_cost, 45000, 'sang lô 2');
  // 1 đơn 2 cái lấy ở 2 lô khác nhau → giá vốn trung bình
  db.prepare("UPDATE stock SET is_sold = 1 WHERE product_id = ? AND is_sold = 0 AND data LIKE 'lo2-%' AND id NOT IN (SELECT MAX(id) FROM stock WHERE data LIKE 'lo2-%')").run(pid);
  await owner.post(`/products/${pid}/stock`, { lines: lines('lo3-', 3), cost: '50000' });
  assert.strictEqual(sell(2).unit_cost, 47500);
});

test('lợi nhuận: trang Lợi nhuận cộng đúng giá vốn từng đơn', () => {
  const total = db.prepare("SELECT SUM(unit_cost * quantity) AS c, SUM(total_price) AS rev FROM orders WHERE status = 'delivered'").get();
  // 10 × 40.000 + 1 × 45.000 + 2 × 47.500
  assert.strictEqual(total.c, 400000 + 45000 + 95000);
  assert.strictEqual(total.rev, 60000 * 13);
});

test('để trống giá nhập = dùng giá vốn chung; hàng cũ chưa ghi giá được giữ giá cũ khi nhập lô có giá mới', async () => {
  const p2 = db.prepare("INSERT INTO products (name, price, is_active, cost_price) VALUES ('Gemini', 80000, 1, 30000)").run().lastInsertRowid;
  await owner.get(`/products/${p2}/stock`);
  await owner.post(`/products/${p2}/stock`, { lines: lines('g-old-', 2) }); // không ghi giá
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE product_id = ? AND cost IS NULL').get(p2).c, 2);
  await owner.post(`/products/${p2}/stock`, { lines: lines('g-new-', 2), cost: '35000' });
  // hàng cũ được giữ giá 30.000; giá chung lên 35.000
  assert.deepStrictEqual(db.prepare('SELECT cost FROM stock WHERE product_id = ? ORDER BY id').all(p2).map((r) => r.cost), [30000, 30000, 35000, 35000]);
  const o = orderService.create(500, p2, 3, 240000, 'PAYG00001');
  assert.ok(orderService.confirmAndDeliver(o.id).success);
  assert.strictEqual(orderService.getById(o.id).unit_cost, Math.round((30000 + 30000 + 35000) / 3));
});

test('nhân viên thêm hàng: không đặt được giá nhập (gửi lên cũng bỏ qua)', async () => {
  await staff.get(`/products/${pid}/stock`);
  const before = prod().cost_price;
  const r = await staff.post(`/products/${pid}/stock`, { lines: lines('nv-', 1), cost: '1' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(prod().cost_price, before);
  assert.strictEqual(db.prepare("SELECT cost FROM stock WHERE data LIKE 'nv-%'").get().cost, null);
});

test('giá nhập sai định dạng → báo lỗi, không thêm hàng', async () => {
  await owner.get(`/products/${pid}/stock`);
  const n = db.prepare('SELECT COUNT(*) c FROM stock WHERE product_id = ?').get(pid).c;
  const r = await owner.post(`/products/${pid}/stock`, { lines: lines('bad-', 1), cost: '40k' });
  assert.strictEqual(r.status, 400);
  assert.ok(/Giá nhập phải là số/.test(r.text));
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE product_id = ?').get(pid).c, n);
});

test('trang Kho: bảng các lô (ngày, giá nhập, nhập, còn)', async () => {
  const page = (await owner.get(`/products/${pid}/stock`)).text;
  assert.ok(/Các lô đã nhập/.test(page) && /40\.000đ/.test(page) && /45\.000đ/.test(page) && /50\.000đ/.test(page));
  assert.ok(!/Các lô đã nhập/.test((await staff.get(`/products/${pid}/stock`)).text), 'nhân viên không xem giá nhập');
});

test('đổi bảo hành: chi phí tính theo giá lô của tài khoản đem đổi', async () => {
  const warranty = require('../src/services/warrantyService');
  db.prepare('UPDATE products SET warranty_days = 30, warranty_max = 3 WHERE id = ?').run(pid);
  const o = db.prepare("SELECT * FROM orders WHERE product_id = ? AND status = 'delivered' ORDER BY id DESC").get(pid);
  const claimId = db.prepare(`INSERT INTO warranty_claims (order_id, user_id, product_id, reason, status) VALUES (?, 500, ?, 'die', 'open')`)
    .run(o.id, pid).lastInsertRowid;
  const next = db.prepare('SELECT cost FROM stock WHERE product_id = ? AND is_sold = 0 ORDER BY id LIMIT 1').get(pid);
  await warranty.replace({ telegram: { sendMessage: async () => {} } }, claimId, 1, null);
  const expected = next.cost !== null ? next.cost : prod().cost_price;
  assert.strictEqual(db.prepare('SELECT unit_cost FROM warranty_claims WHERE id = ?').get(claimId).unit_cost, expected);
});
