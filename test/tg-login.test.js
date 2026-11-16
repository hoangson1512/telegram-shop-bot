// Đăng nhập trang quản lý bằng MÃ gửi qua Telegram (không cần nhớ mật khẩu).
// Lần đầu: ID admin nhận mã → nhập đúng là tự có tài khoản chủ shop.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-tgl-'));
process.env.DB_PATH = path.join(tmp, 'tgl.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

const sent = [];
const bot = { telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } };
let cms;
const codeFor = (id) => {
  const m = [...sent].reverse().find((s) => s.id === id);
  return m && (m.text.match(/\b(\d{6})\b/) || [])[1];
};
const sendCode = async (c, id) => { await c.get('/login'); return c.post('/login/tg/send', { telegram_id: String(id) }); };
const resetThrottle = () => db.prepare('DELETE FROM login_codes').run();

test.before(async () => { cms = await startTestCms({ bot }); });
test.after(async () => { await cms.close(); });

test('lần đầu (chưa có chủ shop): ID admin nhận mã qua Telegram, nhập đúng là có tài khoản chủ shop và vào được', async () => {
  const c = cms.newClient();
  const page = await c.get('/login');
  assert.ok(page.text.includes('name="telegram_id"') && /Gửi mã/.test(page.text));
  sent.length = 0;
  const r = await sendCode(c, 111);
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('name="code"'), 'chuyển sang bước nhập mã');
  const code = codeFor(111);
  assert.ok(code, 'bot gửi mã 6 số cho ID admin');
  assert.ok(/hết hạn|5 phút/i.test(sent[0].text));

  let v = await c.post('/login/tg/verify', { telegram_id: '111', code: code === '000000' ? '111111' : '000000' });
  assert.strictEqual(v.status, 401);
  v = await c.post('/login/tg/verify', { telegram_id: '111', code });
  assert.strictEqual(v.status, 302);
  assert.strictEqual(v.location, '/');
  const owner = db.prepare("SELECT * FROM staff WHERE role = 'owner'").all();
  assert.strictEqual(owner.length, 1);
  assert.strictEqual(Number(owner[0].telegram_id), 111);
  assert.strictEqual((await c.get('/')).status, 200);
  assert.strictEqual((await c.get('/staff')).status, 200, 'là chủ shop');

  // lần sau: ID được nhớ sẵn trên trang đăng nhập
  const c2 = cms.newClient();
  c2.jar.cms_tgid = c.jar.cms_tgid;
  assert.ok((await c2.get('/login')).text.includes('value="111"'));
});

test('ID lạ: trả lời giống hệt (không lộ ID nào có quyền), không gửi gì', async () => {
  resetThrottle();
  const c = cms.newClient();
  sent.length = 0;
  const r = await sendCode(c, 999999);
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('name="code"'));
  assert.strictEqual(sent.length, 0);
  const v = await c.post('/login/tg/verify', { telegram_id: '999999', code: '123456' });
  assert.strictEqual(v.status, 401);
});

test('nhân viên có ID Telegram đăng nhập được bằng mã; tài khoản bị khóa thì không nhận mã', async () => {
  resetThrottle();
  const s = staffService.create({ username: 'nhanvien', password: 'MatKhau-Rat-Dai-1', role: 'staff', telegramId: '555' });
  const c = cms.newClient();
  sent.length = 0;
  await sendCode(c, 555);
  const v = await c.post('/login/tg/verify', { telegram_id: '555', code: codeFor(555) });
  assert.strictEqual(v.status, 302);
  assert.strictEqual((await c.get('/staff')).status, 403, 'nhân viên vẫn chỉ là nhân viên');

  db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(s.id);
  resetThrottle();
  sent.length = 0;
  await sendCode(cms.newClient(), 555);
  assert.strictEqual(sent.length, 0);
});

test('mã hết hạn sau 5 phút, sai 5 lần thì mã bị hủy, gửi lại liên tục bị chặn', async () => {
  resetThrottle();
  const c = cms.newClient();
  sent.length = 0;
  await sendCode(c, 111);
  const code = codeFor(111);
  await sendCode(c, 111); // gửi lại ngay: không gửi mã mới
  assert.strictEqual(sent.filter((x) => x.id === 111).length, 1);

  db.prepare('UPDATE login_codes SET expires_at = ? WHERE telegram_id = 111').run(Date.now() - 1000);
  assert.strictEqual((await c.post('/login/tg/verify', { telegram_id: '111', code })).status, 401);

  resetThrottle();
  sent.length = 0;
  await sendCode(c, 111);
  const code2 = codeFor(111);
  const wrong = code2 === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await c.post('/login/tg/verify', { telegram_id: '111', code: wrong });
  assert.notStrictEqual((await c.post('/login/tg/verify', { telegram_id: '111', code: code2 })).status, 302);
});

test('thiếu mã chống giả mạo (CSRF) thì từ chối; đăng nhập bằng mật khẩu vẫn dùng được', async () => {
  const c = cms.newClient();
  await c.get('/login');
  assert.strictEqual((await c.post('/login/tg/send', { telegram_id: '111' }, { csrf: false })).status, 403);
  staffService.create({ username: 'chu2', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  const r = await cms.newClient().login('chu2', 'MatKhau-Rat-Dai-1');
  assert.strictEqual(r.status, 302);
});

test('đã có chủ shop tạo bằng lệnh với tên đăng nhập là ID admin: đăng nhập bằng mã dùng chính tài khoản đó', async () => {
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-tgl2-'));
  const { execFileSync } = require('child_process');
  const out = execFileSync(process.execPath, ['-e', `
    process.env.DB_PATH = ${JSON.stringify(path.join(tmp2, 'x.db'))}; process.env.ADMIN_ID = '222'; process.env.BOT_TOKEN = 'x';
    const staff = require('./src/services/staffService');
    staff.create({ username: '222', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
    const tg = require('./src/services/telegramLogin');
    const s = tg.accountFor(222, { create: true });
    const db = require('./src/database');
    console.log(JSON.stringify({ same: s.username === '222', owners: db.prepare("SELECT COUNT(*) c FROM staff WHERE role='owner'").get().c,
      tg: db.prepare("SELECT telegram_id FROM staff WHERE username='222'").get().telegram_id }));
  `], { cwd: path.join(__dirname, '..') }).toString().trim().split('\n').pop();
  assert.deepStrictEqual(JSON.parse(out), { same: true, owners: 1, tg: 222 });
});
