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
  assert.ok(/Người hỗ trợ \(2\//.test(page) && /Admin Lan/.test(page));
});

test('bot: nút từng người (thứ tự nhỏ trước), tin hỗ trợ có tên + ghi chú, không in số điện thoại', () => {
  const rows = support.buttonRows('vi');
  assert.strictEqual(rows.length, 2);
  assert.ok(/Bảo hành Minh/.test(rows[0][0].text) && rows[0][0].url === 'https://t.me/bh_minh');
  assert.deepStrictEqual(rows[1].map((b) => b.url), ['https://t.me/admin_lan', 'https://zalo.me/0912345678']);
  assert.ok(!urls(rows).includes('cu_admin'), 'đã có người hỗ trợ thì không dùng liên hệ cũ');
  const text = messages.supportFor('vi');
  assert.ok(/👤 <b>Admin Lan<\/b> — Hỗ trợ 8h–22h/.test(text) && !/0912345678/.test(text), text);
  assert.strictEqual(messages.supportLinks().telegram, 'https://t.me/bh_minh', 'liên hệ đầu tiên');
});

test('bảo hành + sản phẩm "liên hệ": có nút của mọi người hỗ trợ', () => {
  const kb = require('../src/services/warrantyService').supportKeyboard('vi');
  assert.strictEqual(kb.reply_markup.inline_keyboard.length, 2);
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
