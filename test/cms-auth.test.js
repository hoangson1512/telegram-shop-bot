const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-auth-'));
process.env.DB_PATH = path.join(tmp, 'auth.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const auth = require('../src/cms/auth');
const staffService = require('../src/services/staffService');

const HOUR = 3600 * 1000;

test('băm mật khẩu: mỗi lần khác nhau nhưng đều verify đúng; sai mật khẩu → false', () => {
  const a = auth.hashPassword('MatKhau-Rat-Dai-1'), b = auth.hashPassword('MatKhau-Rat-Dai-1');
  assert.notStrictEqual(a, b);
  assert.match(a, /^scrypt\$/);
  assert.strictEqual(auth.verifyPassword('MatKhau-Rat-Dai-1', a), true);
  assert.strictEqual(auth.verifyPassword('sai-mat-khau', a), false);
  assert.strictEqual(auth.verifyPassword('x', 'khong-phai-hash'), false);
  assert.ok(!a.includes('MatKhau-Rat-Dai-1'));
});

test('staffService.create: từ chối mật khẩu ngắn, tên trùng (không phân biệt hoa thường), vai trò lạ', () => {
  assert.throws(() => staffService.create({ username: 'chu', password: 'ngan', role: 'owner' }), /10 ký tự/);
  const s = staffService.create({ username: 'ChuShop', password: 'MatKhau-Rat-Dai-1', role: 'owner', name: 'Chủ' });
  assert.strictEqual(s.role, 'owner');
  assert.strictEqual(s.password_hash, undefined, 'không trả mật khẩu băm ra ngoài');
  assert.throws(() => staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-2', role: 'staff' }), /đã tồn tại/);
  assert.throws(() => staffService.create({ username: 'ai-do', password: 'MatKhau-Rat-Dai-2', role: 'admin' }), /cấp/);
  assert.strictEqual(staffService.ownerExists(), true);
  assert.ok(staffService.findByUsername('CHUSHOP').password_hash, 'findByUsername (dùng khi đăng nhập) có băm');
});

test('phiên: tạo, đọc được, hết hạn sau 8 giờ không hoạt động, rác → null, hủy', () => {
  const s = staffService.findByUsername('chushop');
  const { token, expiresAt } = auth.createSession(s.id);
  assert.ok(token.length >= 40 && expiresAt > Date.now());
  assert.strictEqual(auth.getSession(token).staff.username, 'ChuShop');
  assert.strictEqual(auth.getSession('rac-khong-co'), null);
  assert.strictEqual(auth.getSession(undefined), null);
  assert.strictEqual(auth.getSession(token, Date.now() + 9 * HOUR), null, 'quá 8 giờ không hoạt động');
  const t2 = auth.createSession(s.id).token;
  auth.destroySession(t2);
  assert.strictEqual(auth.getSession(t2), null);
});

test('phiên: hoạt động thì được gia hạn (trượt)', () => {
  const s = staffService.findByUsername('chushop');
  const { token } = auth.createSession(s.id);
  const t0 = Date.now();
  assert.ok(auth.getSession(token, t0 + 7 * HOUR));
  assert.ok(auth.getSession(token, t0 + 14 * HOUR), 'sau lần dùng cách 7 giờ, vẫn còn thêm 8 giờ');
});

test('nhân viên bị vô hiệu → phiên đang có mất hiệu lực ngay', () => {
  const nv = staffService.create({ username: 'nv1', password: 'MatKhau-Rat-Dai-3', role: 'staff' });
  const { token } = auth.createSession(nv.id);
  assert.ok(auth.getSession(token));
  db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(nv.id);
  assert.strictEqual(auth.getSession(token), null);
});

test('CSRF: token gắn với phiên, phiên khác dùng không được', () => {
  const s = staffService.findByUsername('chushop');
  const a = auth.createSession(s.id).token, b = auth.createSession(s.id).token;
  const ta = auth.csrfTokenFor(a);
  assert.strictEqual(auth.verifyCsrf(a, ta), true);
  assert.strictEqual(auth.verifyCsrf(b, ta), false);
  assert.strictEqual(auth.verifyCsrf(a, ''), false);
  assert.strictEqual(auth.verifyCsrf(a, undefined), false);
});

test('script tạo chủ shop: tạo được, và từ chối khi đã có chủ shop', () => {
  const dbFile = path.join(tmp, 'script.db');
  const script = path.resolve(__dirname, '../scripts/cms-create-owner.js');
  const run = (extra = {}) => spawnSync(process.execPath, [script], {
    env: { ...process.env, DB_PATH: dbFile, CMS_OWNER_USERNAME: 'chu-moi', CMS_OWNER_PASSWORD: 'MatKhau-Rat-Dai-9', ...extra },
    encoding: 'utf8',
  });
  let r = run();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('chu-moi'));
  assert.ok(!r.stdout.includes('MatKhau-Rat-Dai-9'), 'không in lại mật khẩu');
  r = run({ CMS_OWNER_USERNAME: 'nguoi-thu-hai' });
  assert.notStrictEqual(r.status, 0);
  assert.ok(r.stderr.includes('đã có chủ shop'));
  r = run({ DB_PATH: path.join(tmp, 'script2.db'), CMS_OWNER_PASSWORD: 'ngan' });
  assert.notStrictEqual(r.status, 0);
  assert.ok(r.stderr.includes('10 ký tự'));
});
