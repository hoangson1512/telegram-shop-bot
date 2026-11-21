// "Mô tả ngắn" của sản phẩm: khách thấy khi bấm vào sản phẩm (tiếng Việt / tiếng Trung, tự dịch)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-desc-'));
process.env.DB_PATH = path.join(tmp, 'desc.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const messages = require('../src/utils/messages');
const productService = require('../src/services/productService');
const staffService = require('../src/services/staffService');
const translate = require('../src/services/translateService');
const { startTestCms } = require('./helpers/cmsClient');

let pid, cms, owner;
const p = () => productService.getById(pid);

test.before(async () => {
  pid = db.prepare("INSERT INTO products (name, price, is_active, description) VALUES ('ChatGPT Plus', 60000, 1, 'BH 1 tháng <login mọi máy>')").run().lastInsertRowid;
  db.prepare("INSERT INTO stock (product_id, data) VALUES (?, 'a')").run(pid);
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
});
test.after(async () => { await cms.close(); });

test('khách bấm vào sản phẩm: thấy mô tả ngắn ngay dưới tên (ký tự < > được escape)', () => {
  const text = messages.selectQuantity(p(), 'vi');
  assert.ok(/📝 BH 1 tháng &lt;login mọi máy&gt;/.test(text), text);
});

test('không có mô tả thì không hiện dòng 📝', () => {
  const q = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('Gemini', 50000, 1)").run().lastInsertRowid;
  assert.ok(!/📝/.test(messages.selectQuantity(productService.getById(q), 'vi')));
});

test('khách 中文: bot tự dịch mô tả; chủ shop tự gõ bản tiếng Trung thì ưu tiên bản đó', async () => {
  translate.setFetch(async (url) => ({ ok: true, text: async () => JSON.stringify({ responseStatus: 200, responseData: { translatedText: '保修一个月' } }) }));
  require('../src/services/settingsService').set('auto_translate', '1');
  await translate.fillMissing();
  assert.strictEqual(p().description_zh, '保修一个月');
  assert.ok(/📝 保修一个月/.test(messages.selectQuantity(p(), 'zh')));
  // chủ shop sửa bản tiếng Trung trên trang sửa sản phẩm
  await owner.get(`/products/${pid}/edit`);
  await owner.post(`/products/${pid}`, { name: 'ChatGPT Plus', price: '60000', type: 'Account', is_active: '1', description: 'BH 1 tháng', description_zh: '质保30天' });
  assert.strictEqual(p().description_zh, '质保30天');
  assert.strictEqual(p().description_zh_src, null, 'không bị dịch đè');
  await translate.fillMissing();
  assert.strictEqual(p().description_zh, '质保30天');
  translate.setFetch(null);
});

test('trang sửa sản phẩm: ghi rõ mô tả ngắn hiện ở đâu, có ô tiếng Trung', async () => {
  const page = (await owner.get(`/products/${pid}/edit`)).text;
  assert.ok(/khách thấy khi bấm vào sản phẩm/.test(page) && /name="description_zh"/.test(page));
});
