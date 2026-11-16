// Báo sắp hết hàng / hết hàng qua Telegram cho chủ shop và nhân viên (mỗi lần chạm ngưỡng chỉ báo một lần)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-low-'));
process.env.DB_PATH = path.join(tmp, 'low.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const settings = require('../src/services/settingsService');
const wallet = require('../src/services/walletService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } };
let seq = 0, cms, owner, staffClient, pid;

const alerts = (id = 111) => sent.filter((s) => s.id === id && /HẾT HÀNG/.test(s.text));
const addStock = (n) => { for (let i = 0; i < n; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, 'acc-' + (++seq)); };
const sell = async (qty = 1, uid = 700) => {
  const o = orderService.create(uid, pid, qty, 1000 * qty, 'PAYL' + String(++seq).padStart(5, '0'));
  const r = await deliverOrder(bot, o.id);
  assert.ok(r.success, r.error);
};

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
  pid = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('Netflix <4K>', 1000, 1)").run().lastInsertRowid;
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff', telegramId: '555' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staffClient = cms.newClient(); await staffClient.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('bán tới ngưỡng (mặc định 3) thì báo SẮP HẾT một lần, bán hết thì báo HẾT HÀNG; cả chủ shop và nhân viên', async () => {
  addStock(5);
  sent.length = 0;
  await sell(); // còn 4
  assert.strictEqual(alerts().length, 0);
  await sell(); // còn 3
  assert.strictEqual(alerts().length, 1);
  assert.ok(/SẮP HẾT HÀNG/.test(alerts()[0].text) && /còn <b>3<\/b>/.test(alerts()[0].text), alerts()[0].text);
  assert.ok(alerts()[0].text.includes('Netflix &lt;4K&gt;'), 'tên sản phẩm được escape');
  assert.strictEqual(alerts(555).length, 1, 'nhân viên cũng nhận');
  await sell(); // còn 2: không báo lại
  assert.strictEqual(alerts().length, 1);
  await sell(2); // còn 0
  assert.strictEqual(alerts().length, 2);
  assert.ok(/❗ <b>HẾT HÀNG<\/b>/.test(alerts()[1].text));
});

test('nhập thêm hàng (trên CMS) thì lần sau xuống ngưỡng lại được báo', async () => {
  await staffClient.get(`/products/${pid}/stock`);
  const r = await staffClient.post(`/products/${pid}/stock`, { lines: 'n1\nn2\nn3\nn4' });
  assert.strictEqual(r.status, 302);
  sent.length = 0;
  await sell(); // còn 3
  assert.strictEqual(alerts().length, 1);
});

test('trả bằng số dư cũng tính là bán', async () => {
  sent.length = 0;
  db.prepare('DELETE FROM stock WHERE product_id = ? AND is_sold = 0').run(pid);
  addStock(4);
  require('../src/services/stockAlert').check(bot, pid); // về trên ngưỡng → mở lại cảnh báo
  wallet.credit(700, 5000, 'adjust', { ref: 'thu:low' });
  const o = orderService.create(700, pid, 1, 1000, 'PAYL' + String(++seq).padStart(5, '0'));
  const r = await wallet.payOrder(bot, o.id, 700);
  assert.ok(r.ok, r.error);
  assert.strictEqual(alerts().length, 1);
});

test('tắt cảnh báo hoặc đổi ngưỡng trong CMS (chỉ chủ shop)', async () => {
  await owner.get('/settings');
  let r = await owner.post('/settings/bot-options', { email_poll_seconds: '30', notify_low_stock: '1', low_stock_threshold: 'abc' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/settings/bot-options', { email_poll_seconds: '30', notify_low_stock: '1', low_stock_threshold: '10' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(settings.get('low_stock_threshold'), '10');
  const page = await owner.get('/settings');
  assert.ok(page.text.includes('name="low_stock_threshold"') && page.text.includes('value="10"'));

  db.prepare('DELETE FROM stock WHERE product_id = ? AND is_sold = 0').run(pid);
  addStock(12);
  require('../src/services/stockAlert').check(bot, pid);
  sent.length = 0;
  await sell(2); // còn 10 → báo với ngưỡng mới
  assert.strictEqual(alerts().length, 1);

  r = await owner.post('/settings/bot-options', { email_poll_seconds: '30', low_stock_threshold: '10' }); // bỏ tích = tắt
  assert.strictEqual(r.status, 302);
  sent.length = 0;
  await sell(10); // về 0 nhưng đã tắt
  assert.strictEqual(alerts().length, 0);
  assert.strictEqual((await staffClient.post('/settings/bot-options', { email_poll_seconds: '30' })).status, 403);
});
