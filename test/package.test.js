// Đóng gói gửi người khác: chỉ mã nguồn + nút bấm + hướng dẫn; không dữ liệu, không bí mật
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { stage, findSecrets } = require('../scripts/package');

test('gói sạch: có mã nguồn, nút bấm, LICENSE; không có data/backups/.env/log/node_modules', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-root-'));
  const w = (p, t = 'x') => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), t); };
  w('src/bot.js'); w('scripts/setup.js'); w('Dieu khien bot/1. Chay bot.vbs'); w('LICENSE'); w('package.json', '{}');
  w('HUONG-DAN-CAI-DAT.md'); w('docs/huong-dan-chu-shop.md'); w('docs/cap-nhat-mo-rong.md');
  w('data/shop.db'); w('backups/a.enc'); w('.env', 'BOT_TOKEN=1'); w('bot.log'); w('node_modules/x/index.js'); w('src/data/keep.js');
  const { dir, files } = stage(root, fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-out-')));
  const rel = files.map((f) => path.relative(dir, f).replace(/\\/g, '/')).sort();
  for (const must of ['src/bot.js', 'scripts/setup.js', 'Dieu khien bot/1. Chay bot.vbs', 'LICENSE', 'package.json', 'HUONG-DAN-CAI-DAT.md', 'docs/huong-dan-chu-shop.md']) {
    assert.ok(rel.includes(must), 'thiếu ' + must);
  }
  for (const bad of ['data/shop.db', 'backups/a.enc', '.env', 'bot.log', 'node_modules/x/index.js', 'docs/cap-nhat-mo-rong.md']) {
    assert.ok(!rel.includes(bad), 'không được có ' + bad);
  }
});

test('quét bí mật: thấy token bot / dòng mật khẩu thì báo', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-sec-'));
  const fakeToken = '123456789:' + 'A'.repeat(35);
  const a = path.join(d, 'a.js');
  fs.writeFileSync(a, `const t = '${fakeToken}';`);
  const b = path.join(d, 'b.txt'); fs.writeFileSync(b, 'GMAIL_APP_PASSWORD=abcdefghijklmnop');
  const c = path.join(d, 'c.js'); fs.writeFileSync(c, "process.env.BOT_TOKEN = 'x'; // test");
  assert.deepStrictEqual(findSecrets([a, b, c]).map((f) => path.basename(f)), ['a.js', 'b.txt']);
});

test('mã nguồn thật của dự án không chứa bí mật', () => {
  const { files } = stage();
  assert.deepStrictEqual(findSecrets(files), []);
});
