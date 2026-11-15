const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-staff-'));
process.env.DB_PATH = path.join(tmp, 'staff.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';

const db = require('../src/database');
const staffService = require('../src/services/staffService');
const notifyService = require('../src/services/notifyService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
let cms, owner;

test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner', name: 'Chủ' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', PASS);
});
test.after(async () => { await cms.close(); });

test('chủ shop tạo nhân viên trên trang: kiểm tra mật khẩu, tên trùng, ID Telegram; tạo xong đăng nhập được', async () => {
  await owner.get('/staff');
  let r = await owner.post('/staff', { username: 'nv1', name: 'Nhân viên 1', password: 'ngan', role: 'staff', telegram_id: '' });
  assert.strictEqual(r.status, 400); assert.ok(r.text.includes('10 ký tự'));
  r = await owner.post('/staff', { username: 'nv1', name: 'NV1', password: PASS, role: 'staff', telegram_id: 'abc' });
  assert.strictEqual(r.status, 400); assert.ok(r.text.includes('ID Telegram'));
  r = await owner.post('/staff', { username: 'nv1', name: 'NV1', password: PASS, role: 'staff', telegram_id: '222' });
  assert.strictEqual(r.status, 302);
  r = await owner.post('/staff', { username: 'NV1', name: 'trùng', password: PASS, role: 'staff', telegram_id: '' });
  assert.strictEqual(r.status, 400); assert.ok(r.text.includes('đã tồn tại'));
  const c = cms.newClient();
  assert.strictEqual((await c.login('nv1', PASS)).status, 302);
  assert.strictEqual((await c.get('/staff')).status, 403, 'nhân viên không vào được trang Nhân viên');
  const list = await owner.get('/staff');
  assert.ok(list.text.includes('nv1') && list.text.includes('222'));
  assert.ok(!list.text.includes('scrypt$'), 'không lộ mật khẩu băm');
});

test('vô hiệu hóa nhân viên đang đăng nhập → yêu cầu kế tiếp bị đưa về /login; kích hoạt lại thì đăng nhập lại được', async () => {
  const c = cms.newClient(); await c.login('nv1', PASS);
  assert.strictEqual((await c.get('/')).status, 200);
  const nv = staffService.findByUsername('nv1');
  await owner.get('/staff');
  await owner.post(`/staff/${nv.id}/active`, { active: '0' });
  const r = await c.get('/');
  assert.strictEqual(r.status, 302); assert.strictEqual(r.location, '/login');
  assert.strictEqual((await cms.newClient().login('nv1', PASS)).status, 401, 'tài khoản bị khóa không đăng nhập được');
  await owner.post(`/staff/${nv.id}/active`, { active: '1' });
  assert.strictEqual((await cms.newClient().login('nv1', PASS)).status, 302);
});

test('đổi cấp có hiệu lực ngay; không hạ cấp hay khóa được chủ shop cuối cùng', async () => {
  await owner.get('/staff');
  await owner.post('/staff', { username: 'chu2', name: 'Chủ 2', password: PASS, role: 'owner', telegram_id: '' });
  const chu2 = staffService.findByUsername('chu2');
  const c2 = cms.newClient(); await c2.login('chu2', PASS);
  assert.strictEqual((await c2.get('/staff')).status, 200);
  await owner.post(`/staff/${chu2.id}/role`, { role: 'staff' });
  assert.strictEqual((await c2.get('/staff')).status, 403, 'hạ cấp xong bị chặn ngay');

  const me = staffService.findByUsername('chushop');
  let r = await owner.post(`/staff/${me.id}/role`, { role: 'staff' });
  assert.strictEqual(r.status, 400); assert.ok(r.text.includes('chủ shop cuối cùng'));
  r = await owner.post(`/staff/${me.id}/active`, { active: '0' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(staffService.findById(me.id).role, 'owner');
  assert.strictEqual(staffService.findById(me.id).active, 1);
});

test('đặt lại mật khẩu → các phiên cũ của người đó bị đăng xuất, mật khẩu mới dùng được', async () => {
  const c = cms.newClient(); await c.login('nv1', PASS);
  const nv = staffService.findByUsername('nv1');
  await owner.get('/staff');
  const r = await owner.post(`/staff/${nv.id}/password`, { password: 'MatKhau-Moi-12345' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual((await c.get('/')).status, 302);
  assert.strictEqual((await cms.newClient().login('nv1', PASS)).status, 401);
  assert.strictEqual((await cms.newClient().login('nv1', 'MatKhau-Moi-12345')).status, 302);
  const bad = await owner.post(`/staff/${nv.id}/password`, { password: 'ngan' });
  assert.strictEqual(bad.status, 400);
});

test('notifyService.recipients: chủ shop + nhân viên đang hoạt động có ID Telegram, không trùng', () => {
  staffService.create({ username: 'nv-khong-tg', password: PASS, role: 'staff' });
  const off = staffService.create({ username: 'nv-nghi', password: PASS, role: 'staff', telegramId: '444' });
  db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(off.id);
  staffService.create({ username: 'nv-trung-chu', password: PASS, role: 'staff', telegramId: '111' });
  const r = notifyService.recipients();
  assert.deepStrictEqual(r.sort(), [111, 222].sort());
});

test('notifyTeam: một người lỗi không chặn người khác; chủ shop nhận nút bấm, nhân viên nhận bản không nút', async () => {
  const got = [];
  const bot = { telegram: { sendMessage: async (id, text, extra) => {
    if (id === 111) throw new Error('mất mạng');
    got.push({ id, text, extra });
  } } };
  await notifyService.notifyTeam(bot, 'Đơn mới', { ownerExtra: { reply_markup: { x: 1 } }, staffExtra: { parse_mode: 'HTML' } });
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].id, 222);
  assert.ok(!got[0].extra.reply_markup);
});

test('khách đặt đơn trong bot → chủ shop và nhân viên đều được báo', async () => {
  const sent = [];
  const actions = [];
  const fakeBot = new Proxy({ telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } }, {
    get: (t, p) => (p in t ? t[p] : p === 'action' ? (pattern, fn) => actions.push({ pattern, fn }) : () => {}),
  });
  require('../src/handlers/quantitySelect')(fakeBot);
  db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run('x|y');
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (900, 'Khach')").run();
  const { fn, pattern } = actions.find((a) => String(a.pattern).includes('qty_'));
  const ctx = { from: { id: 900, first_name: 'Khach' }, match: 'qty_1_1'.match(pattern), answerCbQuery: async () => {},
    replyWithPhoto: async () => {}, replyWithHTML: async () => {}, reply: async () => {} };
  await fn(ctx);
  const ownerMsg = sent.find((s) => s.id === 111), staffMsg = sent.find((s) => s.id === 222);
  assert.ok(ownerMsg && ownerMsg.text.includes('ĐƠN HÀNG MỚI'));
  assert.ok(ownerMsg.extra.reply_markup, 'chủ shop có nút xác nhận');
  assert.ok(staffMsg && staffMsg.text.includes('ĐƠN HÀNG MỚI'));
  assert.ok(!staffMsg.extra.reply_markup, 'nhân viên nhận bản không nút (xác nhận trên trang quản lý)');
  assert.ok(!sent.some((s) => s.id === 444), 'nhân viên đã nghỉ không nhận');
});
