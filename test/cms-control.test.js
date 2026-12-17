const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-ctl-'));
process.env.DB_PATH = path.join(tmp, 'ctl.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BACKUP_PASSPHRASE = 'mat-khau-sao-luu-thu-nghiem-123';
process.env.BACKUP_DIR = path.join(tmp, 'backups');
process.env.SUPPORT_CONTACT = '@shop_cu';

const config = require('../src/config');
const db = require('../src/database');
const messages = require('../src/utils/messages');
const settings = require('../src/services/settingsService');
const staffService = require('../src/services/staffService');
const orderService = require('../src/services/orderService');
const maintenance = require('../src/services/maintenance');
const broadcastService = require('../src/services/broadcastService');
const email = require('../src/services/emailPayment');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [], docs = [];
const bot = { telegram: {
  sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); },
  sendDocument: async (id, file) => { docs.push({ id, file }); },
} };
let cms, owner, staff;
const waitFor = async (cond, ms = 3000) => { const t = Date.now(); while (!cond() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 20)); };

test.before(async () => {
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff', telegramId: '222' });
  for (const id of [9001, 9002, 9003]) db.prepare('INSERT INTO users (telegram_id, full_name) VALUES (?, ?)').run(id, 'K' + id);
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

const goodSettings = (over = {}) => ({ shop_name: 'Pikapu Mới', support_contact: '@pikapu_hotro', zalo_url: 'https://zalo.me/0912345678', order_expire_minutes: '90', ...over });

test('đổi cài đặt trên CMS → bot dùng ngay (tên shop trong lời chào, nút hỗ trợ, thời hạn đơn)', async () => {
  await owner.get('/settings');
  const r = await owner.post('/settings', goodSettings());
  assert.strictEqual(r.status, 302);
  assert.strictEqual(config.SHOP_NAME, 'Pikapu Mới');
  assert.strictEqual(config.ORDER_EXPIRE_MINUTES, 90);
  assert.ok(messages.welcome('An').includes('Pikapu Mới'));
  assert.deepStrictEqual(messages.supportLinks(), { telegram: 'https://t.me/pikapu_hotro', zalo: 'https://zalo.me/0912345678' });
  assert.strictEqual(settings.get('shop_name'), 'Pikapu Mới', 'lưu trong database, khởi động lại vẫn còn');
});

test('cài đặt sai bị từ chối, không lưu', async () => {
  await owner.get('/settings');
  for (const bad of [{ zalo_url: 'javascript:alert(1)' }, { zalo_url: 'http://zalo.me/1' }, { order_expire_minutes: '3' },
    { order_expire_minutes: '2000' }, { support_contact: '@ab' }, { shop_name: '' }, { shop_name: 'x'.repeat(61) }]) {
    const r = await owner.post('/settings', goodSettings(bad));
    assert.strictEqual(r.status, 400, JSON.stringify(bad));
  }
  assert.strictEqual(config.ZALO_URL, 'https://zalo.me/0912345678');
  assert.strictEqual(config.ORDER_EXPIRE_MINUTES, 90);
  const ok = await owner.post('/settings', goodSettings({ zalo_url: '' }));
  assert.strictEqual(ok.status, 302, 'để trống Zalo là tắt nút Zalo');
  assert.strictEqual(messages.supportLinks().zalo, null);
});

test('bảo trì: chặn lối vào mua, vẫn cho /checkpay, /support và người trong nhóm', async () => {
  await owner.get('/settings');
  await owner.post('/settings/maintenance', { on: '1' });
  assert.strictEqual(settings.isMaintenance(), true);
  const mw = maintenance.middleware();
  const run = async (ctx) => {
    let passed = false; const replies = []; const answers = [];
    await mw({ from: { id: 5555 }, reply: async (t) => replies.push(t), answerCbQuery: async (t) => answers.push(t), ...ctx }, async () => { passed = true; });
    return { passed, replies, answers };
  };
  let r = await run({ updateType: 'message', message: { text: '/product' } });
  assert.strictEqual(r.passed, false); assert.ok(r.replies[0].includes('bảo trì'));
  r = await run({ updateType: 'callback_query', callbackQuery: { data: 'qty_1_1' } });
  assert.strictEqual(r.passed, false); assert.ok(r.answers[0].includes('bảo trì'));
  for (const d of ['product_3', 'bank_1_1_0', 'buy_again', 'refresh_products', 'preqty_1', 'preq_1_2', 'preok_1_2']) {
    assert.strictEqual((await run({ updateType: 'callback_query', callbackQuery: { data: d } })).passed, false, d);
  }
  for (const text of ['/checkpay', '/support', '/start', '/myid']) {
    assert.strictEqual((await run({ updateType: 'message', message: { text } })).passed, true, text);
  }
  assert.strictEqual((await run({ updateType: 'callback_query', callbackQuery: { data: 'check_paid_5' } })).passed, true);
  assert.strictEqual((await run({ from: { id: 111 }, updateType: 'message', message: { text: '/product' } })).passed, true, 'chủ shop vẫn thử được');
  assert.strictEqual((await run({ from: { id: 222 }, updateType: 'message', message: { text: '/product' } })).passed, true, 'nhân viên vẫn thử được');
});

test('bảo trì: đơn đã chuyển khoản vẫn được giao tự động', async () => {
  assert.strictEqual(settings.isMaintenance(), true);
  db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run('acc|pw');
  const o = orderService.create(9001, 1, 1, 8000, 'PAYMNT001');
  const r = await email.handleEmail(bot, { messageId: 'mnt1', subject: '', text: 'vừa tăng 8.000 VND. Mô tả: PAYMNT001' });
  assert.strictEqual(r, 'delivered');
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  await owner.post('/settings/maintenance', { on: '0' });
  assert.strictEqual(settings.isMaintenance(), false);
});

test('broadcastService: khách chặn bot không làm dừng, đếm lỗi, không vượt tốc độ', async () => {
  const recipients = Array.from({ length: 50 }, (_, i) => 10000 + i);
  const blocked = new Set(recipients.slice(0, 10));
  let slept = 0;
  const b = { telegram: { sendMessage: async (id) => { if (blocked.has(id)) throw Object.assign(new Error('blocked'), { code: 403 }); } } };
  const r = await broadcastService.send(b, 'Khuyến mãi!', { ratePerSec: 20, recipients, sleep: async (ms) => { slept += ms; } });
  assert.deepStrictEqual(r, { sent: 40, failed: 10 });
  assert.ok(slept >= 49 * 50, `phải giãn cách ≥ 2450ms, thực tế ${slept}`);
});

test('gửi hàng loạt trên CMS: xem trước số người nhận → xác nhận (token dùng 1 lần) → gửi dạng chữ thường', async () => {
  await owner.get('/broadcast');
  const pv = await owner.post('/broadcast/preview', { text: 'Hàng mới về <b>hôm nay</b>!' });
  assert.strictEqual(pv.status, 200);
  assert.ok(pv.text.includes('3 khách'));
  const token = pv.text.match(/name="token" value="([a-f0-9]+)"/)[1];
  sent.length = 0;
  const go = await owner.post('/broadcast/send', { token });
  assert.strictEqual(go.status, 302);
  await waitFor(() => sent.filter((s) => s.id >= 9001 && s.id <= 9003).length === 3);
  const toCus = sent.filter((s) => s.id >= 9001 && s.id <= 9003);
  assert.strictEqual(toCus.length, 3);
  assert.ok(toCus.every((s) => s.text === 'Hàng mới về <b>hôm nay</b>!' && !(s.extra && s.extra.parse_mode)));
  const again = await owner.post('/broadcast/send', { token });
  assert.strictEqual(again.status, 400, 'token chỉ dùng một lần');
  await waitFor(() => sent.some((s) => s.id === 111 && /Đã gửi xong/.test(s.text)));
  assert.ok(sent.some((s) => s.id === 111 && /Đã gửi xong/.test(s.text)), 'báo kết quả cho chủ shop');
});

test('nội dung gửi hàng loạt rỗng/quá dài bị từ chối', async () => {
  await owner.get('/broadcast');
  assert.strictEqual((await owner.post('/broadcast/preview', { text: '  ' })).status, 400);
  assert.strictEqual((await owner.post('/broadcast/preview', { text: 'x'.repeat(4001) })).status, 400);
});

test('Sao lưu ngay: gọi sao lưu mã hoá, gửi file, có ghi nhật ký', async () => {
  await owner.get('/settings');
  docs.length = 0;
  const r = await owner.post('/settings/backup', {});
  assert.strictEqual(r.status, 302);
  assert.strictEqual(docs.length, 1);
  assert.ok(String(docs[0].file.filename).endsWith('.db.gz.enc'));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'sao-luu'").get());
  const page = await owner.get(r.location);
  assert.ok(page.text.includes('Đã sao lưu'));
});

test('trang Cài đặt có nhật ký thao tác gần đây', async () => {
  const r = await owner.get('/settings');
  assert.ok(r.text.includes('Nhật ký') && r.text.includes('cai-dat'));
});

test('nhân viên bị chặn ở mọi trang điều khiển', async () => {
  await staff.get('/');
  for (const p of ['/settings', '/broadcast']) assert.strictEqual((await staff.get(p)).status, 403, p);
  for (const p of ['/settings', '/settings/maintenance', '/settings/backup', '/broadcast/preview', '/broadcast/send']) {
    assert.strictEqual((await staff.post(p, { on: '1', text: 'x', token: 'x' })).status, 403, p);
  }
  assert.strictEqual(settings.isMaintenance(), false);
});
