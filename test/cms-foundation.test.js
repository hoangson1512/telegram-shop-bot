const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-fnd-'));
process.env.DB_PATH = path.join(tmp, 'fnd.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const config = require('../src/config');
const db = require('../src/database');
const settings = require('../src/services/settingsService');
const audit = require('../src/services/auditService');
const messages = require('../src/utils/messages');

test('schema CMS: bảng và cột mới đều có', () => {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  for (const t of ['staff', 'cms_sessions', 'audit_log', 'settings', 'payment_transactions']) {
    assert.ok(tables.includes(t), 'thiếu bảng ' + t);
  }
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  assert.ok(cols('products').includes('type'));
  assert.ok(cols('orders').includes('handled_by'));
});

test('settings lưu, đọc lại, và áp dụng vào config + tin nhắn bot ngay', () => {
  assert.strictEqual(settings.get('khong_co', 'mac-dinh'), 'mac-dinh');
  settings.set('shop_name', 'Pikapu', { id: 1, username: 'chu' });
  settings.set('zalo_url', 'https://zalo.me/0912345678');
  settings.set('order_expire_minutes', '45');
  settings.applyToConfig();
  assert.strictEqual(config.SHOP_NAME, 'Pikapu');
  assert.strictEqual(config.ZALO_URL, 'https://zalo.me/0912345678');
  assert.strictEqual(config.ORDER_EXPIRE_MINUTES, 45);
  assert.ok(messages.welcome('An').includes('Pikapu'), 'tin chào dùng tên shop mới ngay, không cần khởi động lại');
});

test('settings: bảo trì mặc định tắt, bật/tắt được', () => {
  assert.strictEqual(settings.isMaintenance(), false);
  settings.set('maintenance', '1');
  assert.strictEqual(settings.isMaintenance(), true);
  settings.set('maintenance', '0');
  assert.strictEqual(settings.isMaintenance(), false);
});

test('audit ghi người làm + việc, và KHÔNG lưu mật khẩu/nội dung kho', () => {
  audit.log({ id: 1, username: 'chu' }, 'doi-gia', { password: 'BiMat123', pass: 'x', data: 'acc|matkhau-kho', note: 'ok' });
  const rows = audit.recent(5);
  assert.strictEqual(rows[0].username, 'chu');
  assert.strictEqual(rows[0].action, 'doi-gia');
  const raw = JSON.stringify(db.prepare('SELECT * FROM audit_log').all());
  assert.ok(!raw.includes('BiMat123') && !raw.includes('matkhau-kho'));
  assert.ok(raw.includes('ok'));
});

test('nâng cấp DB cũ: giữ đơn hàng, thêm cột mới', () => {
  const dbFile = path.join(tmp, 'old2.db');
  const mod = path.resolve(__dirname, '../src/database.js').split(path.sep).join('/');
  const env = { ...process.env, DB_PATH: dbFile };
  let r = spawnSync(process.execPath, ['-e', `
    const db = require('${mod}');
    db.exec('ALTER TABLE products DROP COLUMN type; ALTER TABLE orders DROP COLUMN handled_by;');
    db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (9, 'k')").run();
    db.prepare("INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status) VALUES (9, 1, 1, 8000, 'PAYKEEP01', 'delivered')").run();
    db.close();
  `], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  r = spawnSync(process.execPath, ['-e', `
    const db = require('${mod}');
    const o = db.prepare("SELECT payment_code, handled_by FROM orders WHERE payment_code = 'PAYKEEP01'").get();
    const p = db.prepare('SELECT type FROM products WHERE id = 1').get();
    console.log(JSON.stringify({ o, p }));
  `], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.strictEqual(out.o.payment_code, 'PAYKEEP01');
  assert.strictEqual(out.o.handled_by, null);
  assert.strictEqual(out.p.type, 'Account');
});
