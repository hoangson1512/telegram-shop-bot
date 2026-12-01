const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-ord-'));
process.env.DB_PATH = path.join(tmp, 'ord.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const orderService = require('../src/services/orderService');
const productService = require('../src/services/productService');
const staffService = require('../src/services/staffService');
const { toCsv } = require('../src/cms/csv');
const { startTestCms } = require('./helpers/cmsClient');

const PASS = 'MatKhau-Rat-Dai-1';
const sent = [];
const bot = { telegram: { sendMessage: async (chatId, text) => { sent.push({ chatId, text }); } } };
let cms, owner, staff, staff2, nv, seq = 0;
const CUS = 5000000001, CUS2 = 5000000002;

const newOrder = (uid = CUS, pid = 1, price = 8000) => orderService.create(uid, pid, 1, price, 'PAYO' + String(++seq).padStart(5, '0'));
const addStock = (pid, n) => { for (let i = 0; i < n; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, `acc${pid}-${seq}-${i}|pw`); };
const toCustomer = (id) => sent.filter((s) => s.chatId === id);

test.before(async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name, username) VALUES (?, 'Lan', 'lan'), (?, '<b>Hacker</b>', 'hk')").run(CUS, CUS2);
  staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
  nv = staffService.create({ username: 'nhanvien', password: PASS, role: 'staff' });
  staffService.create({ username: 'nhanvien2', password: PASS, role: 'staff' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', PASS);
  staff = cms.newClient(); await staff.login('nhanvien', PASS);
  staff2 = cms.newClient(); await staff2.login('nhanvien2', PASS);
});
test.after(async () => { await cms.close(); });

test('nhân viên xác nhận đơn trên CMS → bot gửi hàng thật cho khách, ghi người xử lý', async () => {
  addStock(1, 2);
  const o = newOrder();
  sent.length = 0;
  await staff.get('/orders');
  const r = await staff.post(`/orders/${o.id}/confirm`, {});
  assert.strictEqual(r.status, 302);
  const after = orderService.getById(o.id);
  assert.strictEqual(after.status, 'delivered');
  assert.strictEqual(after.handled_by, nv.id);
  assert.strictEqual(toCustomer(CUS).length, 2, 'tin "mua thành công" + tin tài khoản');
  assert.ok(toCustomer(CUS)[1].text.includes('acc1-'));
  const page = await staff.get(r.location);
  assert.ok(page.text.includes('Đã giao hàng'));
});

test('hai người bấm xác nhận cùng lúc → chỉ giao một lần, người sau thấy "đã xử lý"', async () => {
  addStock(1, 3);
  const o = newOrder();
  sent.length = 0;
  await owner.get('/orders'); await staff.get('/orders');
  const [a, b] = await Promise.all([owner.post(`/orders/${o.id}/confirm`, {}), staff.post(`/orders/${o.id}/confirm`, {})]);
  for (const x of [a, b]) assert.strictEqual(x.status, 302, `trạng thái ${x.status}: ${x.text.replace(/\s+/g, ' ').slice(0, 400)}`);
  assert.strictEqual(toCustomer(CUS).length, 2, 'chỉ một lần giao (2 tin)');
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM stock WHERE order_id = ?').get(o.id).c, 1);
  const pages = [await owner.get(a.location), await staff.get(b.location)].map((p) => p.text);
  assert.ok(pages.some((t) => t.includes('đã được xử lý')));
});

test('không đủ hàng → báo lỗi rõ ràng, đơn vẫn chờ', async () => {
  const o = newOrder(CUS, 5, 15000);
  await owner.get('/orders');
  const r = await owner.post(`/orders/${o.id}/confirm`, {});
  const page = await owner.get(r.location);
  assert.ok(page.text.includes('Không đủ hàng'));
  assert.strictEqual(orderService.getById(o.id).status, 'pending');
});

test('gửi lại hàng: đúng tài khoản đã giao; đơn chưa giao thì không gửi lại được', async () => {
  addStock(1, 1);
  const o = newOrder();
  await owner.get('/orders');
  await owner.post(`/orders/${o.id}/confirm`, {});
  const accounts = productService.getOrderAccounts(o.id);
  sent.length = 0;
  const r = await owner.post(`/orders/${o.id}/resend`, {});
  assert.strictEqual(r.status, 302);
  assert.ok(toCustomer(CUS)[1].text.includes(accounts[0]));
  const pending = newOrder();
  sent.length = 0;
  await owner.post(`/orders/${pending.id}/resend`, {});
  assert.strictEqual(sent.length, 0);
});

test('hủy: chỉ đơn đang chờ; khách được báo', async () => {
  const o = newOrder();
  sent.length = 0;
  await owner.get('/orders');
  await owner.post(`/orders/${o.id}/cancel`, {});
  assert.strictEqual(orderService.getById(o.id).status, 'cancelled');
  assert.ok(toCustomer(CUS).some((m) => m.text.includes('hủy')));
  const delivered = db.prepare("SELECT id FROM orders WHERE status = 'delivered' LIMIT 1").get();
  await owner.post(`/orders/${delivered.id}/cancel`, {});
  assert.strictEqual(orderService.getById(delivered.id).status, 'delivered');
});

test('nhân viên chỉ thấy đơn cần xử lý và đơn mình đã giao', async () => {
  const mine = db.prepare('SELECT id FROM orders WHERE handled_by = ? LIMIT 1').get(nv.id).id;
  const list2 = await staff2.get('/orders?status=all');
  assert.ok(!list2.text.includes(`href="/orders/${mine}"`), 'nhân viên khác không thấy đơn đã giao của người khác');
  assert.strictEqual((await staff2.get(`/orders/${mine}`)).status, 403);
  assert.strictEqual((await staff2.post(`/orders/${mine}/resend`, {})).status, 403);
  const list1 = await staff.get('/orders?status=all');
  assert.ok(list1.text.includes(`href="/orders/${mine}"`));
  const pend = newOrder();
  assert.ok((await staff2.get('/orders')).text.includes(`href="/orders/${pend.id}"`), 'đơn chờ thì nhân viên nào cũng thấy');
});

test('tìm theo ID khách, lọc theo trạng thái; tên khách lạ được escape', async () => {
  newOrder(CUS2);
  const r = await owner.get(`/orders?status=all&q=${CUS2}`);
  assert.ok(r.text.includes(String(CUS2)));
  assert.ok(!r.text.includes(`>${CUS}<`));
  assert.ok(!r.text.includes('<b>Hacker</b>') && r.text.includes('&lt;b&gt;Hacker'));
  const p = await owner.get('/orders?status=cancelled');
  assert.ok(p.text.includes('Đã hủy'));
});

test('toCsv: có BOM, vô hiệu hóa công thức, thoát dấu phẩy/ngoặc kép/xuống dòng', () => {
  const csv = toCsv([{ a: '=1+1', b: 'x,"y"\nz', c: 60000, d: '@cmd', e: '-2+3', f: null }],
    ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => ({ key: k, label: k.toUpperCase() })));
  assert.ok(csv.startsWith('﻿A,B,C,D,E,F\r\n'));
  assert.ok(csv.includes(`"'=1+1"`) || csv.includes(`'=1+1`));
  assert.ok(csv.includes('"x,""y""\nz"'));
  assert.ok(csv.includes(',60000,'));
  assert.ok(csv.includes(`'@cmd`) && csv.includes(`'-2+3`));
});

test('xuất CSV: chủ shop tải được (có ID khách), nhân viên bị chặn', async () => {
  const r = await owner.get('/orders/export.csv?status=all');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.headers.get('content-disposition'), /attachment/);
  assert.ok(r.text.includes('ID khách') && r.text.includes(String(CUS)));
  assert.ok(!r.text.includes('acc1-'), 'CSV không chứa tài khoản hàng');
  assert.strictEqual((await staff.get('/orders/export.csv')).status, 403);
});

test('hai nhân viên nhận cùng việc: chỉ một người thắng và người còn lại không xử lý thay', async () => {
  const o = newOrder();
  orderService.markPaid(o.id);
  const claimId = db.prepare("INSERT INTO warranty_claims(order_id,user_id,product_id,reason) VALUES(?,?,1,'other')").run(o.id,CUS).lastInsertRowid;
  for (const [url, row, page, action] of [
    [`/orders/${o.id}`, () => orderService.getById(o.id).handled_by, `/orders/${o.id}`, 'confirm'],
    [`/warranty/${claimId}`, () => db.prepare('SELECT staff_id FROM warranty_claims WHERE id=?').get(claimId).staff_id, '/warranty', 'reject'],
  ]) {
    await Promise.all([staff.get(page),staff2.get(page)]);
    const replies = await Promise.all([staff,staff2].map(c => c.post(url+'/claim',{})));
    assert.equal(replies.filter(r=>r.location?.endsWith('msg=claimed')).length,1);
    const winner = row();
    const loser = winner === nv.id ? staff2 : staff;
    const view = await loser.get(page);
    assert.ok(view.text.includes(winner === nv.id ? 'nhanvien' : 'nhanvien2'));
    assert.ok(!view.text.includes('action="'+url+'/claim"'));
    await loser.post(url+'/'+action,{response:'Test'});
    assert.equal(row(),winner);
    assert.equal(orderService.getById(o.id).status,'paid');
    assert.equal(db.prepare('SELECT status FROM warranty_claims WHERE id=?').get(claimId).status,'open');
  }
});
