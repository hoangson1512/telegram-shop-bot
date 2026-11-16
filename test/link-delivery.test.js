// Mọi loại hàng giao cho khách đều dạng "chạm để chép" (khung <code>); tiêu đề đổi theo loại sản phẩm
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-link-'));
process.env.DB_PATH = path.join(tmp, 'link.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const i18n = require('../src/i18n');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const { deliverOrder } = require('../src/handlers/paymentConfirm');
const { startTestCms } = require('./helpers/cmsClient');

const sent = [];
const bot = { telegram: { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } } };
const LINK = 'https://one.google.com/offer/ABC?g1=x&utm=y';
let seq = 0;
const deliver = async (uid, pid, data) => {
  db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, data);
  const o = orderService.create(uid, pid, 1, 1000, 'PAYK' + String(++seq).padStart(5, '0'));
  sent.length = 0;
  assert.ok((await deliverOrder(bot, o.id)).success);
  return { id: o.id, text: sent.filter((s) => s.id === uid).map((s) => s.text).join('\n') };
};

test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (700, 'Lan'), (701, 'Li')").run();
  db.prepare("INSERT INTO products (id, name, price, type, guide, is_active) VALUES (80, 'Gemini Pro 18 tháng', 1000, 'Link', 'Đăng nhập Gmail của bạn rồi mở link', 1), (81, 'Netflix', 1000, 'Account', NULL, 1), (82, 'Office key', 1000, 'Key', NULL, 1)").run();
});

test('loại Link: tiêu đề "Link nâng cấp", link trong khung chạm để chép, ký tự & được escape', async () => {
  const r = await deliver(700, 80, LINK);
  assert.ok(/🔗 <b>Link nâng cấp<\/b> \(chạm để chép/.test(r.text), r.text);
  assert.ok(r.text.includes('<code>https://one.google.com/offer/ABC?g1=x&amp;utm=y</code>'));
  assert.ok(/Đăng nhập Gmail của bạn/.test(r.text));
});

test('loại Account ghi "Thông tin tài khoản", loại Key ghi "Mã kích hoạt"; đều chạm để chép', async () => {
  let r = await deliver(700, 81, 'user@x.com|pass');
  assert.ok(/<code>user@x\.com\|pass<\/code>/.test(r.text) && /Thông tin tài khoản/.test(r.text));
  r = await deliver(700, 82, 'AAAA-BBBB');
  assert.ok(/Mã kích hoạt/.test(r.text) && /<code>AAAA-BBBB<\/code>/.test(r.text));
});

test('khách tiếng Trung nhận tiêu đề tiếng Trung; /donhang xem lại cũng chạm để chép', async () => {
  i18n.setLang(701, 'zh');
  const r = await deliver(701, 80, LINK + '2');
  assert.ok(/升级链接/.test(r.text), r.text);
  const h = { actions: [] };
  require('../src/commands/donhang')(new Proxy({}, {
    get: (t, p) => (p === 'action' ? (pt, fn) => h.actions.push({ pt, fn }) : () => {}),
  }));
  const replies = [];
  const a = h.actions.find((x) => String(x.pt) === String(/^myorder_(\d+)$/));
  await a.fn({ from: { id: 701 }, chat: { type: 'private' }, match: [null, String(r.id)], answerCbQuery: async () => {},
    reply: async (t) => replies.push(t), replyWithHTML: async (t) => replies.push(t) });
  assert.ok(replies[0].includes('<code>https://one.google.com/offer/ABC?g1=x&amp;utm=y2</code>'));
});

test('CMS: loại sản phẩm hiện tên dễ hiểu', async () => {
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  const cms = await startTestCms({ bot });
  const owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  const f = await owner.get('/products/80/edit');
  assert.ok(/Link nâng cấp \(khách chép link/.test(f.text) && /value="Link" selected/.test(f.text));
  await cms.close();
});
