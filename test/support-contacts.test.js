// Nhiều người hỗ trợ (Telegram / Zalo) thêm trên trang quản lý → bot hiện nút của từng người
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-sup-'));
process.env.DB_PATH = path.join(tmp, 'sup.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';
process.env.SUPPORT_CONTACT = '@cu_admin';

const db = require('../src/database');
const support = require('../src/services/supportService');
const messages = require('../src/utils/messages');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

let cms, owner, staff;
const urls = (rows) => JSON.stringify(rows);

test.before(async () => {
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  staffService.create({ username: 'nhanvien', password: 'MatKhau-Rat-Dai-1', role: 'staff' });
  cms = await startTestCms();
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  staff = cms.newClient(); await staff.login('nhanvien', 'MatKhau-Rat-Dai-1');
});
test.after(async () => { await cms.close(); });

test('chưa thêm ai: dùng liên hệ cũ trong Cài đặt', () => {
  assert.ok(urls(support.buttonRows('vi')).includes('https://t.me/cu_admin'));
});

test('chuẩn hóa: Telegram @abc / t.me/abc → @abc; Zalo số điện thoại → link zalo.me; sai thì báo', () => {
  assert.strictEqual(support.normTelegram('https://t.me/hotro_shop'), '@hotro_shop');
  assert.strictEqual(support.normTelegram('hotro_shop'), '@hotro_shop');
  assert.strictEqual(support.normZalo('0912 345 678'), 'https://zalo.me/0912345678');
  assert.strictEqual(support.normZalo('+84912345678'), 'https://zalo.me/0912345678');
  assert.throws(() => support.normTelegram('ab'), /Telegram/);
  assert.throws(() => support.normZalo('javascript:alert(1)'), /Zalo/);
});

test('trang Menu bot: thêm nhiều người hỗ trợ (Telegram + Zalo, ghi chú, thứ tự)', async () => {
  await owner.get('/bot-menu');
  let r = await owner.post('/bot-menu/support', { name: 'Admin Lan', telegram: '@admin_lan', zalo: '0912345678', note: 'Hỗ trợ 8h–22h', sort_order: '2' });
  assert.ok(/support_added/.test(r.location), r.location);
  r = await owner.post('/bot-menu/support', { name: 'Bảo hành Minh', telegram: 'https://t.me/bh_minh', sort_order: '1' });
  assert.ok(/support_added/.test(r.location));
  r = await owner.post('/bot-menu/support', { name: 'Không liên hệ' });
  assert.strictEqual(r.status, 400, 'phải có Telegram hoặc Zalo');
  const page = (await owner.get('/bot-menu')).text;
  assert.ok(/Người hỗ trợ/.test(page) && /Admin Lan/.test(page));
});

test('bot: nút từng người (thứ tự nhỏ trước), tin hỗ trợ có tên + ghi chú, không in số điện thoại', () => {
  const rows = support.buttonRows('vi');
  assert.strictEqual(rows.length, 3);
  assert.ok(/Bảo hành Minh/.test(rows[0][0].text) && rows[0][0].url === 'https://t.me/bh_minh');
  assert.deepStrictEqual(rows[1].map((b) => b.url), ['https://t.me/admin_lan', 'https://zalo.me/0912345678']);
  assert.ok(rows[2][0].url === 'https://t.me/cu_admin', 'giữ liên hệ chủ shop');
  const text = messages.supportFor('vi');
  assert.ok(/👤 <b>Admin Lan<\/b> — Hỗ trợ 8h–22h/.test(text) && !/0912345678/.test(text), text);
  assert.strictEqual(messages.supportLinks().telegram, 'https://t.me/bh_minh', 'liên hệ đầu tiên');
});

test('bảo hành + sản phẩm "liên hệ": có nút của mọi người hỗ trợ', () => {
  const kb = require('../src/services/warrantyService').supportKeyboard('vi');
  assert.strictEqual(kb.reply_markup.inline_keyboard.length, 3);
});

test('ẩn / xóa người hỗ trợ; nhân viên không sửa được', async () => {
  const lan = db.prepare("SELECT * FROM support_contacts WHERE name = 'Admin Lan'").get();
  await owner.get('/bot-menu');
  await owner.post(`/bot-menu/support/${lan.id}`, { name: lan.name, telegram: lan.telegram, zalo: lan.zalo, note: lan.note, sort_order: '2' }); // bỏ tích
  assert.ok(!urls(support.buttonRows('vi')).includes('admin_lan'));
  const r = await owner.post(`/bot-menu/support/${lan.id}/delete`, {});
  assert.ok(/support_deleted/.test(r.location));
  assert.strictEqual((await staff.post('/bot-menu/support', { name: 'X', telegram: '@xxxxxx' })).status, 403);
});


test('gộp liên hệ shop vào Người hỗ trợ, lưu thông tin shop giữ liên hệ và bot bỏ nút trùng', async () => {
  const settings = require('../src/services/settingsService');
  await owner.get('/bot-menu');
  assert.strictEqual((await owner.post('/bot-menu/support-owner', { telegram: '@admin_lan', zalo: '0912345678' })).status, 302);
  assert.strictEqual(settings.get('support_contact'), '@admin_lan');
  assert.strictEqual(settings.get('zalo_url'), 'https://zalo.me/0912345678');
  const page = await owner.get('/settings');
  assert.ok(page.text.includes('/bot-menu#ho-tro'));
  assert.ok(!page.text.includes('name="support_contact"'));
  assert.ok(!page.text.includes('name="zalo_url"'));
  assert.strictEqual((await owner.post('/settings', { shop_name: 'Shop thử', order_expire_minutes: '30' })).status, 302);
  assert.strictEqual(settings.get('support_contact'), '@admin_lan');
  assert.strictEqual(settings.get('zalo_url'), 'https://zalo.me/0912345678');
  const id = support.create({ name: 'Admin thử', telegram: '@admin_lan', zalo: '0912345678' });
  const links = support.buttonRows('vi').flat().map(b => b.url);
  assert.strictEqual(links.filter(u => u === 'https://t.me/admin_lan').length, 1);
  assert.strictEqual(links.filter(u => u === 'https://zalo.me/0912345678').length, 1);
  await owner.get('/bot-menu');
  assert.strictEqual((await owner.post('/bot-menu/support-owner', { telegram: '@valid_admin', zalo: 'sai' })).status, 400);
  assert.strictEqual(settings.get('support_contact'), '@admin_lan');
  await staff.get('/');
  assert.strictEqual((await staff.post('/bot-menu/support-owner', { telegram: '@khac_admin' })).status, 403);
});


test('liên hệ chủ shop chung danh sách, đổi tên và thứ tự hiển thị, ẩn được, kiểm tra quyền', async () => {
  db.prepare('UPDATE support_contacts SET sort_order=5').run();
  await owner.get('/bot-menu');
  const form = {name:'Admin Sơn <test>',telegram:'@owner_rename',zalo:'0912345678',note:'Hỗ trợ đơn hàng',sort_order:'0',active:'1'};
  assert.strictEqual((await owner.post('/bot-menu/support-owner',form)).status,302);
  const page = (await owner.get('/bot-menu')).text;
  assert.ok(page.includes('value="Admin Sơn &lt;test&gt;"'));
  assert.ok(!page.includes('Lưu liên hệ chủ shop'));
  assert.ok(page.includes('action="/bot-menu/support-owner"'));
  assert.strictEqual(support.managementList()[0].name,form.name);
  assert.strictEqual(support.buttonRows('vi')[0][0].text,'✈️ '+form.name);
  assert.strictEqual(support.buttonRows('vi')[0][0].url,'https://t.me/owner_rename');
  assert.ok(messages.supportFor('vi').includes('Admin Sơn &lt;test&gt;'));
  assert.strictEqual((await owner.post('/bot-menu/support-owner',{...form,active:'0'})).status,302);
  assert.ok(!urls(support.buttonRows()).includes('owner_rename'));
  assert.strictEqual(support.managementList()[0].active,0,'ẩn vẫn giữ liên hệ để bật lại');
  assert.strictEqual((await owner.post('/bot-menu/support-owner',{...form,telegram:'sai'})).status,400);
  assert.ok(!urls(support.buttonRows()).includes('owner_rename'),'lỗi không bật lại liên hệ');
  await staff.get('/');
  assert.strictEqual((await staff.post('/bot-menu/support-owner',form)).status,403);
});
