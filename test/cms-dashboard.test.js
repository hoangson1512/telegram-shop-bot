const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-dash-'));
process.env.DB_PATH = path.join(tmp, 'dash.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const settings = require('../src/services/settingsService');
const stats = require('../src/services/statsService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
let cms, owner, staff;
let seq = 0;
const order = (price, status, deliveredAgo) => {
  const o = orderService.create(500, 1, 1, price, 'PAYD' + String(++seq).padStart(5, '0'));
  if (status === 'delivered') {
    db.prepare(`UPDATE orders SET status = 'delivered', delivered_at = datetime('now', ?) WHERE id = ?`).run(deliveredAgo || '-1 minutes', o.id);
  } else if (status !== 'pending') {
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, o.id);
  }
  return o;
};

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (500, 'Khach')").run();
  order(60000, 'delivered');
  order(8000, 'delivered');
  order(12000, 'delivered', '-3 days'); // hôm trước: không tính
  order(99000, 'cancelled');
  order(77000, 'expired');
  order(55000, 'pending');
  // kho: sản phẩm 1 còn 2 (sắp hết), sản phẩm 2 còn 10
  for (let i = 0; i < 2; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run('a' + i);
  for (let i = 0; i < 10; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (2, ?)').run('b' + i);

  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('statsService.today: chỉ tính đơn đã giao hôm nay vào số đơn và doanh thu', () => {
  const t = stats.today();
  assert.strictEqual(t.orders, 2);
  assert.strictEqual(t.revenue, 68000);
  assert.strictEqual(t.pending, 1);
});

test('statsService.today: sắp hết hàng = sản phẩm đang bán còn ≤ 3 (kể cả hết)', () => {
  const low = stats.today().lowStock;
  const p1 = low.find((p) => p.id === 1);
  assert.ok(p1 && p1.available === 2);
  assert.ok(!low.some((p) => p.id === 2), 'còn 10 thì không phải sắp hết');
  assert.ok(low.some((p) => p.available === 0), 'hết hàng cũng được báo');
});

test('statsService.botStatus: Gmail chưa cấu hình → off; bảo trì đọc từ cài đặt', () => {
  const s = stats.botStatus();
  assert.strictEqual(s.email, 'off');
  assert.strictEqual(s.maintenance, false);
  assert.strictEqual(s.pendingOrders, 1);
  assert.ok(s.uptimeSec >= 0);
  settings.set('maintenance', '1');
  assert.strictEqual(stats.botStatus().maintenance, true);
  settings.set('maintenance', '0');
});

test('Dashboard chủ shop: thấy doanh thu, số đơn, đơn chờ, sắp hết, tình trạng bot', async () => {
  const r = await owner.get('/');
  assert.strictEqual(r.status, 200);
  for (const s of ['Doanh thu hôm nay', '68.000', 'Đơn đã giao hôm nay', 'Đơn chờ thanh toán', 'Sắp hết hàng', 'Tình trạng bot', 'Đang chạy', 'Chưa bật']) {
    assert.ok(r.text.includes(s), 'thiếu: ' + s);
  }
});

test('Dashboard nhân viên: KHÔNG có doanh thu hay số tiền', async () => {
  const r = await staff.get('/');
  assert.strictEqual(r.status, 200);
  assert.ok(!r.text.includes('Doanh thu'));
  assert.ok(!r.text.includes('68.000'));
  assert.ok(r.text.includes('Đơn chờ thanh toán') && r.text.includes('Sắp hết hàng'));
});
