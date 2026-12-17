// Đặt trước khi hết hàng (trả bằng ví, nạp tối thiểu), tự giao khi nhập hàng / nguồn có hàng, khách hủy → hoàn ví
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-pre-'));
process.env.DB_PATH = path.join(tmp, 'pre.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';
process.env.SEED_SAMPLE = '0';
process.env.BOT_ENV_FILE = path.join(tmp, 'fake.env');
process.env.BACKUP_DIR = tmp;
process.env.CMS_PORT = '43100';
process.env.BOT_LOCK_PORT = '43101';
fs.writeFileSync(process.env.BOT_ENV_FILE, 'GMAIL_USER=\nGMAIL_APP_PASSWORD=\n');

const db = require('../src/database');
const settings = require('../src/services/settingsService');
const wallet = require('../src/services/walletService');
const preorder = require('../src/services/preorderService');
const productService = require('../src/services/productService');
const staffService = require('../src/services/staffService');
const { productListKeyboard } = require('../src/utils/keyboard');
const { startTestCms } = require('./helpers/cmsClient');

const sent = [];
const telegram = { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } };
const toUser = (id) => sent.filter((s) => s.id === id).map((s) => s.text).join('\n');

function fakeBot() {
  const h = { actions: [], commands: {} };
  const b = new Proxy({ telegram }, {
    get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => h.actions.push({ pattern: pt, fn })
      : p === 'command' ? (n, fn) => { for (const x of [].concat(n)) h.commands[x] = fn; } : () => {}),
  });
  for (const f of ['../src/commands/nap', '../src/handlers/productSelect', '../src/handlers/quantitySelect', '../src/handlers/preorder']) require(f)(b);
  h.bot = b;
  return h;
}
const H = fakeBot();

const ctxFor = (id, extra = {}) => {
  const log = { replies: [], answers: [], photos: [] };
  const push = async (t, e) => { log.replies.push({ t, e }); };
  return {
    log, telegram, from: { id, first_name: 'Khach' }, chat: { type: 'private', id },
    reply: push, replyWithHTML: push, replyWithPhoto: async (p, o) => log.photos.push({ p, o }),
    answerCbQuery: async (t) => log.answers.push(t), editMessageReplyMarkup: async () => {}, editMessageText: async () => {},
    ...extra,
  };
};
async function press(data, id, session) {
  const ctx = ctxFor(id, { callbackQuery: { data }, ...(session ? { session } : {}) });
  for (const a of H.actions) {
    const m = typeof a.pattern === 'string' ? (a.pattern === data ? [data] : null) : data.match(a.pattern);
    if (m) { ctx.match = m; await a.fn(ctx); return ctx; }
  }
  throw new Error('không có nút ' + data);
}
const all = (ctx) => [...ctx.log.replies.map((r) => r.t), ...ctx.log.answers, ...ctx.log.photos.map((p) => p.o.caption)].join('\n');
const buttons = (ctx) => JSON.stringify(ctx.log.replies.map((r) => r.e));

let pid;
test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (500, 'A'), (501, 'B'), (502, 'C')").run();
  pid = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('ChatGPT Plus', 60000, 1)").run().lastInsertRowid;
});

test('mặc định: nạp ví tối thiểu 50.000đ; /nap 20000 bị từ chối, /nap 50000 ra QR', async () => {
  assert.strictEqual(wallet.minTopup(), 50000);
  assert.throws(() => wallet.createTopup(500, 20000), /50\.000đ/);
  let ctx = ctxFor(500, { message: { text: '/nap 20000' } });
  await H.commands.nap(ctx);
  assert.strictEqual(ctx.log.photos.length, 0);
  assert.ok(/50\.000đ/.test(all(ctx)));
  ctx = ctxFor(500, { message: { text: '/nap 50000' } });
  await H.commands.nap(ctx);
  assert.strictEqual(ctx.log.photos.length, 1);
});

test('sản phẩm hết hàng: danh sách ghi "đặt trước", bấm vào thấy chọn số lượng đặt trước', async () => {
  const kb = JSON.stringify(productListKeyboard(productService.getForBot()));
  assert.ok(/đặt trước/.test(kb), kb);
  const ctx = await press('product_' + pid, 500);
  assert.ok(/ĐẶT TRƯỚC/.test(all(ctx)) && /50\.000đ/.test(all(ctx)));
  assert.ok(buttons(ctx).includes(`preq_${pid}_1`));
  assert.ok(buttons(ctx).includes(`preqty_${pid}`));
});

test('ví chưa đủ: báo cần nạp thêm (ít nhất mức tối thiểu) kèm nút nạp; không tạo đơn, không trừ ví', async () => {
  wallet.credit(500, 20000, 'adjust', { ref: 'seed-500', note: 'test' });
  const ctx = await press(`preq_${pid}_1`, 500);
  assert.ok(/còn <b>20\.000đ<\/b>, cần <b>60\.000đ<\/b>/.test(all(ctx)), all(ctx));
  assert.ok(buttons(ctx).includes('nap_50000'), 'thiếu 40.000 → nạp tối thiểu 50.000');
  const ok = await press(`preok_${pid}_1`, 500);
  assert.ok(/không đủ|còn/.test(all(ok)));
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM orders WHERE user_id = 500').get().c, 0);
  assert.strictEqual(wallet.getBalance(500), 20000);
  const nap = await press('nap_50000', 500);
  assert.strictEqual(nap.log.photos.length, 1, 'nút nạp ra QR');
});

test('đủ tiền: đặt trước trừ ví 1 lần, đơn "đã trả tiền", có thứ tự chờ; báo chủ shop', async () => {
  wallet.credit(500, 100000, 'adjust', { ref: 'seed-500b', note: 'test' });
  wallet.credit(501, 200000, 'adjust', { ref: 'seed-501', note: 'test' });
  const c = await press(`preq_${pid}_1`, 500);
  assert.ok(buttons(c).includes(`preok_${pid}_1`));
  sent.length = 0;
  const a = await press(`preok_${pid}_1`, 500);
  assert.ok(/ĐÃ ĐẶT TRƯỚC/.test(all(a)) && /Thứ tự chờ: <b>1<\/b>/.test(all(a)), all(a));
  assert.strictEqual(wallet.getBalance(500), 60000);
  const b = await press(`preok_${pid}_2`, 501);
  assert.ok(/Thứ tự chờ: <b>2<\/b>/.test(all(b)));
  assert.strictEqual(wallet.getBalance(501), 80000);
  const rows = db.prepare("SELECT * FROM orders WHERE preorder = 1 AND status = 'paid' ORDER BY id").all();
  assert.deepStrictEqual(rows.map((r) => [r.user_id, r.quantity, r.total_price]), [[500, 1, 60000], [501, 2, 120000]]);
  assert.ok(sent.some((s) => s.id === 111 && /ĐẶT TRƯỚC/.test(s.text)), 'báo chủ shop');
});

test('nhập hàng trên trang quản lý: bot tự giao đơn đặt trước, ai trước giao trước', async () => {
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  const cms = await startTestCms({ bot: { telegram } });
  try {
    const owner = cms.newClient();
    await owner.login('chushop', 'MatKhau-Rat-Dai-1');
    await owner.get(`/products/${pid}/stock`);
    sent.length = 0;
    // chỉ đủ cho người thứ nhất (cần 1) — người thứ hai cần 2 nên còn chờ
    let r = await owner.post(`/products/${pid}/stock`, { lines: 'acc-1' });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(db.prepare("SELECT status FROM orders WHERE user_id = 500 AND preorder = 1").get().status, 'delivered');
    assert.strictEqual(db.prepare("SELECT status FROM orders WHERE user_id = 501 AND preorder = 1").get().status, 'paid');
    assert.ok(/acc-1/.test(toUser(500)));
    r = await owner.post(`/products/${pid}/stock`, { lines: 'acc-2\nacc-3' });
    assert.strictEqual(db.prepare("SELECT status FROM orders WHERE user_id = 501 AND preorder = 1").get().status, 'delivered');
    // trang đơn hiện nhãn đặt trước
    const oid = db.prepare("SELECT id FROM orders WHERE user_id = 501").get().id;
    assert.ok(/Đặt trước/.test((await owner.get('/orders/' + oid)).text));
  } finally { await cms.close(); }
});

test('khách hủy đặt trước: hoàn đủ vào ví 1 lần; đơn đã giao thì không hủy được', async () => {
  db.prepare('DELETE FROM stock WHERE product_id = ? AND is_sold = 0').run(pid);
  wallet.credit(502, 60000, 'adjust', { ref: 'seed-502', note: 'test' });
  await press(`preok_${pid}_1`, 502);
  const o = db.prepare("SELECT id FROM orders WHERE user_id = 502 AND status = 'paid'").get();
  assert.strictEqual(wallet.getBalance(502), 0);
  const c1 = await press('precancel_' + o.id, 502);
  assert.ok(/Đã hủy đặt trước/.test(all(c1)));
  assert.strictEqual(wallet.getBalance(502), 60000);
  await press('precancel_' + o.id, 502);
  assert.strictEqual(wallet.getBalance(502), 60000, 'bấm lại không hoàn 2 lần');
  // người khác không hủy được đơn của mình; đơn đã giao không hủy được
  const delivered = db.prepare("SELECT id FROM orders WHERE user_id = 500 AND status = 'delivered'").get();
  const bad = await press('precancel_' + delivered.id, 500);
  assert.ok(/không hủy được/.test(all(bad)));
  assert.strictEqual(preorder.cancel(501, o.id).ok, false);
});

test('còn hàng thì không đặt trước (mua bình thường); tắt đặt trước thì báo hết hàng như cũ', async () => {
  db.prepare("INSERT INTO stock (product_id, data) VALUES (?, 'acc-9')").run(pid);
  assert.strictEqual(preorder.place(500, productService.getById(pid), 1).code, 'in_stock');
  db.prepare('DELETE FROM stock WHERE product_id = ? AND is_sold = 0').run(pid);
  settings.set('preorder_enabled', '0');
  const ctx = await press('product_' + pid, 500);
  assert.ok(/hết hàng/.test(all(ctx)) && !/ĐẶT TRƯỚC/.test(all(ctx)));
  assert.strictEqual(preorder.place(500, productService.getById(pid), 1).code, 'off');
  settings.set('preorder_enabled', '1');
});

test('giới hạn 5 đơn đặt trước đang chờ mỗi khách', async () => {
  wallet.credit(503, 1000000, 'adjust', { ref: 'seed-503', note: 'test' });
  const p = productService.getById(pid);
  for (let i = 0; i < preorder.MAX_OPEN_PER_USER; i++) assert.ok(preorder.place(503, p, 1).ok);
  assert.strictEqual(preorder.place(503, p, 1).code, 'too_many');
});

test('nguồn sỉ có hàng lại: bot tự mua & giao đơn đặt trước (đơn chưa thử mua)', async () => {
  const supplierService = require('../src/services/supplierService');
  const sid = db.prepare(`INSERT INTO suppliers (name, base_url, api_key, active, config) VALUES ('Nguon', 'https://nguon.test', 'k', 1, '{}')`).run().lastInsertRowid;
  const sp = db.prepare(`INSERT INTO products (name, price, is_active, supplier_id, supplier_item_id, supplier_price, supplier_stock)
    VALUES ('Gemini', 80000, 1, ?, 'g1', 60000, 0)`).run(sid).lastInsertRowid;
  wallet.credit(504, 80000, 'adjust', { ref: 'seed-504', note: 'test' });
  const r = preorder.place(504, productService.getById(sp), 1);
  assert.ok(r.ok);
  // nguồn chưa có hàng → không mua
  const fulfill = require('../src/services/supplierFulfill');
  const orig = fulfill.deliver;
  const calls = [];
  fulfill.deliver = async (bot, id) => { calls.push(id); db.prepare("UPDATE orders SET status = 'delivered', supplier_status = 'bought' WHERE id = ?").run(id); return { success: true }; };
  try {
    assert.strictEqual(await preorder.deliverSupplierWaiting({ telegram }), 0);
    db.prepare('UPDATE products SET supplier_stock = 5 WHERE id = ?').run(sp);
    assert.strictEqual(await preorder.deliverSupplierWaiting({ telegram }), 1);
    assert.deepStrictEqual(calls, [r.order.id]);
    assert.strictEqual(await preorder.deliverSupplierWaiting({ telegram }), 0, 'không mua lại lần 2');
  } finally { fulfill.deliver = orig; }
  assert.ok(supplierService);
});

test('trang Cài đặt: bật/tắt đặt trước + đổi mức nạp tối thiểu (sai thì báo lỗi)', async () => {
  const cms = await startTestCms({ bot: { telegram } });
  try {
    const owner = cms.newClient();
    await owner.login('chushop', 'MatKhau-Rat-Dai-1');
    const page = await owner.get('/settings');
    assert.ok(/ĐẶT TRƯỚC/.test(page.text) && /name="min_topup"[^>]*value="50000"/.test(page.text));
    const base = { notify_new_order: '1', email_poll_seconds: '30', preorder_present: '1' };
    let r = await owner.post('/settings/bot-options', { ...base, min_topup: '100.000' });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(wallet.minTopup(), 100000);
    assert.strictEqual(preorder.enabled(), false, 'bỏ tích = tắt');
    r = await owner.post('/settings/bot-options', { ...base, preorder_enabled: '1', min_topup: '500' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(wallet.minTopup(), 100000);
    r = await owner.post('/settings/bot-options', { ...base, preorder_enabled: '1', min_topup: '50000' });
    assert.strictEqual(preorder.enabled(), true);
    assert.strictEqual(wallet.minTopup(), 50000);
  } finally { await cms.close(); }
});

test('khách 中文 không đi vào đặt trước bằng số dư', async () => {
  db.prepare("INSERT INTO users (telegram_id, full_name, language) VALUES (900, 'Li', 'zh')").run();
  const ctx = await press('product_' + pid, 900);
  assert.ok(/USDT/.test(all(ctx)) && !/preok_/.test(all(ctx)), all(ctx));
});


test('nhập số lượng đặt trước: kiểm tra số, hiện tổng tiền, chỉ trừ ví khi xác nhận', async () => {
  settings.set('preorder_enabled', '1');
  const productId = Number(db.prepare("INSERT INTO products(name,price,is_active) VALUES('Nhập số lượng giả',60000,1)").run().lastInsertRowid);
  wallet.credit(6100, 1000000, 'adjust', { ref: 'custom-quantity-seed', note: 'fake' });
  const session = {};
  const input = require('../src/handlers/preorder').quantityInput;
  const count = () => db.prepare('SELECT COUNT(*) n FROM orders WHERE user_id=6100').get().n;
  const startCount = count();
  const prompt = await press(`preqty_${productId}`, 6100, session);
  assert.ok(all(prompt).includes('1 đến 10'));
  for (const text of ['0', '-1', '11', '1.5', 'abc', '999999999999999999999']) {
    const ctx = ctxFor(6100, { session, message: { text } });
    await input(ctx, () => assert.fail('số sai phải được giải thích'));
    assert.ok(all(ctx).includes('1 đến 10'));
    assert.ok(session.preorderQuantity);
  }
  const confirm = ctxFor(6100, { session, message: { text: '7' } });
  await input(confirm, () => assert.fail('phải hiện xác nhận'));
  assert.ok(buttons(confirm).includes(`preok_${productId}_7`));
  assert.ok(all(confirm).includes('420.000đ'));
  assert.strictEqual(count(), startCount);
  assert.strictEqual(wallet.getBalance(6100), 1000000);
  let nextCalls = 0;
  await input(ctxFor(6100, { session, message: { text: '7' } }), () => nextCalls++);
  assert.strictEqual(nextCalls, 1, 'tin nhắn lặp không tạo thêm xác nhận');
  await press(`preok_${productId}_7`, 6100);
  assert.strictEqual(count(), startCount + 1);
  assert.strictEqual(wallet.getBalance(6100), 580000);
  const order = db.prepare('SELECT quantity,total_price FROM orders WHERE user_id=6100 ORDER BY id DESC LIMIT 1').get();
  assert.deepStrictEqual(order, { quantity: 7, total_price: 420000 });
});

test('bỏ nhập khi hủy/đổi màn/lệnh khác/hết hạn; kiểm tra lại sản phẩm khi nhập xong', async () => {
  const productId = Number(db.prepare("INSERT INTO products(name,price,is_active) VALUES('Sản phẩm nhập thay đổi',10000,1)").run().lastInsertRowid);
  const input = require('../src/handlers/preorder').quantityInput;
  for (const extra of [{ callbackQuery: { data: 'refresh_products' } }, { message: { text: '/start' } }, { message: { text: '2' }, expired: true }]) {
    const session = { preorderQuantity: { productId, expiresAt: extra.expired ? 1 : Date.now() + 60000 } };
    let next = false;
    await input(ctxFor(6100, { session, ...extra }), () => { next = true; });
    assert.ok(next);
    assert.strictEqual(session.preorderQuantity, undefined);
  }
  const session = {};
  await press(`preqty_${productId}`, 6100, session);
  db.prepare('UPDATE products SET is_active=0 WHERE id=?').run(productId);
  const ctx = ctxFor(6100, { session, message: { text: '2' } });
  await input(ctx, () => assert.fail());
  assert.ok(!buttons(ctx).includes('preok_'));
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM orders WHERE product_id=?').get(productId).n, 0);
});

test('đặt trước tiếng Trung trừ ví đúng giá riêng, đổi giá sau đó hoàn đúng tiền đã trả', () => {
  settings.set('preorder_enabled','1'); settings.set('usd_rate','27000');
  const pid = db.prepare("INSERT INTO products(name,price,price_usdt_zh,is_active) VALUES('Đặt trước giá riêng',30000,150,1)").run().lastInsertRowid;
  wallet.credit(888123,200000,'adjust',{ref:'custom-price-seed',note:'fake'});
  const r = preorder.place(888123,productService.getById(pid),2,'zh');
  assert.strictEqual(r.ok,true);
  assert.strictEqual(r.order.total_price,81000);
  assert.strictEqual(wallet.getBalance(888123),119000);
  db.prepare('UPDATE products SET price_usdt_zh=300 WHERE id=?').run(pid);
  settings.set('usd_rate','30000');
  assert.strictEqual(preorder.cancel(888123,r.order.id).ok,true);
  assert.strictEqual(wallet.getBalance(888123),200000);
});

test('Mua hàng còn kho: nhập trên 10, kiểm tra lại kho và dùng lại đơn chờ', async t => {
  const id = db.prepare("INSERT INTO products(name,price,price_usdt_zh,is_active,sheet_stock) VALUES('Test',10000,150,1,15)").run().lastInsertRowid;
  const session = {};
  const input = require('../src/handlers/quantitySelect').quantityInput;
  async function type(text, user = 500) {
    const ctx = ctxFor(user, { session, message: { text } });
    await input(ctx, () => assert.fail('Không nhận số lượng'));
    return ctx;
  }
  const orders = () => db.prepare('SELECT quantity,total_price FROM orders WHERE product_id=?').all(id);
  assert.ok(buttons(await press('product_' + id, 500)).includes('buyamount_' + id));
  await press('buyamount_' + id, 500, session);
  for (const text of ['0','-1','1.5','abc','16']) assert.match(all(await type(text)), /đến 15/);
  const preview = await type('15');
  assert.match(all(preview), /150.000/);
  const action = 'qty_' + id + '_15';
  assert.ok(buttons(preview).includes(action));
  assert.deepEqual(orders(), []);
  db.prepare('UPDATE products SET sheet_stock=11 WHERE id=?').run(id);
  assert.match(all(await press(action,500)), /còn 11/);
  assert.match(all(await press('bank_' + id + '_15_0',500)), /còn 11/);
  assert.deepEqual(orders(), []);
  await press('buyamount_' + id,900,session);
  assert.match(all(await type('11',900)), /16.50 USDT/);
  await press('buyamount_' + id,500,session);
  await type('11');
  t.mock.method(require('../src/services/paymentService'),'generateQRImage',async () => Buffer.from('fake'));
  for (let i=0;i<2;i++) await press('qty_' + id + '_11',500);
  assert.deepEqual(orders(), [{quantity:11,total_price:110000}]);
  await press('buyamount_' + id,500,session);
  db.prepare('UPDATE products SET sheet_stock=0 WHERE id=?').run(id);
  await type('1');
  assert.ok(!session.buyQuantity);
  assert.equal(orders().length,1);
});

test('Giao tay: đủ số lượng, lưu đồng bộ, chặn giao lại và đơn hoàn tiền', () => {
  const orders=require('../src/services/orderService');
  const id=db.prepare("INSERT INTO products(name,price,is_active,sheet_stock) VALUES('Fake manual',10000,1,10)").run().lastInsertRowid;
  const o=orders.create(500,id,2,20000,'FAKE-MANUAL-1');
  orders.markPaid(o.id);
  assert.equal(orders.manualDeliver(o.id,['one']).success,false);
  assert.equal(orders.getById(o.id).status,'paid');
  db.exec("CREATE TEMP TRIGGER fake_manual_failure BEFORE INSERT ON stock BEGIN SELECT RAISE(ABORT,'fake storage failure'); END");
  assert.throws(()=>orders.manualDeliver(o.id,['one','two']),/fake storage/);
  assert.equal(orders.getById(o.id).status,'paid');
  assert.equal(productService.getById(id).sheet_stock,10);
  db.exec('DROP TRIGGER fake_manual_failure');
  assert.equal(orders.manualDeliver(o.id,['one','two']).success,true);
  assert.equal(productService.getById(id).sheet_stock,8);
  assert.equal(orders.manualDeliver(o.id,['three','four']).success,false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM stock WHERE order_id=?').get(o.id).n,2);
  const refunded=orders.create(500,id,1,10000,'FAKE-MANUAL-2');
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(refunded.id);
  assert.equal(orders.manualDeliver(refunded.id,['no']).success,false);
  assert.equal(orders.getById(refunded.id).status,'refunded');
});
