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

test('profile trong .env của source không ghép token hoặc Gmail của shop khác', () => {
  const vm=require('vm');
  const root=fs.mkdtempSync(path.join(tmp,'isolated-source-'));
  const own=path.join(root,'pikapu.env'),other=path.join(root,'aiera.env');
  fs.writeFileSync(own,'BOT_TOKEN=fake-pikapu-token\nGMAIL_USER=fake-pikapu@example.test\n');
  fs.writeFileSync(other,'BOT_TOKEN=fake-aiera-token\nGMAIL_USER=fake-aiera@example.test\nGMAIL_APP_PASSWORD=must-not-inherit\n');
  fs.writeFileSync(path.join(root,'.env'),'BOT_ENV_FILE='+own+'\nBOT_TOKEN=must-not-use-project-token\n');
  const sharedDir=path.join(root,'ShopBot');fs.mkdirSync(sharedDir);
  fs.copyFileSync(other,path.join(sharedDir,'bot.env'));
  const env={APPDATA:root},module={exports:{}};
  const mockProcess={env,platform:'win32'};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/secretsFile.js'),'utf8'),{
    require,__dirname:path.join(root,'src'),module,process:mockProcess,
  });
  const isolated=module.exports;
  assert.strictEqual(isolated.secretPath(),own);
  assert.strictEqual(isolated.projectPath(),null);
  isolated.load();
  assert.strictEqual(env.BOT_TOKEN,'fake-pikapu-token');
  assert.strictEqual(env.GMAIL_USER,'fake-pikapu@example.test');
  assert.strictEqual(env.GMAIL_APP_PASSWORD,undefined);
  assert.strictEqual(env.BOT_ENV_FILE,own);
  delete env.BOT_ENV_FILE;
  fs.writeFileSync(path.join(root,'.env'),'BOT_ENV_FILE='+path.join(root,'missing.env')+'\n');
  assert.throws(()=>isolated.load(),/Không tìm thấy file BOT_ENV_FILE/);
  fs.writeFileSync(path.join(root,'.env'),'BOT_ENV_FILE=relative.env\n');
  assert.throws(()=>isolated.load(),/đường dẫn tuyệt đối/);
  env.BOT_ENV_FILE=other;
  assert.strictEqual(isolated.secretPath(),other,'profile chỉ định trực tiếp luôn được ưu tiên');
});

function req(port, method, p, { body, host } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? new URLSearchParams(body).toString() : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: {
      Host: host || `127.0.0.1:${port}`,
      ...(data ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(data) } : {}),
    } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t, headers:res.headers })); });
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

test('lấy ID bot mới: liên kết Start riêng, chỉ chat riêng đúng phiên, chưa lưu cấu hình', async () => {
  const NEW_TOKEN='987654321:'+'B'.repeat(35);
  let updates=[], meCalls=0, reads=0, saved=0;
  const before=fs.readFileSync(secret,'utf8');
  const s=createSetupServer({secret,project,
    getMe:async token=>{assert.strictEqual(token,NEW_TOKEN);meCalls++;return {username:'aiera_test_bot'};},
    getWebhookInfo:async()=>({url:''}), getUpdates:async()=>{reads++;return updates;},
    syncAdmin:()=>saved++,onDone:()=>saved++,
  });
  await new Promise(r=>s.server.listen(0,'127.0.0.1',r));
  const port=s.server.address().port;
  const lookup=(extra={})=>req(port,'POST','/'+s.key,{body:{key:s.key,action:'lookup_id',bot_token:NEW_TOKEN,...extra}});
  try {
    const page=await req(port,'GET','/'+s.key);
    assert.ok(page.text.includes('Lấy ID từ bot mới') && page.text.includes('type="button" id="lookup-id"'));
    assert.ok(page.text.includes('script nonce='));
    assert.ok(page.headers['content-security-policy'].includes('connect-src \'self\''));
    new (require('vm').Script)(page.text.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1]);
    assert.strictEqual((await lookup({key:'wrong'})).status,403);
    assert.strictEqual(meCalls,0);
    assert.strictEqual((await lookup({bot_token:'bad'})).status,400);
    const initial=await lookup();
    const data=JSON.parse(initial.text);
    assert.strictEqual(initial.status,200);
    assert.ok(data.botUrl.startsWith('https://t.me/aiera_test_bot?start=setup_'));
    const challenge=new URL(data.botUrl).searchParams.get('start');
    const msg=(id,text,chat='private')=>({message:{from:{id},chat:{id,type:chat},text}});
    updates=[msg(123,'/start'),msg(234,'/start setup_wrong'),msg(345,'/start '+challenge,'group')];
    assert.ok(!JSON.parse((await lookup()).text).adminId,'không lấy nhầm chat khác hay lệnh Start cũ');
    updates.push(msg(777,'/start '+challenge));
    const result=await lookup();
    assert.strictEqual(JSON.parse(result.text).adminId,'777');
    assert.ok(!result.text.includes(NEW_TOKEN));
    assert.strictEqual(saved,0);
    assert.strictEqual(fs.readFileSync(secret,'utf8'),before);
    updates.push(msg(888,'/start '+challenge));
    assert.strictEqual((await lookup()).status,409,'nhiều người thì không tự chọn admin');
    assert.ok(reads>0);
  } finally { await new Promise(r=>s.server.close(r)); }
});

test('lấy ID: chặn token đã lưu, webhook, lỗi polling, không tiết lộ lỗi chứa token', async () => {
  const NEW_TOKEN='987654321:'+'C'.repeat(35);
  let reads=0, webhook={url:'https://example.com/hook'}, failure;
  const s=createSetupServer({secret,project,getMe:async()=>({username:'aiera_test_bot'}),
    getWebhookInfo:async()=>webhook,getUpdates:async()=>{reads++;throw Object.assign(new Error(NEW_TOKEN),{code:failure});},syncAdmin:()=>{},
  });
  await new Promise(r=>s.server.listen(0,'127.0.0.1',r));
  const port=s.server.address().port;
  const lookup=token=>req(port,'POST','/'+s.key,{body:{key:s.key,action:'lookup_id',bot_token:token}});
  try {
    assert.strictEqual((await lookup(TOKEN)).status,400);
    assert.strictEqual(reads,0);
    assert.strictEqual((await lookup(NEW_TOKEN)).status,409);
    assert.strictEqual(reads,0,'không đọc tin khi bot dùng webhook');
    webhook={url:''};
    for(const code of [401,409,500]) {
      failure=code;const result=await lookup(NEW_TOKEN);
      assert.strictEqual(result.status,400);
      assert.ok(!result.text.includes(NEW_TOKEN));
    }
  } finally { await new Promise(r=>s.server.close(r)); }
});

test('đọc Telegram chỉ dùng getMe/getWebhookInfo/getUpdates, không xác nhận hay xóa tin', async () => {
  const oldFetch=global.fetch, calls=[];
  const token='987654321:'+'D'.repeat(35);
  global.fetch=async(url,options)=>{
    const method=new URL(url).pathname.split('/').pop();
    calls.push({method,options});
    const result=method==='getMe'?{username:'aiera_test_bot'}:method==='getWebhookInfo'?{url:''}:[];
    return {ok:true,status:200,json:async()=>({ok:true,result})};
  };
  const s=createSetupServer({secret,project,syncAdmin:()=>{}});
  await new Promise(r=>s.server.listen(0,'127.0.0.1',r));
  try {
    const r=await req(s.server.address().port,'POST','/'+s.key,{body:{key:s.key,action:'lookup_id',bot_token:token}});
    assert.strictEqual(r.status,200);
    assert.deepStrictEqual(calls.map(c=>c.method),['getMe','getWebhookInfo','getUpdates']);
    assert.deepStrictEqual(JSON.parse(calls[2].options.body),{timeout:0,limit:100});
    assert.strictEqual(calls[2].options.redirect,'error');
    assert.ok(calls[2].options.signal);
  } finally { global.fetch=oldFetch; await new Promise(r=>s.server.close(r)); }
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
