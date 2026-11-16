// Ngân hàng khác: chủ shop tự "dạy" bot đọc số tiền (gõ chữ đứng trước số tiền) và thử đọc email mẫu trên CMS
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-bf-'));
process.env.DB_PATH = path.join(tmp, 'bf.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const staffService = require('../src/services/staffService');
const settings = require('../src/services/settingsService');
const config = require('../src/config');
const email = require('../src/services/emailPayment');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text) => { sent.push({ id, text }); } } };
const ODD = 'TK 0123xxx | Bien dong: 150,000 VND | So du cuoi: 2,000,000 VND | ND: PAYABC123';
let cms, owner;

test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
});
test.after(async () => { await cms.close(); });

test('các kiểu thường gặp đọc sẵn được; kiểu lạ thì chưa', () => {
  assert.strictEqual(email.analyze('Số dư TK VCB 0123 +50,000 VND lúc 10:00. Số dư 1,000,000 VND. Ref PAYXYZ987').amount, 50000);
  assert.strictEqual(email.analyze('Tài khoản vừa tăng 60.000 VND').amount, 60000);
  assert.strictEqual(email.analyze('Số tiền: 70.000 VND').amount, 70000);
  assert.strictEqual(email.analyze(ODD, '').amount, null);
});

test('chữ đứng trước số tiền → đọc được kiểu lạ, không đọc nhầm số dư', () => {
  const re = email.phraseToRegex('Bien dong');
  assert.strictEqual(email.analyze(ODD, re).amount, 150000);
  assert.strictEqual(email.analyze('Bien dong: +1.250.000 VND', re).amount, 1250000);
  assert.strictEqual(email.phraseToRegex(''), '');
  assert.ok(email.phraseToRegex('a.b(c)').includes('a\\.b\\(c\\)'), 'ký tự đặc biệt không phá mẫu');
});

test('CMS: thử đọc email mẫu (không lưu), báo rõ đọc được gì', async () => {
  await owner.get('/settings');
  const r = await owner.post('/settings/email-test', { sample: ODD });
  assert.strictEqual(r.status, 200);
  assert.ok(/Không đọc được/.test(r.text) && r.text.includes('PAYABC123'));
});

test('CMS: lưu chữ đứng trước số tiền (cần xác nhận); bot dùng ngay; cấm "Số dư"; báo chủ shop', async () => {
  await owner.get('/settings');
  let r = await owner.post('/settings/email-format', { email_amount_phrase: 'Bien dong', password: 'sai-mat-khau-1' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/settings/email-format', { email_amount_phrase: 'Số dư', password: PASS });
  assert.strictEqual(r.status, 400);
  sent.length = 0;
  r = await owner.post('/settings/email-format', { email_amount_phrase: 'Bien dong', password: PASS });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(settings.get('email_amount_phrase'), 'Bien dong');
  assert.strictEqual(email.analyze(ODD).amount, 150000, 'dùng ngay không cần khởi động lại');
  assert.ok(sent.some((s) => s.id === 111 && /đọc số tiền/.test(s.text)));
  const t = await owner.post('/settings/email-test', { sample: ODD });
  assert.ok(/150\.000đ/.test(t.text));
  r = await owner.post('/settings/email-format', { email_amount_phrase: '', password: PASS });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(email.analyze(ODD).amount, null, 'để trống = về mặc định');
  assert.strictEqual(config.EMAIL.AMOUNT_REGEX, process.env.EMAIL_AMOUNT_REGEX || '');
});
