const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-bulk-prices-'));
process.env.DB_PATH = path.join(tmp, 'fake.db');
process.env.BOT_TOKEN = 'fake';
process.env.ADMIN_ID = '111';
const db = require('../src/database');
const prices = require('../src/services/bulkPriceService');
const products = require('../src/services/productService');
const sup = require('../src/services/supplierService');
const orders = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');
const PASS = 'Fake-Test-Password-123';
let cms, owner, staff, secondOwner, local, local2, source, supplier, orderSnapshots;
const catalog = [{ id: 'FAKE-A', name: 'Fake source item', price: 50000, stock: 4 }];
sup.setFetch(async url => ({ ok: true, status: 200, text: async () => JSON.stringify(
    new URL(url).pathname === '/api/products' ? { success: true, data: catalog } : { balance: 900000 }
) }));
const get = id => db.prepare('SELECT * FROM products WHERE id=?').get(id);
const ticketOf = r => {
    assert.equal(r.status, 200, r.text);
    const match = r.text.match(/name="ticket" value="([^"]+)"/);
    assert.ok(match, r.text);
    return match[1];
};
const preview = (ids, options = {}) => prices.preview(ids, { mode: 'manual', operation: 'set', value: '70000', ...options });

test.before(async () => {
    local = products.createFromCms({ name: '<Fake local>', price: '10001', is_active: '1' }, null);
    local2 = products.createFromCms({ name: 'Fake local 2', price: '20000', is_active: '1' }, null);
    supplier = sup.save({ name: 'Fake source', base_url: 'https://fake.test', api_key: 'fake', markup: '20', active: '1' }, null);
    await sup.sync(supplier.id);
    source = await sup.linkProduct({ supplierId: supplier.id, itemId: 'FAKE-A' }, null);
    db.prepare('UPDATE products SET price_usdt_zh=399 WHERE id=?').run(source);
    db.prepare("INSERT INTO users (telegram_id,full_name) VALUES (111,'Fake buyer')").run();
    orders.create(111, source, 1, 60000, 'FAKEBANK');
    const usdt = orders.create(111, source, 1, 60000, 'FAKEUSDT');
    db.prepare("UPDATE orders SET pay_method='usdt',usdt_amount=2230000 WHERE id=?").run(usdt.id);
    orderSnapshots = db.prepare('SELECT * FROM orders ORDER BY id').all();
    staffService.create({ username: 'owner', password: PASS, role: 'owner' });
    staffService.create({ username: 'staff', password: PASS, role: 'staff' });
    cms = await startTestCms();
    owner = cms.newClient(); await owner.login('owner', PASS);
    secondOwner = cms.newClient(); await secondOwner.login('owner', PASS);
    await secondOwner.get('/products');
    staff = cms.newClient(); await staff.login('staff', PASS);
});
test.after(async () => { await cms.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('xem trước không ghi dữ liệu, đúng sản phẩm chọn, giữ giá TQ và đơn chờ', () => {
    const before = get(source), other = get(local2);
    const draft = preview([source, local, source], { operation: 'add', value: '5.000' });
    assert.equal(draft.rows.length, 2);
    assert.equal(draft.rows.find(x => x.id === source).newPrice, 65000);
    assert.deepEqual(get(source), before);
    assert.equal(prices.apply(draft, null), 2);
    assert.equal(get(source).price, 65000);
    assert.equal(get(source).source_price_mode, 'manual');
    assert.equal(get(source).price_usdt_zh, 399);
    assert.equal(get(source).supplier_item_id, 'FAKE-A');
    assert.deepEqual(get(local2), other);
    assert.deepEqual(db.prepare('SELECT * FROM orders ORDER BY id').all(), orderSnapshots);
});

test('công thức số tiền, %, làm tròn đến đồng và chuyển sang tự đặt giữ giá', () => {
    db.prepare('UPDATE products SET price=10001 WHERE id=?').run(local);
    const next = (operation, value) => preview([local], { operation, value }).rows[0].newPrice;
    assert.equal(next('keep', ''), 10001);
    assert.equal(next('set', '60.000'), 60000);
    assert.equal(next('subtract', '1'), 10000);
    assert.equal(next('add_percent', '2,50'), 10251);
    assert.equal(next('subtract_percent', '2.50'), 9751);
    assert.equal(next('subtract_percent', '100'), 0);
    db.prepare('UPDATE products SET price=1 WHERE id=?').run(local);
    assert.equal(next('add_percent', '50'), 2);
});

test('chặn input sai, thiếu chọn, mã không tồn tại và giá ngoài giới hạn trước khi ghi', () => {
    const snapshot = get(local);
    for (const ids of [[], ['1oops'], ['0'], ['1 OR 1=1'], Array(1001).fill(local)]) assert.throws(() => preview(ids));
    for (const options of [
        { mode: 'bad' }, { operation: 'bad' }, { value: '-1' }, { value: '1e6' },
        { value: '1000000001' }, { operation: 'subtract', value: '2' },
        { operation: 'add_percent', value: '0.001' }, { operation: 'subtract_percent', value: '100.01' },
    ]) assert.throws(() => preview([local], options));
    assert.throws(() => preview([999999]), /không còn tồn tại/);
    assert.throws(() => preview([local, source], { mode: 'auto' }), /không nối nguồn/);
    assert.deepEqual(get(local), snapshot);
});

test('đồng bộ giữ giá tự đặt; tự động tính lại đúng nguồn chính và dự phòng', async () => {
    catalog[0].price = 55000;
    await sup.sync(supplier.id);
    assert.equal(get(source).price, 65000);
    let draft = preview([source], { mode: 'auto' });
    assert.equal(draft.rows[0].newPrice, 66000);
    prices.apply(draft, null);
    sup.refreshPricing(source);
    assert.equal(get(source).price, 66000);
    assert.equal(get(source).source_price_mode, 'auto');
    const backup = sup.save({ name: 'Fake backup', base_url: 'https://backup.test', api_key: 'fake', markup: '30', active: '1' }, null);
    catalog[0].price = 60000;
    await sup.sync(backup.id);
    await sup.addBackup(source, backup.id, 'FAKE-A', null);
    catalog[0].stock = 0;
    await sup.sync(supplier.id);
    // Nguồn chính hết, dùng giá nguồn dự phòng và mức tăng của nguồn được chọn.
    draft = preview([source], { mode: 'auto' });
    prices.apply(draft, null);
    const expected = get(source).price;
    sup.refreshPricing(source);
    assert.equal(get(source).price, expected);
    assert.equal(expected, 78000);
});

test('giá đổi trong lúc xem trước thì từ chối toàn bộ; lỗi ghi giữa chừng rollback', () => {
    const draft = preview([local, local2], { operation: 'add', value: '1000' });
    db.prepare('UPDATE products SET price=price+1 WHERE id=?').run(local2);
    const before = get(local);
    assert.throws(() => prices.apply(draft, null), /đã thay đổi/);
    assert.deepEqual(get(local), before);
    const fresh = preview([local, local2]);
    db.exec(`CREATE TEMP TRIGGER fake_price_failure BEFORE UPDATE OF price ON products WHEN NEW.id=${local2} BEGIN SELECT RAISE(ABORT,'fake write failure'); END;`);
    try { assert.throws(() => prices.apply(fresh, null), /fake write failure/); }
    finally { db.exec('DROP TRIGGER fake_price_failure'); }
    assert.deepEqual(get(local), before);
});

test('CMS chỉ chủ shop và có CSRF; xem trước escape tên, xác nhận một lần, không tin giá từ form', async () => {
    assert.equal((await staff.post('/products/bulk-price/start', { ids: [local] })).status, 403);
    assert.equal((await staff.post('/products/bulk-price/preview', { ids: [local], mode: 'manual', operation: 'set', value: '1' })).status, 403);
    assert.equal((await staff.post('/products/bulk-price/confirm', { ticket: 'fake', confirm: '1' })).status, 403);
    assert.equal((await owner.post('/products/bulk-price/start', { ids: [local] }, { csrf: false })).status, 403);
    const start = await owner.post('/products/bulk-price/start', { ids: [local, source] });
    assert.equal(start.status, 200);
    assert.match(start.text, /Xem trước giá cũ/);
    const before = get(local);
    const r = await owner.post('/products/bulk-price/preview', { ids: [local, source], mode: 'manual', operation: 'set', value: '99000' });
    const ticket = ticketOf(r);
    assert.match(r.text, /&lt;Fake local&gt;/);
    assert.match(r.text, /99\.000đ/);
    assert.match(r.text, /3\.99 USDT/);
    assert.deepEqual(get(local), before);
    assert.equal((await secondOwner.post('/products/bulk-price/confirm', { ticket, confirm: '1' })).status, 400);
    assert.equal((await owner.post('/products/bulk-price/confirm', { ticket })).status, 400);
    const saved = await owner.post('/products/bulk-price/confirm', { ticket, confirm: '1', price: '1', ids: [local2] });
    assert.equal(saved.status, 303);
    assert.equal(get(local).price, 99000);
    assert.equal(get(source).price, 99000);
    assert.equal((await owner.post('/products/bulk-price/confirm', { ticket, confirm: '1' })).status, 400);
    assert.equal(get(local).price, 99000);
    assert.deepEqual(db.prepare('SELECT * FROM orders ORDER BY id').all(), orderSnapshots);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='sua-gia-hang-loat'").get().n > 0, true);
});

test('CMS từ chối bản xem trước cũ, hết hạn và bản trước khi xem trước lại', async () => {
    const form = { ids: [local, local2], mode: 'manual', operation: 'add', value: '10' };
    let ticket = ticketOf(await owner.post('/products/bulk-price/preview', form));
    db.prepare('UPDATE products SET price=price+1 WHERE id=?').run(local2);
    const oldPrice = get(local).price;
    assert.equal((await owner.post('/products/bulk-price/confirm', { ticket, confirm: '1' })).status, 400);
    assert.equal(get(local).price, oldPrice);
    const second = ticketOf(await owner.post('/products/bulk-price/preview', form));
    assert.equal((await owner.post('/products/bulk-price/confirm', { ticket, confirm: '1' })).status, 400);
    ticket = second;
    const now = Date.now;
    Date.now = () => now() + 11 * 60 * 1000;
    try { assert.equal((await owner.post('/products/bulk-price/confirm', { ticket, confirm: '1' })).status, 400); }
    finally { Date.now = now; }
    assert.equal(get(local).price, oldPrice);
});
