// Cất thông tin bí mật ra ngoài thư mục bot + trang "Cài đặt ban đầu" chạy riêng trên máy (cho người không rành kỹ thuật)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-setup-'));
const secret = path.join(tmp, 'cat', 'bot.env');
const project = path.join(tmp, '.env');
const secrets = require('../src/secretsFile');
const { createSetupServer } = require('../scripts/setup');

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ';

function req(port, method, p, { body, host } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? new URLSearchParams(body).toString() : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: {
      Host: host || `127.0.0.1:${port}`,
      ...(data ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(data) } : {}),
    } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

test('đọc/ghi file cất: gộp .env cũ rồi xóa nó; giá trị rỗng giữ nguyên; che bí mật', () => {
  fs.writeFileSync(project, 'BOT_TOKEN=old:token\nGMAIL_APP_PASSWORD="abcd efgh"\nSHOP_NAME=Shop # ghi chu\n');
  const r = secrets.save({ ADMIN_ID: '555', BOT_TOKEN: '' }, { secret, project });
  assert.ok(r.migrated && !fs.existsSync(project), 'đã chuyển và xóa .env cũ');
  assert.deepStrictEqual(secrets.readFile(secret), { BOT_TOKEN: 'old:token', GMAIL_APP_PASSWORD: 'abcd efgh', SHOP_NAME: 'Shop', ADMIN_ID: '555' });
  assert.strictEqual(secrets.mask('old:token1234'), '••••1234');
  assert.throws(() => secrets.save({ X: 'a\nb' }, { secret, project }), /xuống dòng/);
});

test('trang cài đặt: cần mã một lần trong đường dẫn, chỉ nhận Host 127.0.0.1; không lộ token', async () => {
  const s = createSetupServer({ secret, project, getMe: async () => ({ username: 'pikabushop_bot' }), onDone: () => {}, syncAdmin: () => {} });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const port = s.server.address().port;
  assert.strictEqual((await req(port, 'GET', '/')).status, 403);
  assert.strictEqual((await req(port, 'GET', '/x' + s.key)).status, 403);
  assert.strictEqual((await req(port, 'GET', '/' + s.key, { host: 'evil.example:80' })).status, 403, 'chặn DNS rebinding');
  const page = await req(port, 'GET', '/' + s.key);
  assert.strictEqual(page.status, 200);
  assert.ok(/Token bot/.test(page.text) && /ID Telegram/.test(page.text) && /sao lưu/i.test(page.text));
  assert.ok(!page.text.includes('old:token'), 'không in token ra trang');
  s.server.close();
});

test('trang cài đặt: kiểm tra dữ liệu, token sai thì báo, đúng thì lưu vào file cất', async () => {
  let me = async () => { throw new Error('401 Unauthorized'); };
  let done = 0;
  const s = createSetupServer({ secret, project, getMe: (t) => me(t), onDone: () => { done++; }, syncAdmin: () => {} });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const port = s.server.address().port;
  const post = (body) => req(port, 'POST', '/' + s.key, { body: { key: s.key, ...body } });

  let r = await post({ bot_token: 'abc', admin_id: '555' });
  assert.strictEqual(r.status, 400);
  assert.ok(/Token bot không đúng dạng/.test(r.text));
  r = await post({ bot_token: TOKEN, admin_id: '555' });
  assert.strictEqual(r.status, 400);
  assert.ok(/Telegram không nhận token/.test(r.text));
  r = await post({ admin_id: 'abc' });
  assert.strictEqual(r.status, 400);
  r = await post({ admin_id: '555', backup_pass: 'ngan', backup_pass2: 'ngan' });
  assert.ok(/ít nhất 12/.test(r.text));
  r = await post({ admin_id: '555', backup_pass: 'MatKhauSaoLuu-2026', backup_pass2: 'khac-nhau-2026' });
  assert.ok(/không khớp/.test(r.text));
  assert.strictEqual((await req(port, 'POST', '/' + s.key, { body: { admin_id: '777' } })).status, 403, 'thiếu mã trong form');

  me = async () => ({ username: 'pikabushop_bot' });
  r = await post({ bot_token: TOKEN, admin_id: '777', backup_pass: 'MatKhauSaoLuu-2026', backup_pass2: 'MatKhauSaoLuu-2026' });
  assert.strictEqual(r.status, 200);
  assert.ok(/Đã lưu/.test(r.text) && /@pikabushop_bot/.test(r.text));
  const v = secrets.readFile(secret);
  assert.strictEqual(v.BOT_TOKEN, TOKEN);
  assert.strictEqual(v.ADMIN_ID, '777');
  assert.strictEqual(v.BACKUP_PASSPHRASE, 'MatKhauSaoLuu-2026');
  assert.strictEqual(v.GMAIL_APP_PASSWORD, 'abcd efgh', 'giữ các giá trị khác');
  assert.strictEqual(done, 1);
  s.server.close();
});

test('bot đọc file cất trước, .env cũ sau, không ghi đè biến đã có', () => {
  const p2 = path.join(tmp, 'p2.env');
  const s2 = path.join(tmp, 's2.env');
  fs.writeFileSync(s2, 'K_A=tu-file-cat\n');
  fs.writeFileSync(p2, 'K_A=tu-env-cu\nK_B=chi-co-o-env-cu\n');
  process.env.K_C = 'co-san';
  fs.appendFileSync(s2, 'K_C=khong-duoc-de\n');
  secrets.load({ secret: s2, project: p2 });
  assert.strictEqual(process.env.K_A, 'tu-file-cat');
  assert.strictEqual(process.env.K_B, 'chi-co-o-env-cu');
  assert.strictEqual(process.env.K_C, 'co-san');
});
