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

const TOKEN = '123456789:' + 'A'.repeat(35);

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


function profileEnv(file) {
  const env = { ...process.env, BOT_ENV_FILE: file, SEED_SAMPLE: '0' };
  for (const key of ['BOT_TOKEN','DB_PATH','BACKUP_DIR','CMS_PORT','BOT_LOCK_PORT','BOT_LOG']) delete env[key];
  return env;
}

test('profile không đọc .env chung và báo rõ khi thiếu file cấu hình', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const file = path.join(tmp,'profile.env');
  fs.writeFileSync(file,'SHOP_NAME=Shop riêng\n');
  const output = execFileSync(process.execPath,['-e',"require('./src/secretsFile').load();console.log(JSON.stringify({own:process.env.SHOP_NAME,hasToken:!!process.env.BOT_TOKEN}))"],{cwd:path.join(__dirname,'..'),env:profileEnv(file),encoding:'utf8'});
  assert.deepStrictEqual(JSON.parse(output),{own:'Shop riêng',hasToken:false});
  const absent = spawnSync(process.execPath,['-e',"require('./src/secretsFile').load()"],{cwd:path.join(__dirname,'..'),env:profileEnv(path.join(tmp,'missing.env')),encoding:'utf8'});
  assert.notStrictEqual(absent.status,0);
  assert.ok(absent.stderr.includes('Không tìm thấy file BOT_ENV_FILE'));
});

test('hai profile tạo chủ shop đúng database riêng, tự tạo thư mục dữ liệu bên ngoài', () => {
  const { execFileSync } = require('node:child_process');
  const Database = require('better-sqlite3');
  const files=[];
  for (const name of ['pikapu','aiera']) {
    const file=path.join(tmp,name+'.env');
    const database=path.join(tmp,'runtime',name,'shop.db');
    fs.writeFileSync(file,[
      'BOT_TOKEN=x','ADMIN_ID=111','DB_PATH='+database,'BACKUP_DIR='+path.join(tmp,'backup',name),
      'CMS_PORT=3100','BOT_LOCK_PORT=3199','SHOP_NAME='+name,
    ].join('\n'));
    execFileSync(process.execPath,['scripts/cms-create-owner.js'],{
      cwd:path.join(__dirname,'..'),encoding:'utf8',
      env:{...profileEnv(file),CMS_OWNER_USERNAME:name,CMS_OWNER_PASSWORD:'Fake-Password-For-Test-1'},
    });
    const databaseFile=new Database(database,{readonly:true});
    assert.strictEqual(databaseFile.prepare('SELECT username FROM staff').get().username,name);
    assert.strictEqual(databaseFile.prepare('SELECT COUNT(*) AS n FROM orders').get().n,0);
    databaseFile.close();files.push(database);
  }
  assert.notStrictEqual(files[0],files[1]);
});

test('profile từ chối đường dẫn dữ liệu tương đối và hai cổng bị trùng', () => {
  const { spawnSync } = require('node:child_process');
  const file=path.join(tmp,'invalid-profile.env');
  fs.writeFileSync(file,'DB_PATH=data/shop.db\nBACKUP_DIR='+tmp+'\nCMS_PORT=3100\nBOT_LOCK_PORT=3199');
  const run=()=>spawnSync(process.execPath,['-e',"require('./src/config')"],{cwd:path.join(__dirname,'..'),env:profileEnv(file),encoding:'utf8'});
  let result=run();assert.notStrictEqual(result.status,0);assert.ok(result.stderr.includes('DB_PATH phải là đường dẫn tuyệt đối'));
  fs.writeFileSync(file,'DB_PATH='+path.join(tmp,'safe.db')+'\nBACKUP_DIR='+tmp+'\nCMS_PORT=3100\nBOT_LOCK_PORT=3100');
  result=run();assert.notStrictEqual(result.status,0);assert.ok(result.stderr.includes('CMS_PORT và BOT_LOCK_PORT phải khác nhau'));
});
