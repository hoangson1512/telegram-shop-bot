// Báo doanh thu hằng ngày qua Telegram cho CHỦ SHOP (nhân viên không nhận vì có số tiền)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-rep-'));
process.env.DB_PATH = path.join(tmp, 'rep.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const staffService = require('../src/services/staffService');
const settings = require('../src/services/settingsService');
const report = require('../src/services/reportService');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } };
const utc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const at = (day, h, m = 0) => new Date(2026, 10, day, h, m, 0); // giờ máy, tháng 11/2026
let cms, owner, staffClient, seq = 0;

function deliveredOrder(uid, pid, qty, price, when) {
  db.prepare(`INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status, created_at, paid_at, delivered_at)
    VALUES (?, ?, ?, ?, ?, 'delivered', ?, ?, ?)`).run(uid, pid, qty, price, 'PAYR' + String(++seq).padStart(5, '0'), utc(when), utc(when), utc(when));
}

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name, username) VALUES (700, 'Lan', 'lan_vn'), (701, 'Minh <b>', NULL)").run();
  db.prepare("INSERT INTO products (id, name, price, is_active) VALUES (50, 'Netflix 4K', 30000, 1), (51, 'Capcut Pro', 12000, 1)").run();
  db.prepare("INSERT INTO stock (product_id, data) VALUES (50, 'x1'), (51, 'y1'), (51, 'y2'), (51, 'y3'), (51, 'y4')").run();
  staffService.create({ username: 'chushop', password: PASS, role: 'owner', telegramId: '444' });
  staffService.create({ username: 'nhanvien', password: PASS, role: 'staff', telegramId: '555' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staffClient = cms.newClient(); await staffClient.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('nội dung báo cáo: số đơn, doanh thu, ID khách, sản phẩm bán chạy, nạp ví, đơn chờ, sắp hết hàng', () => {
  deliveredOrder(700, 50, 1, 30000, at(16, 9));
  deliveredOrder(701, 51, 2, 24000, at(16, 14));
  deliveredOrder(700, 51, 1, 12000, at(15, 20)); // hôm qua: không tính
  db.prepare("INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status) VALUES (700, 50, 1, 30000, 'PAYRPEND1', 'pending')").run();
  db.prepare("INSERT INTO wallet_transactions (user_id, amount, type, ref, balance_after, created_at) VALUES (701, 50000, 'topup', 'rep:1', 50000, ?)").run(utc(at(16, 10)));

  const text = report.build(at(16, 0), at(16, 21));
  assert.ok(/Đơn đã giao: <b>2<\/b>/.test(text), text);
  assert.ok(/Doanh thu: <b>54\.000đ<\/b>/.test(text), text);
  assert.ok(text.includes('<code>700</code>') && text.includes('<code>701</code>'), 'có ID khách');
  assert.ok(text.includes('@lan_vn') && text.includes('Minh &lt;b&gt;'), 'tên khách được escape');
  assert.ok(/Capcut Pro × 2/.test(text) && /Netflix 4K × 1/.test(text));
  assert.ok(/Nạp ví: 1 lần · 50\.000đ/.test(text), text);
  assert.ok(/Đơn đang chờ thanh toán: 1/.test(text), text);
  assert.ok(/Netflix 4K/.test(text.split('Sắp hết')[1] || ''), 'có mục sắp hết hàng');
  assert.ok(!/12\.000đ — /.test(text), 'đơn hôm qua không có trong danh sách');
});

test('ngày không bán được gì vẫn báo, ghi rõ chưa có đơn', () => {
  const text = report.build(at(10, 0), at(10, 21));
  assert.ok(/Đơn đã giao: <b>0<\/b>/.test(text) && /Chưa có đơn nào/.test(text), text);
});

test('hẹn giờ: đúng giờ mới gửi, chỉ chủ shop nhận, không gửi lặp; lần sau chỉ tính từ lần trước', async () => {
  settings.set('daily_report_hours', '12,21');
  sent.length = 0;
  assert.strictEqual(await report.tick(bot, at(16, 11, 30)), false);
  assert.strictEqual(sent.length, 0);
  assert.strictEqual(await report.tick(bot, at(16, 12, 1)), true);
  assert.deepStrictEqual([...new Set(sent.map((s) => s.id))].sort(), [111, 444], 'chủ shop, không gửi nhân viên');
  assert.ok(/Đơn đã giao: <b>1<\/b>/.test(sent[0].text), 'buổi trưa: đơn 9h');
  assert.strictEqual(await report.tick(bot, at(16, 12, 40)), false, 'cùng giờ không gửi lại');
  sent.length = 0;
  assert.strictEqual(await report.tick(bot, at(16, 21, 0)), true);
  assert.ok(/Đơn đã giao: <b>1<\/b>/.test(sent[0].text) && /Capcut Pro/.test(sent[0].text), 'buổi tối: chỉ đơn từ 12h tới 21h');
  assert.ok(/12:01/.test(sent[0].text) && /21:00/.test(sent[0].text), 'ghi rõ khoảng thời gian');
});

test('tắt báo cáo thì không gửi', async () => {
  settings.set('daily_report', '0');
  sent.length = 0;
  assert.strictEqual(await report.tick(bot, at(17, 21, 0)), false);
  assert.strictEqual(sent.length, 0);
  settings.set('daily_report', '1');
});

test('CMS: chủ shop bật/tắt, đặt giờ gửi (kiểm tra giờ sai), gửi thử ngay', async () => {
  await owner.get('/settings');
  const base = { email_poll_seconds: '30', low_stock_threshold: '3' };
  let r = await owner.post('/settings/bot-options', { ...base, daily_report: '1', daily_report_hours: '25' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/settings/bot-options', { ...base, daily_report: '1', daily_report_hours: '8, 21' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(settings.get('daily_report_hours'), '8,21');
  const page = await owner.get('/settings');
  assert.ok(page.text.includes('name="daily_report_hours"') && page.text.includes('value="8,21"'));
  sent.length = 0;
  r = await owner.post('/settings/report/test', {});
  assert.strictEqual(r.status, 302);
  assert.ok(sent.some((s) => s.id === 111 && /BÁO CÁO/.test(s.text)));
  await staffClient.get('/');
  assert.strictEqual((await staffClient.post('/settings/report/test', {})).status, 403);
});

test('lệnh /baocao: chủ shop xem báo cáo hôm nay, người khác không xem được', async () => {
  const cmds = {};
  report.register(new Proxy({}, { get: (t, p) => (p === 'command' ? (n, fn) => { cmds[n] = fn; } : () => {}) }));
  const replies = [];
  const ctx = (id) => ({ from: { id }, chat: { type: 'private' }, replyWithHTML: async (t) => replies.push({ id, t }), reply: async (t) => replies.push({ id, t }) });
  await cmds.baocao(ctx(444));
  assert.ok(/BÁO CÁO/.test(replies[0].t));
  await cmds.baocao(ctx(700));
  await cmds.baocao(ctx(555));
  assert.ok(!replies.slice(1).some((r) => /BÁO CÁO|Doanh thu/.test(r.t)), 'khách và nhân viên không thấy doanh thu');
});

test('báo cáo bán hàng gộp Start đúng khoảng, khách duy nhất và ngày tạo khách thật', async () => {
  const since=new Date('2026-12-05T00:00:00Z'), until=new Date('2026-12-05T05:00:00Z');
  const add=db.prepare('INSERT INTO bot_start_events(chat_id,message_id,user_id,occurred_at) VALUES(?,?,?,?)');
  add.run(700,1,700,since.getTime());
  add.run(700,2,700,since.getTime()+1000);
  add.run(701,1,701,until.getTime()-1000);
  add.run(700,3,700,until.getTime()); // thuộc kỳ sau
  db.prepare('INSERT INTO users(telegram_id,full_name,created_at) VALUES(?,?,?)').run(9991,'Khách mới chưa Start','2026-12-05 01:00:00');
  db.prepare('INSERT INTO users(telegram_id,full_name,created_at) VALUES(?,?,?)').run(9992,'Khách kỳ sau','2026-12-05 05:00:00');
  const stats=require('../src/services/statsService');
  assert.deepStrictEqual(stats.startSummary(since,until),{starts:3,uniqueUsers:2,newUsers:1});
  const text=report.build(since,until);
  for(const s of ['BÁO CÁO BÁN HÀNG','Lượt Start: <b>3</b>','Khách Start duy nhất: <b>2</b>','Khách mới: <b>1</b>']) assert.ok(text.includes(s),s);
  assert.deepStrictEqual(stats.startSummary(until,new Date(until.getTime()+1000)),{starts:1,uniqueUsers:1,newUsers:1});
  const before=settings.get('report_last_at');
  sent.length=0;
  await report.sendNow(bot,until);
  assert.ok(sent.length>0 && sent.every(s=>s.text.includes('Lượt Start:') && s.text.includes('BÁO CÁO BÁN HÀNG')));
  assert.strictEqual(settings.get('report_last_at'),before,'xem thử không đổi mốc báo cáo tự động');
});
