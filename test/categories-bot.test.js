// Danh mục trên bot: /product hiện danh mục trước (ChatGPT, Gemini...), bấm vào mới thấy sản phẩm, có nút quay lại
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-cat-'));
process.env.DB_PATH = path.join(tmp, 'cat.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';
process.env.BOT_ENV_FILE = path.join(tmp, 'fake.env');
process.env.BACKUP_DIR = tmp;
process.env.CMS_PORT = '43100';
process.env.BOT_LOCK_PORT = '43101';
fs.writeFileSync(process.env.BOT_ENV_FILE, 'GMAIL_USER=\nGMAIL_APP_PASSWORD=\n');

const db = require('../src/database');
const i18n = require('../src/i18n');
const settings = require('../src/services/settingsService');

const telegram = { sendMessage: async () => {} };
const h = { actions: [], commands: {} };
const fake = new Proxy({ telegram }, {
  get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => h.actions.push({ pt, fn }) : p === 'command' ? (n, fn) => { for (const x of [].concat(n)) h.commands[x] = fn; } : () => {}),
});
require('../src/commands/product')(fake);
require('../src/handlers/paymentConfirm')(fake);

const ctxFor = (id, extra = {}) => {
  const log = [];
  const push = async (t, e) => log.push({ t, e });
  return { log, telegram, from: { id }, chat: { type: 'private', id }, reply: push, replyWithHTML: push, editMessageText: push, answerCbQuery: async () => {}, ...extra };
};
const kb = (c) => JSON.stringify(c.log.map((x) => x.e));
const txt = (c) => c.log.map((x) => x.t).join('\n');
const cmd = async (uid) => { const c = ctxFor(uid, { message: { text: '/product' } }); await h.commands.product(c); return c; };
const press = async (data, uid, session) => {
  const a = h.actions.find((x) => (typeof x.pt === 'string' ? x.pt === data : x.pt.test(data)));
  assert.ok(a, 'không có handler ' + data);
  const c = ctxFor(uid, { match: typeof a.pt === 'string' ? [data] : data.match(a.pt), callbackQuery: { data }, ...(session ? { session } : {}) });
  await a.fn(c);
  return c;
};
const addProduct = (name, cat, stock = 2) => {
  const id = db.prepare('INSERT INTO products (category_id, name, price, is_active) VALUES (?, ?, 10000, 1)').run(cat, name).lastInsertRowid;
  for (let i = 0; i < stock; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(id, name + i);
  return id;
};

test('chưa có sản phẩm nào thuộc danh mục: hiện thẳng danh sách sản phẩm như cũ', async () => {
  addProduct('Món lẻ', null);
  const c = await cmd(700);
  assert.ok(/product_\d+/.test(kb(c)) && !/cat_\d+/.test(kb(c)));
});

test('có danh mục: /product hiện danh mục kèm số món; danh mục rỗng/ẩn không hiện; món không danh mục vào "Khác"', async () => {
  db.prepare("INSERT INTO categories (id, name, emoji, sort_order) VALUES (1, 'ChatGPT', '🤖', 1), (2, 'Gemini', '✨', 2), (3, 'Trống', '📁', 3)").run();
  addProduct('GPT Plus', 1); addProduct('GPT Business', 1); addProduct('Gemini Pro', 2);
  const c = await cmd(700);
  const k = kb(c);
  assert.ok(/🤖 ChatGPT \(2\)/.test(k) && /✨ Gemini \(1\)/.test(k), k);
  assert.ok(/cat_1/.test(k) && /cat_2/.test(k) && !/cat_3/.test(k), 'danh mục trống không hiện');
  assert.ok(/cat_0/.test(k) && /Khác \(1\)/.test(k), 'món không danh mục vào Khác');
  assert.ok(!/product_\d+/.test(k), 'chưa hiện sản phẩm');
  assert.ok(/danh mục/i.test(txt(c)));
});

test('bấm danh mục → chỉ sản phẩm của danh mục đó + nút quay lại; quay lại → danh mục', async () => {
  let c = await press('cat_1', 700);
  assert.ok(/GPT Plus/.test(kb(c)) && /GPT Business/.test(kb(c)) && !/Gemini Pro/.test(kb(c)));
  assert.ok(/ChatGPT/.test(txt(c)));
  assert.ok(/cat_back/.test(kb(c)));
  c = await press('cat_back', 700);
  assert.ok(/cat_1/.test(kb(c)) && /cat_2/.test(kb(c)));
  c = await press('cat_0', 700);
  assert.ok(/Món lẻ/.test(kb(c)) && !/GPT Plus/.test(kb(c)));
});

test('"Làm mới" và "Mua lại" về màn danh mục; ẩn hết hàng thì danh mục chỉ còn món có hàng', async () => {
  let c = await press('refresh_products', 700);
  assert.ok(/cat_1/.test(kb(c)));
  c = await press('buy_again', 700);
  assert.ok(/cat_1/.test(kb(c)));
  addProduct('GPT hết hàng', 1, 0);
  settings.set('hide_out_of_stock', '1');
  c = await cmd(700);
  assert.ok(/ChatGPT \(2\)/.test(kb(c)), 'món hết hàng không tính');
  settings.set('hide_out_of_stock', '0');
});

test('khách tiếng Trung: lời nhắc và nút quay lại tiếng Trung', async () => {
  i18n.setLang(701, 'zh');
  let c = await cmd(701);
  assert.ok(/分类/.test(txt(c)) && /其他/.test(kb(c)));
  c = await press('cat_1', 701);
  assert.ok(/返回/.test(kb(c)));
});

test('bảo trì chặn cả nút danh mục', () => {
  const m = require('../src/services/maintenance');
  assert.ok(m.isPurchaseEntry({ callbackQuery: { data: 'cat_1' } }));
  assert.ok(m.isPurchaseEntry({ callbackQuery: { data: 'cat_back' } }));
});


test('chỉ CMS quyết định ẩn hàng hết; nút cũ và session khách không vượt được cấu hình', async () => {
  db.prepare("INSERT INTO categories(id,name,sort_order) VALUES(80,'Kiểm tra bộ lọc',80)").run();
  const sold = addProduct('Hết trước',80,0);
  const available = addProduct('Còn sau',80,2);
  const products = require('../src/services/productService');
  const shown = products.getForBot().filter(p => p.category_id===80);
  assert.deepStrictEqual(shown.map(p => p.id),[available,sold]);
  const session = { hideSoldOut: true };
  let c = await press('stockfilter_hide_cat80',700,session);
  assert.ok(kb(c).includes(`product_${available}`));
  assert.ok(kb(c).includes(`product_${sold}`), 'CMS hiện thì session cũ không ẩn');
  assert.ok(!kb(c).includes('stockfilter_'));
  settings.set('hide_out_of_stock', '1');
  session.hideSoldOut = false;
  for (const uid of [700, 701, 111]) {
    for (const data of ['cat_80', 'stockfilter_show_cat80', 'stockfilter_hide_cat80']) {
      c = await press(data, uid, session);
      assert.ok(!kb(c).includes(`product_${sold}`), `${uid}: ${data} không hiện hàng CMS đã ẩn`);
      assert.ok(kb(c).includes(`product_${available}`));
      assert.ok(!kb(c).includes('stockfilter_'));
      assert.strictEqual(settings.get('hide_out_of_stock'), '1');
    }
  }
  settings.set('hide_out_of_stock', '0');
  c = await press('cat_80', 701, session);
  assert.ok(kb(c).includes(`product_${sold}`));
  assert.ok(kb(c).includes('售罄'));
  assert.ok(!kb(c).includes('stockfilter_'));
  assert.strictEqual(settings.get('hide_out_of_stock','0'),'0');
  db.prepare("INSERT INTO categories(id,name,sort_order) VALUES(81,'Chỉ hàng hết',81)").run();
  const empty = addProduct('Chỉ hết',81,0);
  settings.set('hide_out_of_stock', '1');
  c = await press('stockfilter_show_cat81',700,session);
  assert.ok(!kb(c).includes(`product_${empty}`));
  assert.ok(kb(c).includes('cat_back'));
  assert.ok(!kb(c).includes('stockfilter_'));
  settings.set('hide_out_of_stock', '0');
  c = await press('stockfilter_show_cat81',700,session);
  assert.ok(kb(c).includes(`product_${empty}`));
  // display_stock = 0 phải được ưu tiên hơn tồn kho cục bộ khi sản phẩm dùng nguồn.
  const original = products.getAll;
  products.getAll = () => [{id:100,display_stock:0,stock_count:5},{id:101,display_stock:2,stock_count:0}];
  try { assert.deepStrictEqual(products.getForBot({hideOutOfStock:true}).map(p=>p.id),[101]); }
  finally { products.getAll = original; }
  products.getAll = () => [{id:200,name:'Hết hết',price:10000,is_active:1,display_stock:0,stock_count:0}];
  try {
    settings.set('hide_out_of_stock', '1');
    c = await press('stockfilter_show_all',700,session);
    assert.ok(!kb(c).includes('product_200'));
    assert.ok(!kb(c).includes('stockfilter_'));
    assert.ok(kb(c).includes('refresh_products'));
    settings.set('hide_out_of_stock', '0');
    c = await press('stockfilter_hide_all',700,session);
    assert.ok(kb(c).includes('product_200'));
    assert.ok(!kb(c).includes('stockfilter_'));
  } finally { products.getAll = original; settings.set('hide_out_of_stock', '0'); }

});

test('hàng hết hiện nhãn ở đầu và nút đỏ; hàng còn và liên hệ không bị gắn hết hàng', () => {
  const { productListKeyboard } = require('../src/utils/keyboard');
  const products = [
    { id: 901, name: 'Tên rất dài '.repeat(10), emoji: '📦', price: 10000, display_stock: 0, stock_count: 5 },
    { id: 902, name: 'Còn hàng', emoji: '📦', price: 10000, display_stock: 2 },
    { id: 903, name: 'Liên hệ', emoji: '📦', price: 10000, display_stock: 0, contact_only: 1 },
  ];
  for (const [lang, prefix] of [['vi', '🔴 Hết hàng | '], ['zh', '🔴 售罄 | ']]) {
    const buttons = productListKeyboard(products, lang).reply_markup.inline_keyboard.flat();
    assert.ok(buttons[0].text.startsWith(prefix));
    assert.strictEqual(buttons[0].style, 'danger');
    assert.strictEqual(buttons[0].callback_data, 'product_901');
    assert.strictEqual(buttons[1].style, undefined);
    assert.strictEqual(buttons[2].style, undefined);
    assert.ok(!buttons[2].text.includes(prefix));
  }
});
