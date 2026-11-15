// Test tái hiện các lỗi do người rà soát cuối tìm ra (viết TRƯỚC khi sửa)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-fix-'));
process.env.DB_PATH = path.join(tmp, 'fix.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const config = require('../src/config');
const db = require('../src/database');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const customerService = require('../src/services/customerService');
const { loginLimiter } = require('../src/cms/middleware');
const { assertSafeBinding, createApp } = require('../src/cms/server');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); } } };

test('[Critical 1] đơn ĐÃ TRẢ TIỀN (paid, ví dụ trả lúc hết hàng) giao được từ CMS sau khi nhập hàng', async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (800, 'Khach tra truoc')").run();
  const o = orderService.create(800, 1, 1, 8000, 'PAYFIX001');
  orderService.markPaid(o.id);
  assert.strictEqual(orderService.getById(o.id).status, 'paid');
  db.prepare("INSERT INTO stock (product_id, data) VALUES (1, 'hang-moi|pw')").run();

  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  const cms = await startTestCms({ bot });
  try {
    const owner = cms.newClient(); await owner.login('chushop', PASS);
    await owner.get(`/orders/${o.id}`);
    const r = await owner.post(`/orders/${o.id}/confirm`, {});
    assert.strictEqual(r.location, `/orders/${o.id}?msg=delivered`);
    assert.strictEqual(orderService.getById(o.id).status, 'delivered');
    assert.strictEqual(sent.filter((s) => s.id === 800).length, 2, 'khách đã trả tiền nhận được hàng');
  } finally { await cms.close(); }
});

test('[Important 2] chống dò mật khẩu: kiểm tra khóa không tạo thêm bộ nhớ', () => {
  for (let i = 0; i < 31; i++) loginLimiter.fail('5.5.5.5', 'u' + i);
  const before = loginLimiter.size();
  for (let i = 0; i < 2000; i++) loginLimiter.isLocked('5.5.5.5', 'rac-' + i);
  assert.strictEqual(loginLimiter.size(), before);
});

test('[Important 2] chống dò mật khẩu: bộ nhớ có giới hạn, IP đang tấn công vẫn bị khóa', () => {
  for (let i = 0; i < 25000; i++) loginLimiter.fail('6.6.6.6', 'ten-ngau-nhien-' + i);
  assert.ok(loginLimiter.size() <= loginLimiter.MAX_ENTRIES + 2, `size=${loginLimiter.size()}`);
  assert.ok(loginLimiter.isLocked('6.6.6.6', 'ten-moi-hoan-toan'), 'IP vẫn bị khóa dù đã gửi rất nhiều tên khác nhau');
});

test('[Important 3] không cho bật TRUST_PROXY khi CMS nghe trên địa chỉ công khai; tin proxy chỉ từ loopback', () => {
  assert.throws(() => assertSafeBinding('0.0.0.0', 'https://shop.vn', true), /TRUST_PROXY/);
  assert.doesNotThrow(() => assertSafeBinding('127.0.0.1', 'https://shop.vn', true));
  assert.doesNotThrow(() => assertSafeBinding('0.0.0.0', 'https://shop.vn', false));
  const old = config.CMS.TRUST_PROXY;
  config.CMS.TRUST_PROXY = true;
  try { assert.strictEqual(createApp({ bot }).get('trust proxy'), 'loopback'); }
  finally { config.CMS.TRUST_PROXY = old; }
});

test('[Important 4] hộp xác nhận nằm trên <form> (app.js đọc từ form), không nằm trên <button>', () => {
  const viewsDir = path.join(__dirname, '../src/cms/views');
  const files = [];
  const walk = (d) => fs.readdirSync(d).forEach((f) => { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(p); });
  walk(viewsDir);
  for (const f of files) {
    assert.ok(!/<button[^>]*data-confirm/.test(fs.readFileSync(f, 'utf8')), 'data-confirm trên button (không có tác dụng): ' + path.basename(f));
  }
  const staff = fs.readFileSync(path.join(viewsDir, 'staff.ejs'), 'utf8');
  assert.match(staff, /<form[^>]*action="\/staff\/<%= s\.id %>\/role"[^>]*data-confirm/);
});

test('[Important — nâng hạng] tổng hợp khách tra đúng ID, không lẫn khách có tên/username chứa ID đó', () => {
  db.prepare("INSERT INTO users (telegram_id, full_name, username) VALUES (5000000001, 'Lan', 'lan'), (6000000002, 'Fan 5000000001', 'x5000000001')").run();
  const a = orderService.create(5000000001, 1, 1, 8000, 'PAYFIXA01');
  const b = orderService.create(6000000002, 1, 1, 9000, 'PAYFIXB01');
  db.prepare("UPDATE orders SET status = 'delivered', delivered_at = datetime('now', '-2 days') WHERE id = ?").run(a.id);
  db.prepare("UPDATE orders SET status = 'delivered', delivered_at = datetime('now') WHERE id = ?").run(b.id);
  const s = customerService.summary(5000000001);
  assert.strictEqual(s.telegram_id, 5000000001);
  assert.strictEqual(s.orders, 1);
  assert.strictEqual(s.total_spent, 8000);
});

test('[Important — nâng hạng] tên shop có & hoặc < không làm hỏng /admin và /setshop', async () => {
  const commands = {};
  const fakeBot = new Proxy({ telegram: bot.telegram }, {
    get: (t, p) => (p in t ? t[p] : p === 'command' ? (n, ...f) => { commands[n] = f; } : () => {}),
  });
  require('../src/handlers/adminActions')(fakeBot);
  const old = config.SHOP_NAME;
  config.SHOP_NAME = 'Shop A & <B>';
  try {
    for (const [name, text] of [['admin', '/admin'], ['setshop', '/setshop']]) {
      const replies = [];
      const ctx = { from: { id: 111 }, message: { text }, replyWithHTML: async (t) => replies.push(t), reply: async (t) => replies.push(t) };
      const [guard, handler] = commands[name];
      await guard(ctx, () => handler(ctx));
      assert.ok(replies[0].includes('Shop A &amp; &lt;B&gt;'), name);
      assert.ok(!replies[0].includes('<B>'), name);
    }
  } finally { config.SHOP_NAME = old; }
});
