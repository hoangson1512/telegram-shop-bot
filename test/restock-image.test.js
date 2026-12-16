// Ảnh sản phẩm + tin "hàng về" (ảnh, số vừa thêm, mô tả, nút mua) + nguồn sỉ có hàng lại cũng báo hàng về
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-rimg-'));
process.env.DB_PATH = path.join(tmp, 'rimg.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';
process.env.BOT_ENV_FILE = path.join(tmp, 'fake.env');
process.env.BACKUP_DIR = tmp;
process.env.CMS_PORT = '43100';
process.env.BOT_LOCK_PORT = '43101';
fs.writeFileSync(process.env.BOT_ENV_FILE, 'GMAIL_USER=\nGMAIL_APP_PASSWORD=\n');

const db = require('../src/database');
const settings = require('../src/services/settingsService');
const productImage = require('../src/services/productImage');
const channel = require('../src/services/channelService');
const sup = require('../src/services/supplierService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const CHANNEL = '-1009999999999';
const sent = [];
let fileSeq = 0;
const telegram = {
  sendMessage: async (id, text, extra) => { sent.push({ kind: 'text', id: String(id), text, extra }); return {}; },
  sendPhoto: async (id, photo, extra) => { sent.push({ kind: 'photo', id: String(id), photo, extra }); return { photo: [{ file_id: 'small' }, { file_id: 'FILE' + (++fileSeq) }] }; },
};
const bot = { telegram, botInfo: { username: 'pikabushop_bot' } };
let pid, cms, owner;

test.before(async () => {
  pid = db.prepare(`INSERT INTO products (name, price, is_active, type, description) VALUES ('[70K] Instagram có nút Meta One', 70000, 1, 'Account', 'Bao gói mua có tích')`).run().lastInsertRowid;
  settings.set('channel_chat', CHANNEL);
  settings.set('notify_restock', '1');
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner' });
  cms = await startTestCms({ bot });
  owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
});
test.after(async () => { await cms.close(); });

test('ảnh: chỉ nhận ảnh thật (JPG/PNG/WEBP), từ chối file giả hoặc quá lớn', () => {
  assert.ok(productImage.parseDataUrl(PNG).buf.length > 10);
  assert.throws(() => productImage.parseDataUrl('data:image/png;base64,' + Buffer.from('not a png').toString('base64')), /không phải ảnh/);
  assert.throws(() => productImage.parseDataUrl('data:text/html;base64,PGI+'), /chọn một ảnh/);
  const big = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1600 * 1024)]).toString('base64');
  assert.throws(() => productImage.parseDataUrl(big), /quá lớn/);
});

test('trang sửa sản phẩm: tải ảnh lên, xem ảnh, ảnh nhỏ ở danh sách, xóa ảnh', async () => {
  let page = (await owner.get(`/products/${pid}/edit`)).text;
  assert.ok(/Ảnh sản phẩm/.test(page) && /data-image-to="image-data"/.test(page));
  let r = await owner.post(`/products/${pid}/image`, { image_data: PNG });
  assert.ok(/msg=image_saved/.test(r.location), r.location);
  const img = await owner.get(`/products/${pid}/image`);
  assert.strictEqual(img.status, 200);
  assert.ok(/thumb-xs/.test((await owner.get('/products')).text));
  r = await owner.post(`/products/${pid}/image`, { image_data: 'data:image/png;base64,AAAA' });
  assert.ok(/imgerr=/.test(r.location));
  await owner.get(`/products/${pid}/edit`);
  r = await owner.post(`/products/${pid}/image/delete`, {});
  assert.ok(/image_removed/.test(r.location));
  assert.strictEqual(productImage.get(pid), undefined);
  await owner.get(`/products/${pid}/edit`);
  await owner.post(`/products/${pid}/image`, { image_data: PNG });
});

test('khách bấm vào sản phẩm có ảnh: bot gửi ẢNH kèm tên, mô tả, giá; lần sau dùng lại mã ảnh Telegram', async () => {
  db.prepare("INSERT INTO stock (product_id, data) VALUES (?, 'ig1|pw')").run(pid);
  const { showProduct } = require('../src/handlers/productSelect');
  const photos = [];
  const ctx = (id) => ({ from: { id }, chat: { id, type: 'private' }, reply: async () => {}, replyWithHTML: async (t) => photos.push({ text: t }),
    replyWithPhoto: async (photo, extra) => { photos.push({ photo, extra }); return { photo: [{ file_id: 'TGPHOTO1' }] }; } });
  await showProduct(ctx(500), pid);
  assert.ok(photos[0].photo && photos[0].photo.source, 'lần đầu gửi dữ liệu ảnh');
  assert.ok(/Instagram có nút Meta One/.test(photos[0].extra.caption) && /📝 Bao gói mua có tích/.test(photos[0].extra.caption));
  assert.ok(photos[0].extra.reply_markup, 'có nút chọn số lượng');
  await showProduct(ctx(501), pid);
  assert.strictEqual(photos[1].photo, 'TGPHOTO1', 'lần sau dùng mã ảnh đã nhớ');
});

test('tin "hàng về" trên kênh: ảnh + tên + mô tả + giá + "Vừa thêm: 20 tài khoản" + nút Mua ngay', async () => {
  sent.length = 0;
  db.prepare('UPDATE product_images SET tg_file_id = NULL WHERE product_id = ?').run(pid);
  assert.ok(await channel.notifyRestock(bot, pid, 20));
  const post = sent.find((s) => s.id === CHANNEL);
  assert.strictEqual(post.kind, 'photo');
  const cap = post.extra.caption;
  assert.ok(/🛍 ✨ <b>\[70K\] Instagram có nút Meta One<\/b>/.test(cap), cap);
  assert.ok(/📝 Bao gói mua có tích/.test(cap) && /💰 Giá: <b>70\.000đ<\/b>/.test(cap) && /✅ Vừa thêm: <b>20<\/b> tài khoản/.test(cap));
  assert.ok(/Bấm nút dưới đây để mua ngay/.test(cap));
  assert.ok(JSON.stringify(post.extra.reply_markup).includes('https://t.me/pikabushop_bot?start=buy_' + pid));
});

test('sản phẩm không có ảnh: đăng tin chữ cùng nội dung', async () => {
  const q = db.prepare("INSERT INTO products (name, price, is_active, type) VALUES ('Netflix', 50000, 1, 'Key')").run().lastInsertRowid;
  sent.length = 0;
  assert.ok(await channel.notifyRestock(bot, q, 5));
  const post = sent.find((s) => s.id === CHANNEL);
  assert.strictEqual(post.kind, 'text');
  assert.ok(/Vừa thêm: <b>5<\/b> mã/.test(post.text) && post.extra.parse_mode === 'HTML');
});

test('thêm hàng trên trang Kho → đăng "hàng về" với số VỪA THÊM', async () => {
  sent.length = 0;
  await owner.get(`/products/${pid}/stock`);
  await owner.post(`/products/${pid}/stock`, { lines: Array.from({ length: 20 }, (_, i) => `ig-new-${i}|pw`).join('\n') });
  const post = sent.find((s) => s.id === CHANNEL);
  assert.ok(post && /Vừa thêm: <b>20<\/b>/.test(post.extra.caption || post.text));
});

test('nguồn sỉ: báo mỗi lần tồn tăng, đúng số tăng; giữ nguyên hoặc giảm không báo', async () => {
  const shop = { stock: 0 };
  sup.setFetch(async (url) => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'g1', name: 'Gemini nguồn', price: 50000, stock: shop.stock }] }) }));
  const s = sup.save({ preset: 'custom', name: 'Nguồn', base_url: 'https://nguon.test', api_key: 'k', markup: '', active: '1',
    config: JSON.stringify({ list: { path: '/p', items: 'data' }, buy: { path: '/b', method: 'POST' } }) }, null);
  await sup.sync(s.id);
  const sp = await sup.linkProduct({ supplierId: s.id, itemId: 'g1' }, null);
  sent.length = 0;
  let r = await sup.sync(s.id);
  assert.deepStrictEqual(r.restocked, []);
  shop.stock = 7;
  r = await sup.sync(s.id);
  assert.deepStrictEqual(r.restocked, [{ productId: sp, added: 7 }]);
  await sup.afterSync(bot, r);
  const post = sent.find((x) => x.id === CHANNEL);
  assert.ok(post && /Vừa thêm: <b>7<\/b>/.test(post.text), JSON.stringify(sent));
  shop.stock = 10;
  r = await sup.sync(s.id);
  assert.deepStrictEqual(r.restocked, [{ productId: sp, added: 3 }]);
  sent.length = 0;
  await sup.afterSync(bot, r);
  assert.ok(sent.some(x => x.id === CHANNEL && /Vừa thêm: <b>3<\/b>/.test(x.text)));
  assert.deepStrictEqual((await sup.sync(s.id)).restocked, [], 'đồng bộ lại cùng tồn không báo lặp');
  shop.stock = 5;
  assert.deepStrictEqual((await sup.sync(s.id)).restocked, [], 'tồn giảm không báo');
  // Hết rồi lại có ngay vẫn báo, không bị giới hạn một giờ.
  shop.stock = 0; await sup.sync(s.id);
  shop.stock = 3; r = await sup.sync(s.id);
  sent.length = 0;
  await sup.afterSync(bot, r);
  assert.ok(sent.some((x) => x.id === CHANNEL && /Vừa thêm: <b>3<\/b>/.test(x.text)));
  db.prepare('UPDATE products SET is_active = 0 WHERE id = ?').run(sp);
  shop.stock = 8;
  assert.deepStrictEqual((await sup.sync(s.id)).restocked, [], 'món tắt bán không báo');
  db.prepare('UPDATE products SET is_active = 1 WHERE id = ?').run(sp);
  sent.length = 0;
  await sup.afterSync(bot, [{ restocked: [{ productId: sp, added: 2 }] }, { restocked: [{ productId: sp, added: 4 }] }]);
  const posts = sent.filter(x => x.id === CHANNEL);
  assert.strictEqual(posts.length, 1);
  assert.ok(/Vừa thêm: <b>6<\/b>/.test(posts[0].text), 'gộp đủ phần tăng từ nhiều nguồn');
});

test('tắt "hàng về" trong Cài đặt thì không đăng KÊNH (khách vẫn được nhắn riêng)', async () => {
  await require('../src/services/restockNotify').idle();
  settings.set('notify_restock', '0');
  sent.length = 0;
  await channel.notifyRestock(bot, pid, 3);
  await require('../src/services/restockNotify').idle();
  assert.ok(!sent.some((s) => s.id === CHANNEL));
  settings.set('notify_restock', '1');
});

test('hàng về: khách và chủ shop nhận đúng một tin; nhân viên không nhận; khách chặn bot không làm dừng', async () => {
  const rn = require('../src/services/restockNotify');
  rn.configure({ sleep: async () => {} });
  await rn.idle();
  db.prepare("INSERT OR IGNORE INTO users (telegram_id, full_name, language) VALUES (800, 'Lan', 'vi'), (801, 'Li', 'zh'), (802, 'Chan bot', 'vi'), (111, 'Chu shop', 'vi')").run();
  staffService.create({ username: 'owner2', password: 'MatKhau-Rat-Dai-1', role: 'owner', telegramId: '777' });
  staffService.create({ username: 'staff2', password: 'MatKhau-Rat-Dai-1', role: 'staff', telegramId: '888' });
  db.prepare("INSERT INTO users (telegram_id, full_name) VALUES (888, 'Nhan vien')").run();
  const realPhoto = telegram.sendPhoto;
  telegram.sendPhoto = async (id, photo, extra) => { if (String(id) === '802') { const e = new Error('Forbidden: bot was blocked by the user'); e.code = 403; throw e; } return realPhoto(id, photo, extra); };
  sent.length = 0;
  await channel.notifyRestock(bot, pid, 20);
  const r = await rn.idle();
  telegram.sendPhoto = realPhoto;
  const vi = sent.find((s) => s.id === '800');
  assert.ok(vi && vi.kind === 'photo', 'khách vi nhận ảnh');
  assert.ok(/HÀNG MỚI VỀ/.test(vi.extra.caption) && /Số lượng vừa nhập: <b>20<\/b> tài khoản/.test(vi.extra.caption) && /Tồn kho hiện tại/.test(vi.extra.caption));
  assert.ok(JSON.stringify(vi.extra.reply_markup).includes(`"product_${pid}"`), 'nút mở thẳng sản phẩm trong bot');
  const zh = sent.find((s) => s.id === '801');
  assert.ok(zh && /新货到/.test(zh.extra.caption) && /立即购买/.test(JSON.stringify(zh.extra.reply_markup)));
  assert.ok(/2\.60 USDT/.test(zh.extra.caption), 'khách 中文 thấy giá USDT làm tròn lên đúng số cần trả');
  for (const id of ['111', '777']) assert.strictEqual(sent.filter(s => s.id === id && /HÀNG MỚI VỀ/.test(s.extra?.caption || s.text || '')).length, 1, 'chủ shop nhận một lần kể cả đã có trong users');
  assert.ok(!sent.some(s => s.id === '888'), 'nhân viên không nhận');
  assert.strictEqual(r.failed, 1, 'khách chặn bot: bỏ qua, không làm dừng');
  assert.ok(r.sent >= 2);
  // ảnh chỉ tải lên 1 lần, các khách sau dùng mã ảnh
  const photos = sent.filter((s) => s.kind === 'photo' && s.id !== CHANNEL);
  assert.ok(photos.slice(1).every((s) => typeof s.photo === 'string'));
});
