// Xác nhận thao tác quan trọng bằng mã Telegram (thay cho nhập lại mật khẩu)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-act-'));
process.env.DB_PATH = path.join(tmp, 'act.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const staffService = require('../src/services/staffService');
const wallet = require('../src/services/walletService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); } } };
let cms, owner;
const lastCode = (id) => { const m = [...sent].reverse().find((s) => s.id === id && /Mã xác nhận/.test(s.text)); return m && m.text.match(/(\d{6})/)[1]; };
const sendCode = (c) => c.request('POST', '/confirm-code', { form: { _csrf: c.csrf }, headers: { Accept: 'application/json' } });

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan')").run();
  staffService.create({ username: 'chushop', password: PASS, role: 'owner', telegramId: '444' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
});
test.after(async () => { await cms.close(); });

test('trang có nút "Gửi mã qua Telegram" ở các ô xác nhận', async () => {
  const s = await owner.get('/settings');
  assert.strictEqual((s.text.match(/data-send-code/g) || []).length, 5, 'ngân hàng, cách đọc email, USDT, Gmail, ID admin');
  assert.ok((await owner.get('/customers/700')).text.includes('data-send-code'));
});

test('gửi mã về Telegram của người đang đăng nhập; nhập mã là điều chỉnh ví được; mã chỉ dùng 1 lần', async () => {
  await owner.get('/customers/700');
  sent.length = 0;
  const r = await sendCode(owner);
  assert.strictEqual(r.status, 200);
  assert.ok(JSON.parse(r.text).ok);
  const code = lastCode(444);
  assert.ok(code, 'mã gửi đến Telegram 444 của chủ shop');
  let w = await owner.post('/customers/700/wallet', { amount: '5000', reason: 'Thưởng', password: code });
  assert.strictEqual(w.status, 302);
  assert.strictEqual(wallet.getBalance(700), 5000);
  w = await owner.post('/customers/700/wallet', { amount: '5000', reason: 'Lần 2', password: code });
  assert.strictEqual(w.status, 400, 'mã đã dùng');
  assert.strictEqual(wallet.getBalance(700), 5000);
});

test('gửi lại ngay thì phải đợi; mã sai không qua; mật khẩu vẫn dùng được', async () => {
  db.prepare('DELETE FROM action_codes').run();
  await sendCode(owner);
  const again = JSON.parse((await sendCode(owner)).text);
  assert.ok(!again.ok && /đợi 1 phút/.test(again.message));
  const code = lastCode(444);
  const wrong = code === '000000' ? '111111' : '000000';
  assert.strictEqual((await owner.post('/customers/700/wallet', { amount: '1000', reason: 'x', password: wrong })).status, 400);
  assert.strictEqual((await owner.post('/customers/700/wallet', { amount: '1000', reason: 'x', password: PASS })).status, 302);
});

test('nhân viên chưa gắn Telegram: báo rõ không nhận được mã; chưa đăng nhập thì không gửi được', async () => {
  const nv = cms.newClient(); await nv.login('nhanvien', PASS);
  await nv.get('/');
  const r = JSON.parse((await sendCode(nv)).text);
  assert.ok(!r.ok && /chưa gắn ID Telegram/.test(r.message));
  const anon = cms.newClient();
  await anon.get('/login');
  const a = await anon.request('POST', '/confirm-code', { form: {} });
  assert.ok([302, 403].includes(a.status));
});
