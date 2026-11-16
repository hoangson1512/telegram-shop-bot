// Dashboard kiểu Altivox: biểu đồ doanh thu theo ngày, đơn gần đây, khách giá trị cao; giao diện sáng/tối
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-chart-'));
process.env.DB_PATH = path.join(tmp, 'chart.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const stats = require('../src/services/statsService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
let cms, owner, staff, seq = 0;
const delivered = (uid, price, daysAgo) => db.prepare(
  `INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status, delivered_at) VALUES (?, 1, 1, ?, ?, 'delivered', datetime('now', ?))`
).run(uid, price, 'PAYC' + String(++seq).padStart(5, '0'), `-${daysAgo} days`);

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (1, 'Khach Lon'), (2, 'Khach Nho')").run();
  delivered(1, 100000, 0); delivered(1, 50000, 0); delivered(2, 8000, 2); delivered(1, 70000, 20);
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('dailyRevenue: đủ số ngày, cộng đúng theo ngày (chỉ đơn đã giao)', () => {
  const d7 = stats.dailyRevenue(7);
  assert.strictEqual(d7.length, 7);
  assert.strictEqual(d7[6].revenue, 150000, 'hôm nay');
  assert.strictEqual(d7[6].orders, 2);
  assert.strictEqual(d7[4].revenue, 8000, '2 ngày trước');
  assert.strictEqual(d7.reduce((s, d) => s + d.revenue, 0), 158000, 'đơn 20 ngày trước nằm ngoài 7 ngày');
  assert.strictEqual(stats.dailyRevenue(30).reduce((s, d) => s + d.revenue, 0), 228000);
});

test('topCustomers: khách chi nhiều nhất đứng đầu', () => {
  const top = stats.topCustomers(5);
  assert.strictEqual(top[0].telegram_id, 1);
  assert.strictEqual(top[0].spent, 220000);
});

test('Dashboard chủ shop: biểu đồ (7/14/30 ngày), đơn gần đây, khách giá trị cao', async () => {
  const r = await owner.get('/?days=14');
  for (const s of ['class="chart"', 'Doanh thu theo ngày', '?days=7', '?days=30', 'Đơn gần đây', 'Khách giá trị cao', 'Khach Lon']) {
    assert.ok(r.text.includes(s), s);
  }
  assert.ok(/class="on"[^>]*>14 ngày/.test(r.text), 'đang chọn 14 ngày');
  assert.strictEqual((await owner.get('/?days=999')).status, 200, 'giá trị lạ → dùng mặc định');
});

test('Dashboard nhân viên: không có biểu đồ doanh thu, đơn gần đây có tiền, hay khách giá trị cao', async () => {
  const r = await staff.get('/');
  assert.ok(!r.text.includes('class="chart"'));
  assert.ok(!r.text.includes('Khách giá trị cao') && !r.text.includes('Khach Lon'));
});

test('giao diện sáng mặc định; chọn tối thì nhớ bằng cookie; có thanh đường dẫn và nút đổi', async () => {
  let r = await owner.get('/products');
  assert.ok(r.text.includes('data-theme="light"'));
  assert.ok(r.text.includes('data-theme-toggle') && r.text.includes('Trang chủ'));
  owner.jar.cms_theme = 'dark';
  r = await owner.get('/products');
  assert.ok(r.text.includes('data-theme="dark"'));
  owner.jar.cms_theme = '"><script>';
  r = await owner.get('/products');
  assert.ok(r.text.includes('data-theme="light"'), 'giá trị lạ không chèn được vào trang');
});
