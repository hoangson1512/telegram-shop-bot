const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-srv-'));
process.env.DB_PATH = path.join(tmp, 'srv.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SHOP_NAME = 'Cua Hang Thu';

const config = require('../src/config');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');
const { assertSafeBinding } = require('../src/cms/server');
const { wrap, requireAuth, requireRole } = require('../src/cms/middleware');

const PASS = 'MatKhau-Rat-Dai-1';
let cms;

test.before(async () => {
  cms = await startTestCms({
    mount: (app) => {
      app.get('/_boom', requireAuth, wrap(async () => { throw new Error('loi-thu-nghiem'); }));
      app.get('/_owner-only', requireAuth, requireRole('owner'), (req, res) => res.send('chu-shop-moi-vao-duoc'));
    },
  });
});
test.after(async () => { await cms.close(); });

test('chưa có chủ shop: trang đăng nhập hướng dẫn tạo bằng lệnh', async () => {
  const r = await cms.client.get('/login');
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('npm run cms:tao-chu-shop'));
  staffService.create({ username: 'chushop', password: PASS, role: 'owner', name: 'Chủ' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff', name: 'NV' });
});

test('chưa đăng nhập → 302 /login ở mọi trang (kể cả trang không tồn tại)', async () => {
  for (const p of ['/', '/dashboard', '/products', '/orders', '/staff', '/khong-co-trang-nay', '/_owner-only']) {
    const r = await cms.newClient().get(p);
    assert.strictEqual(r.status, 302, p);
    assert.strictEqual(r.location, '/login', p);
  }
});

test('đăng nhập đúng: vào được, cookie HttpOnly + SameSite=Strict, trang có tên shop và nút Đăng xuất', async () => {
  const c = cms.newClient();
  const r = await c.login('chushop', PASS);
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.location, '/');
  const sid = r.setCookie.find((s) => s.startsWith('cms_sid='));
  assert.ok(sid && /HttpOnly/i.test(sid) && /SameSite=Strict/i.test(sid));
  assert.ok(!/Secure/i.test(sid), 'chạy http (localhost) thì chưa gắn Secure');
  const home = await c.get('/');
  assert.strictEqual(home.status, 200);
  assert.ok(home.text.includes('Cua Hang Thu'));
  assert.ok(home.text.includes('Đăng xuất'));
  assert.match(home.headers.get('cache-control') || '', /no-store/);
});

test('CMS_BASE_URL là https → cookie phiên có cờ Secure', async () => {
  const old = config.CMS.BASE_URL;
  config.CMS.BASE_URL = 'https://shop.example.vn';
  try {
    const r = await cms.newClient().login('chushop', PASS);
    assert.ok(/Secure/i.test(r.setCookie.find((s) => s.startsWith('cms_sid='))));
  } finally { config.CMS.BASE_URL = old; }
});

test('sai mật khẩu: báo chung chung (không lộ tên có tồn tại hay không)', async () => {
  const a = await cms.newClient().login('chushop', 'sai-mat-khau-1');
  const b = await cms.newClient().login('khong-ton-tai', 'sai-mat-khau-1');
  assert.strictEqual(a.status, 401);
  assert.strictEqual(b.status, 401);
  assert.ok(a.text.includes('Sai tên đăng nhập hoặc mật khẩu') && b.text.includes('Sai tên đăng nhập hoặc mật khẩu'));
  assert.ok(!a.setCookie.some((s) => s.startsWith('cms_sid=')));
});

test('POST không có CSRF → 403; có token → được', async () => {
  const c = cms.newClient();
  await c.login('chushop', PASS);
  await c.get('/');
  assert.strictEqual((await c.post('/logout', {}, { csrf: false })).status, 403);
  assert.strictEqual((await c.post('/logout', {}, { csrf: 'token-gia' })).status, 403);
  assert.strictEqual((await c.get('/')).status, 200, 'vẫn đăng nhập sau các lần bị từ chối');
  const ok = await c.post('/logout', {});
  assert.strictEqual(ok.status, 302);
  assert.strictEqual((await c.get('/')).status, 302, 'đăng xuất xong thì bị đưa về /login');
});

test('POST /login không có token chống giả mạo → 403', async () => {
  const c = cms.newClient();
  await c.get('/login');
  const r = await c.post('/login', { username: 'chushop', password: PASS }, { csrf: false });
  assert.strictEqual(r.status, 403);
});

test('sai 5 lần → khóa, kể cả lần thứ 6 đúng mật khẩu', async () => {
  const c = cms.newClient();
  for (let i = 0; i < 5; i++) assert.strictEqual((await c.login('nhanvien', 'sai-mat-khau-' + i)).status, 401);
  const r = await c.login('nhanvien', PASS);
  assert.strictEqual(r.status, 429);
  assert.ok(r.text.includes('quá nhiều lần'));
  assert.ok(!r.setCookie.some((s) => s.startsWith('cms_sid=')));
  assert.strictEqual((await c.get('/')).status, 302);
});

test('tiêu đề bảo mật đầy đủ', async () => {
  const r = await cms.newClient().get('/login');
  const csp = r.headers.get('content-security-policy');
  assert.ok(csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'") && csp.includes("form-action 'self'"));
  assert.ok(!/unsafe-inline/.test(csp), 'CSP không cho script/style nội tuyến');
  assert.strictEqual(r.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(r.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(r.headers.get('x-powered-by'), null);
});

test('route ném lỗi → trang lỗi tiếng Việt (500), server vẫn trả lời yêu cầu sau', async () => {
  const c = cms.newClient();
  await c.login('chushop', PASS);
  const r = await c.get('/_boom');
  assert.strictEqual(r.status, 500);
  assert.ok(r.text.includes('Đã xảy ra lỗi'));
  assert.ok(!r.text.includes('loi-thu-nghiem'), 'không lộ chi tiết lỗi cho người dùng');
  assert.strictEqual((await c.get('/')).status, 200);
});

test('requireRole: nhân viên bị 403, chủ shop vào được; trang không có → 404 tiếng Việt', async () => {
  const owner = cms.newClient(); await owner.login('chushop', PASS);
  const staff = cms.newClient();
  // nhân viên đang bị khóa đăng nhập ở test trước nên tạo phiên trực tiếp
  const auth = require('../src/cms/auth');
  const nv = staffService.findByUsername('nhanvien');
  staff.jar.cms_sid = auth.createSession(nv.id).token;
  assert.strictEqual((await staff.get('/_owner-only')).status, 403);
  assert.strictEqual((await owner.get('/_owner-only')).text, 'chu-shop-moi-vao-duoc');
  const nf = await owner.get('/khong-co-trang-nay');
  assert.strictEqual(nf.status, 404);
  assert.ok(nf.text.includes('Không tìm thấy'));
});

test('menu theo cấp: nhân viên không thấy Giao dịch/Nhân viên/Cài đặt', async () => {
  const owner = cms.newClient(); await owner.login('chushop', PASS);
  const staff = cms.newClient();
  const auth = require('../src/cms/auth');
  staff.jar.cms_sid = auth.createSession(staffService.findByUsername('nhanvien').id).token;
  const o = (await owner.get('/')).text, s = (await staff.get('/')).text;
  for (const label of ['Dashboard', 'Sản phẩm', 'Người dùng', 'Đơn hàng']) assert.ok(o.includes(label) && s.includes(label), label);
  for (const href of ['/transactions', '/staff', '/settings']) {
    assert.ok(o.includes(`href="${href}"`), href);
    assert.ok(!s.includes(`href="${href}"`), 'nhân viên không được thấy mục ' + href);
  }
  assert.ok(o.includes('Giao dịch') && o.includes('Cài đặt'));
  assert.ok(!s.includes('Giao dịch') && !s.includes('Cài đặt'));
});

test('assertSafeBinding: chỉ cho mở ra mạng khi có https', () => {
  assert.doesNotThrow(() => assertSafeBinding('127.0.0.1', ''));
  assert.doesNotThrow(() => assertSafeBinding('localhost', ''));
  assert.doesNotThrow(() => assertSafeBinding('::1', ''));
  assert.throws(() => assertSafeBinding('0.0.0.0', ''), /https/);
  assert.throws(() => assertSafeBinding('0.0.0.0', 'http://shop.vn'), /https/);
  assert.throws(() => assertSafeBinding('192.168.1.5', 'http://192.168.1.5:3100'), /https/);
  assert.doesNotThrow(() => assertSafeBinding('0.0.0.0', 'https://shop.vn'));
});
