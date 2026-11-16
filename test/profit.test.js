// Giá vốn & lợi nhuận: chủ shop nhập giá vốn mỗi sản phẩm; giá vốn được "chụp" lúc bán để đổi giá sau không làm sai số cũ
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-pf-'));
process.env.DB_PATH = path.join(tmp, 'pf.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const profit = require('../src/services/profitService');
const report = require('../src/services/reportService');
const warranty = require('../src/services/warrantyService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const bot = { telegram: { sendMessage: async () => {} } };
let seq = 0, cms, owner, staffClient;
const dayAgo = (n) => new Date(Date.now() - n * 86400000);
const sell = async (pid, qty, price) => {
  for (let i = 0; i < qty; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, 'a' + (++seq));
  const o = orderService.create(700, pid, qty, price, 'PAYP' + String(++seq).padStart(5, '0'));
  assert.ok((await deliverOrder(bot, o.id)).success);
  return o.id;
};

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
  db.prepare("INSERT INTO products (id, name, price, is_active, warranty_days) VALUES (70, 'Netflix 4K', 30000, 1, 7), (71, 'Capcut Pro', 12000, 1, 0)").run();
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staffClient = cms.newClient(); await staffClient.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('CMS: chủ shop nhập giá vốn; nhân viên không thấy ô giá vốn', async () => {
  await owner.get('/products/70/edit');
  let r = await owner.post('/products/70', { name: 'Netflix 4K', price: '30000', cost_price: 'abc', type: 'Account', is_active: '1', warranty_days: '7', warranty_max: '1' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/products/70', { name: 'Netflix 4K', price: '30000', cost_price: '18.000', type: 'Account', is_active: '1', warranty_days: '7', warranty_max: '1' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(db.prepare('SELECT cost_price FROM products WHERE id = 70').get().cost_price, 18000);
  const form = await owner.get('/products/70/edit');
  assert.ok(form.text.includes('name="cost_price"') && form.text.includes('18000'));
  const sf = await staffClient.get('/products/70/edit');
  assert.ok(!sf.text.includes('cost_price') && !sf.text.includes('18000'));
  const list = await staffClient.get('/products');
  assert.ok(!/Giá vốn/.test(list.text));
});

test('lãi = doanh thu − giá vốn lúc bán; đổi giá vốn sau không làm đổi đơn cũ; đơn chưa có giá vốn được đếm riêng', async () => {
  await sell(70, 2, 60000); // vốn 2 × 18.000
  db.prepare('UPDATE products SET cost_price = 20000 WHERE id = 70').run();
  await sell(70, 1, 30000); // vốn 20.000
  await sell(71, 1, 12000); // chưa có giá vốn
  const s = profit.summary(dayAgo(1), new Date(Date.now() + 1000));
  assert.strictEqual(s.revenue, 102000);
  assert.strictEqual(s.cost, 56000);
  assert.strictEqual(s.missingCost, 1);
  assert.strictEqual(s.profit, 102000 - 12000 - 56000, 'đơn chưa có giá vốn không tính vào lãi');
  const nf = s.products.find((p) => p.id === 70);
  assert.deepStrictEqual([nf.qty, nf.revenue, nf.cost, nf.profit], [3, 90000, 56000, 34000]);
});

test('đổi bảo hành lấy hàng trong kho: tính vào chi phí bảo hành', async () => {
  const o = db.prepare('SELECT id FROM orders WHERE product_id = 70 ORDER BY id LIMIT 1').get().id;
  db.prepare("INSERT INTO stock (product_id, data) VALUES (70, 'thay-1')").run();
  const claim = await warranty.createClaim(bot, { orderId: o, userId: 700, reason: 'login' });
  await warranty.replace(bot, claim.id, 1, { id: null, username: 'chushop' });
  const s = profit.summary(dayAgo(1), new Date(Date.now() + 1000));
  assert.strictEqual(s.warrantyCost, 20000);
  assert.strictEqual(s.profit, 102000 - 12000 - 56000 - 20000);
});

test('trang Lợi nhuận: chỉ chủ shop; có các kỳ hôm nay / 7 / 30 ngày / tháng này / tùy chọn', async () => {
  const p = await owner.get('/profit?period=7d');
  assert.strictEqual(p.status, 200);
  assert.ok(/Lợi nhuận/.test(p.text) && /Netflix 4K/.test(p.text) && /14\.000đ/.test(p.text), 'lãi 7 ngày');
  assert.ok(/chưa nhập giá vốn/i.test(p.text), 'nhắc đơn thiếu giá vốn');
  for (const q of ['today', '30d', 'month', 'custom&from=2026-01-01&to=2026-12-31']) {
    assert.strictEqual((await owner.get('/profit?period=' + q)).status, 200, q);
  }
  assert.strictEqual((await owner.get('/profit?period=custom&from=2026-13-01&to=x')).status, 400);
  assert.strictEqual((await staffClient.get('/profit')).status, 403);
  const menu = await staffClient.get('/');
  assert.ok(!menu.text.includes('href="/profit"'));
  const dash = await owner.get('/');
  assert.ok(/Lợi nhuận hôm nay/.test(dash.text));
});

test('báo cáo Telegram có lợi nhuận', () => {
  const text = report.build(dayAgo(1), new Date(Date.now() + 1000));
  assert.ok(/Lợi nhuận: <b>14\.000đ<\/b>/.test(text), text);
  assert.ok(/chưa nhập giá vốn/.test(text));
});
