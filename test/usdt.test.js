// Thanh toán USDT mạng TRON (TRC20) cho khách chọn 中文: mỗi đơn một số USDT lẻ riêng, bot đọc ví qua TronGrid,
// tiền vào đúng số là tự giao; tiền lạ thì báo chủ shop; địa chỉ ví sai (gõ nhầm) thì không cho lưu.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-usdt-'));
process.env.DB_PATH = path.join(tmp, 'usdt.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const i18n = require('../src/i18n');
const settings = require('../src/services/settingsService');
const usdt = require('../src/services/usdtPayment');
const orderService = require('../src/services/orderService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');

// Địa chỉ TRC20 thật (công khai) dùng làm ví shop trong test; địa chỉ gõ sai 1 ký tự phải bị chặn
const ADDR = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G';
const TYPO = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32H';
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

const chain = []; // giao dịch trên "mạng TRON" giả lập
let lastUrl = '';
usdt.setFetch(async (url, opt) => {
  lastUrl = url;
  const u = new URL(url);
  assert.ok(u.pathname.includes(ADDR));
  return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, data: chain.slice().reverse() }) };
});
const pay = (micro, from = 'TPtKNQuP9goF725MLLvtF3smX9SaAs2SuR', token = USDT) => {
  chain.push({ transaction_id: 'tx' + chain.length + Math.random().toString(16).slice(2, 8), token_info: { address: token, decimals: 6, symbol: 'USDT' },
    block_timestamp: db.prepare("SELECT CAST(unixepoch('subsec')*1000 AS INTEGER) AS ms").get().ms, from, to: ADDR, type: 'Transfer', value: String(micro) });
};

const sent = [];
const telegram = { sendMessage: async (id, text, extra) => { sent.push({ id, text, extra }); } };
const bot = { telegram };
const h = { actions: [], textHandlers: [] };
const fake = new Proxy({ telegram }, { get: (t, p) => (p in t ? t[p] : p === 'action' ? (pt, fn) => h.actions.push({ pt, fn }) : p === 'on' ? (event, fn) => h.textHandlers.push(fn) : () => {}) });
require('../src/handlers/quantitySelect')(fake);
const press = async (data, uid) => {
  const a = h.actions.find((x) => (typeof x.pt === 'string' ? x.pt === data : x.pt.test(data)));
  assert.ok(a, 'không có handler ' + data);
  const log = [];
  const ctx = { log, telegram, from: { id: uid, first_name: 'Li' }, chat: { type: 'private', id: uid }, match: typeof a.pt === 'string' ? [data] : data.match(a.pt),
    callbackQuery: { data }, answerCbQuery: async () => {}, reply: async (t, e) => log.push({ t, e }), replyWithHTML: async (t, e) => log.push({ t, e }),
    replyWithPhoto: async (p, o) => log.push({ t: o?.caption || '', e: o }), editMessageText: async (t, e) => log.push({ t, e }) };
  await a.fn(ctx);
  return ctx;
};
const text = (c) => c.log.map((x) => x.t + JSON.stringify(x.e || {})).join('\n');

let pid;
test.before(() => {
  db.prepare("INSERT INTO users (telegram_id, full_name, language) VALUES (900, 'Li', 'zh'), (901, 'Lan', 'vi')").run();
  pid = db.prepare("INSERT INTO products (name, price, is_active) VALUES ('Gemini Pro', 80000, 1)").run().lastInsertRowid;
  for (let i = 0; i < 5; i++) db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)').run(pid, 'gem-' + i);
});

test('địa chỉ ví TRC20: kiểm tra mã kiểm (gõ nhầm 1 ký tự là chặn), chỉ nhận mạng TRON', () => {
  assert.ok(usdt.validAddress(ADDR));
  assert.ok(!usdt.validAddress(TYPO), 'sai 1 ký tự');
  assert.ok(!usdt.validAddress('0x742d35Cc6634C0532925a3b844Bc454e4438f44e'), 'ví ETH/BEP20 không nhận');
  assert.ok(!usdt.validAddress(''));
});

test('số USDT mỗi đơn: theo tỷ giá, làm tròn lên cent, hiển thị chính xác báo giá cũ', () => {
  settings.set('usd_rate', '27000');
  const a = usdt.quoteMicro(80000); // 80.000 / 27.000 = 2,963 → 2,97 + số lẻ
  assert.strictEqual(a, 2970000);
  settings.set('usd_rate', '10000');
  assert.strictEqual(usdt.format(usdt.quoteMicro(11490)), '1.15');
  settings.set('usd_rate', '27000');
  assert.strictEqual(usdt.format(2970100), '2.9701');
});

test('chưa bật USDT: khách 中文 được báo chưa sẵn sàng, không tạo đơn ngân hàng', async () => {
  const c = await press(`qty_${pid}_1`, 900);
  assert.ok(/暂不可用/.test(text(c)));
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE user_id=900').get().n,0);
});

test('bật USDT: khách 中文 nhận mã QR ví TRC20 + số USDT chính xác + cảnh báo mạng; có nút đổi sang chuyển khoản ngân hàng', async () => {
  settings.set('usdt_address', ADDR);
  settings.set('usdt_enabled', '1');
  const c = await press(`qty_${pid}_2`, 900);
  const o = db.prepare("SELECT * FROM orders WHERE user_id = 900 AND quantity = 2 ORDER BY id DESC").get();
  assert.strictEqual(o.pay_method, 'usdt');
  const amount = usdt.format(o.usdt_amount);
  const t = text(c);
  assert.ok(t.includes(ADDR) && t.includes(amount) && /TRC20/.test(t) && /精确|准确/.test(t), t);
  assert.ok(t.includes(`订单总额：<b>${amount} USDT</b>`), 'tổng tiền dùng số USDT đã khóa của đơn');
  assert.ok(!/paybank_|paywallet_/.test(t), 'khách Trung chỉ được trả USDT');
  assert.ok(c.log[0].e && c.log[0].e.reply_markup, 'ảnh QR có nút');
});

test('nạp ví Việt–Trung: sao chép địa chỉ/số tiền, escape hướng dẫn và đổi câu giao hàng cũ', async () => {
  const actions = [];
  require('../src/commands/nap')(new Proxy({}, { get: (_, p) => p === 'action' ? (pt, fn) => actions.push({pt,fn}) : () => {} }));
  settings.set('usdt_topup_note', 'Bot chỉ tự giao khi khớp duy nhất một đơn; nhiều đơn trùng tiền cần đối soát. {amount} <test>');
  settings.set('usdt_topup_note_zh', '⚠️ 付款须知 仅唯一匹配订单会自动发货，同金额多订单需核对。 {amount} <test>');
  for (const [uid, expected] of [[901, 'cộng số dư ví'], [900, '计入钱包余额']]) {
    const log = [];
    const ctx = {from:{id:uid},match:['napusdt_50000','50000'],answerCbQuery:async()=>{},reply:async(t,e)=>log.push({t,e}),replyWithPhoto:async(_,e)=>log.push({t:e.caption,e})};
    await actions.find(a=>a.pt instanceof RegExp && a.pt.test('napusdt_50000')).fn(ctx);
    const caption = log[0].t;
    assert.ok(caption.includes(`<code>${ADDR}</code>`));
    assert.ok(caption.includes('<code>1.86</code> USDT'));
    assert.strictEqual(log[0].e.parse_mode,'HTML');
    assert.ok(caption.includes(expected));
    assert.ok(caption.includes('&lt;test&gt;'));
    assert.ok(!caption.includes('自动发货') && !caption.includes('Bot chỉ tự giao'));
  }
  assert.ok(settings.get('usdt_topup_note').includes('Bot chỉ tự giao'), 'không sửa dữ liệu cấu hình khi đọc');
  settings.set('usdt_topup_note','');
  settings.set('usdt_topup_note_zh','');
});

test('khách tiếng Việt: vẫn chuyển khoản ngân hàng như cũ', async () => {
  const c = await press(`qty_${pid}_1`, 901);
  assert.ok(/Nội dung CK/.test(text(c)) && /payusdt_/.test(text(c)));
});

test('tiền USDT đúng số vào ví → tự giao hàng, ghi giao dịch; xử lý mỗi giao dịch 1 lần', async () => {
  const o = db.prepare("SELECT * FROM orders WHERE user_id = 900 AND quantity = 2 ORDER BY id DESC").get();
  pay(o.usdt_amount);
  sent.length = 0;
  const r = await usdt.poll(bot);
  assert.strictEqual(r.delivered, 1);
  assert.strictEqual(orderService.getById(o.id).status, 'delivered');
  assert.ok(sent.some((s) => s.id === 900 && /gem-/.test(s.text)));
  assert.ok(/only_confirmed=true/.test(lastUrl) && lastUrl.includes(USDT), 'chỉ đọc giao dịch USDT đã xác nhận');
  const tx = db.prepare("SELECT * FROM payment_transactions WHERE code = 'USDT' AND order_id = ?").get(o.id);
  assert.ok(tx && tx.result === 'delivered');
  assert.strictEqual((await usdt.poll(bot)).delivered, 0, 'không giao lại');
});

test('tiền lạ (không khớp đơn nào) / token khác USDT: không giao; tiền lạ báo chủ shop kèm link giao dịch, cộng ví được trên CMS', async () => {
  pay(5000000);
  pay(2970100, 'TPtKNQuP9goF725MLLvtF3smX9SaAs2SuR', 'TXLAQ63Xg1NAzckPwKHvzw7CSEmLMEqcdj');
  sent.length = 0;
  const r = await usdt.poll(bot);
  assert.strictEqual(r.delivered, 0);
  assert.ok(sent.some((s) => s.id === 111 && /5\.00 USDT/.test(s.text) && /tronscan/.test(s.text)));
  const t = db.prepare("SELECT * FROM payment_transactions WHERE result = 'usdt_unmatched'").get();
  assert.ok(t && t.amount === 135000, 'quy ra 135.000đ theo tỷ giá');
  assert.ok(require('../src/services/transactionService').CREDITABLE.includes('usdt_unmatched'));
});

test('khách Trung bị chặn nút ngân hàng cũ, khách Việt đổi được hai kênh', async () => {
  await press(`qty_${pid}_1`, 900);
  const o = db.prepare("SELECT * FROM orders WHERE user_id = 900 AND status = 'pending' ORDER BY id DESC").get();
  let c = await press(`paybank_${o.id}`, 900);
  assert.ok(/USDT/.test(text(c)));
  assert.strictEqual(orderService.getById(o.id).pay_method, 'usdt');
  c = await press(`payusdt_${o.id}`, 900);
  assert.ok(text(c).includes(ADDR));
  assert.strictEqual(orderService.getById(o.id).pay_method, 'usdt');
  c = await press(`paybank_${o.id}`, 901);
  assert.ok(!/转账备注/.test(text(c)), 'người khác không đổi được đơn');
  const vn = orderService.create(901,pid,1,80000,'VI-BOTH-METHODS');
  await press(`payusdt_${vn.id}`,901);
  assert.strictEqual(orderService.getById(vn.id).pay_method,'usdt');
  await press(`paybank_${vn.id}`,901);
  assert.strictEqual(orderService.getById(vn.id).pay_method,'bank');
  await press(`paywallet_${o.id}`,900);
  assert.strictEqual(orderService.getById(o.id).status,'pending');

});

test('CMS: chủ shop bật USDT + địa chỉ ví (xác nhận mã/mật khẩu), địa chỉ gõ nhầm bị chặn, báo chủ shop khi đổi', async () => {
  staffService.create({ username: 'chushop', password: 'MatKhau-Rat-Dai-1', role: 'owner', telegramId: '444' });
  const cms = await startTestCms({ bot });
  const owner = cms.newClient(); await owner.login('chushop', 'MatKhau-Rat-Dai-1');
  const page = await owner.get('/settings');
  assert.ok(page.text.includes('name="usdt_address"'));
  let r = await owner.post('/settings/usdt', { usdt_enabled: '1', usdt_address: TYPO, password: 'MatKhau-Rat-Dai-1' });
  assert.strictEqual(r.status, 400);
  r = await owner.post('/settings/usdt', { usdt_enabled: '1', usdt_address: ADDR, password: 'sai-mat-khau' });
  assert.strictEqual(r.status, 400);
  sent.length = 0;
  r = await owner.post('/settings/usdt', { usdt_enabled: '1', usdt_address: ADDR, password: 'MatKhau-Rat-Dai-1' });
  assert.strictEqual(r.status, 302);
  assert.ok(sent.some((s) => s.id === 444 && /USDT/.test(s.text)));
  await cms.close();
});

test('hai khách cùng giá: ghi nhận tiền để đối soát, không giao đơn nào', async () => {
  const orders = [900, 901].map(uid => orderService.create(uid, pid, 1, 31050, 'PAYTEST' + uid));
  const amounts = orders.map(o => usdt.useUsdt(o.id));
  assert.deepEqual(amounts, [1150000, 1150000]);
  pay(amounts[0]);
  assert.equal((await usdt.poll(bot)).unmatched, 1);
  for (const o of orders) assert.equal(orderService.getById(o.id).status, 'pending');
});

test('đọc ví muộn: hai đơn lúc tiền vào, một đơn đã hủy lúc đọc', async () => {
  const pair = [900, 901].map(uid => orderService.create(uid, pid, 1, 54000, 'PAYLATE' + uid));
  pair.forEach(o => usdt.useUsdt(o.id));
  pay(2000000);
  orderService.cancel(pair[1].id);
  assert.equal((await usdt.poll(bot)).unmatched, 1);
  assert.equal(orderService.getById(pair[0].id).status, 'pending');
});

test('đơn cũ đã giao: giao đơn mới cùng giá đúng một lần', async () => {
  for (const uid of [900, 901]) {
    const o = orderService.create(uid, pid, 1, 81000, 'PAYNEXT' + uid);
    db.prepare("INSERT INTO stock(product_id,data) VALUES (?, 'test')").run(pid);
    pay(usdt.useUsdt(o.id));
    assert.equal((await usdt.poll(bot)).delivered, 1);
    assert.equal(orderService.getById(o.id).status, 'delivered');
    await new Promise(resolve => setTimeout(resolve, 35));
  }
  assert.equal((await usdt.poll(bot)).delivered, 0);
});

test('nạp USDT: đúng chủ lệnh, đúng tiền, đúng hash; không cộng hai lần', async () => {
  const wallet = require('../src/services/walletService');
  const before = wallet.getBalance(901);
  const d = usdt.createDeposit(901, 135000);
  const hash = 'b'.repeat(64);
  assert.equal(usdt.submitHash(900,d.id,hash),'invalid');
  assert.equal(usdt.submitHash(901,d.id,hash),'waiting');
  pay(d.micro);
  Object.assign(chain.at(-1),{transaction_id:hash,block_timestamp:d.opened+1});
  await usdt.poll(bot);
  assert.equal(usdt.submitHash(901,d.id,hash),'paid');
  await usdt.poll(bot);
  assert.equal(wallet.getBalance(901),before+135000);
});

test('nạp USDT trùng giá đơn: giữ đối soát dù khách gửi đúng hash', async () => {
  const wallet = require('../src/services/walletService');
  const before = wallet.getBalance(901);
  const d = usdt.createDeposit(901,162000);
  const o = orderService.create(900,pid,1,162000,'PAYCOLLIDE');
  assert.equal(usdt.useUsdt(o.id),d.micro);
  const hash='c'.repeat(64);
  pay(d.micro); Object.assign(chain.at(-1),{transaction_id:hash,block_timestamp:Date.now()+100});
  await usdt.poll(bot);
  assert.equal(usdt.submitHash(901,d.id,hash),'waiting');
  assert.equal(wallet.getBalance(901),before);
  assert.equal(orderService.getById(o.id).status,'pending');
});

test('đọc trang USDT tiếp theo, tách khoản nạp chờ hash và chặn đối soát sai kênh', async () => {
  const deposit = usdt.createDeposit(901, 216000);
  const hash = 'd'.repeat(64);
  const tx = { transaction_id: hash, to: ADDR, from: 'fixture', value: String(deposit.micro),
    token_info: { address: USDT }, block_timestamp: deposit.opened + 1 };
  const pages = [];
  usdt.setFetch(async url => {
    pages.push(url);
    return { text: async () => JSON.stringify(pages.length === 1
      ? {data: [], meta: { fingerprint: 'page2' }} : {data: [tx]}) };
  });
  await usdt.poll(bot);
  assert.equal(pages.length, 2);
  assert.ok(pages[1].includes('fingerprint=page2'));
  assert.equal(db.prepare('SELECT result FROM usdt_seen WHERE txid=?').get(hash).result, 'deposit_wait');
  assert.ok(!usdt.ledger({filter:'unmatched'}).rows.some(row => row.txid === hash));
  const svc = require('../src/services/transactionService');
  const row = db.prepare("SELECT id FROM payment_transactions WHERE result='usdt_unmatched' LIMIT 1").get();
  assert.throws(() => svc.creditToWallet(row.id,901,null,'bank'), /kênh/);
});


test('giá riêng theo ngôn ngữ xuyên suốt menu, tạo đơn, đổi kênh, chốt giá và đơn cũ', async () => {
  const products = require('../src/services/productService');
  const messages = require('../src/utils/messages');
  const keyboard = require('../src/utils/keyboard');
  settings.set('usd_rate', '27000');
  settings.set('usdt_enabled', '1'); settings.set('usdt_address', ADDR);
  const id = db.prepare("INSERT INTO products(name,price,price_usdt_zh,is_active) VALUES('Giá riêng',30000,150,1)").run().lastInsertRowid;
  for (let i=0;i<10;i++) db.prepare('INSERT INTO stock(product_id,data) VALUES(?,?)').run(id,'fake-'+i);
  let product = products.getById(id);
  assert.ok(JSON.stringify(keyboard.productListKeyboard([product], 'zh')).includes('1.50 USDT'));
  assert.ok(messages.selectQuantity(product,'zh').includes('1.50 USDT'));
  assert.ok(messages.selectQuantity(product,'vi').includes('30.000đ'));
  const legacy = orderService.create(900,id,1,30000,'LEGACY-PRICE');
  const legacyMicro = usdt.useUsdt(legacy.id);
  assert.strictEqual(legacyMicro,1120000,'đơn cũ dùng giá VNĐ gốc, bỏ qua giá riêng mới');
  db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(legacy.id);
  const zh = await press(`qty_${id}_2`,900);
  let order = db.prepare("SELECT * FROM orders WHERE product_id=? AND status='pending' AND user_id=900 ORDER BY id DESC").get(id);
  assert.strictEqual(order.total_price,81000);
  assert.strictEqual(order.usdt_amount,3000000);
  assert.ok(text(zh).includes('3.00'));
  const vi = await press(`qty_${id}_1`,901);
  const vietnamese = db.prepare('SELECT * FROM orders WHERE product_id=? AND user_id=901 ORDER BY id DESC').get(id);
  assert.strictEqual(vietnamese.total_price,30000);
  assert.ok(text(vi).includes('30.000đ'));
  db.prepare('UPDATE products SET price=50000,price_usdt_zh=250 WHERE id=?').run(id);
  settings.set('usd_rate','30000');
  const retry = await press(`qty_${id}_2`,900);
  assert.ok(text(retry).includes('3.00'));
  await press(`paybank_${order.id}`,900);
  await press(`payusdt_${order.id}`,900);
  order = orderService.getById(order.id);
  assert.strictEqual(order.usdt_amount,3000000);
  assert.strictEqual(order.total_price,81000);
  assert.ok(messages.checkPayStatus(order,'zh').includes('3.00 USDT'));
  const fresh = orderService.create(900,id,3,0,'NEW-PRICE',{lang:'zh'});
  assert.strictEqual(fresh.usdt_amount,7500000);
  assert.strictEqual(fresh.total_price,225000);
  const wallet = require('../src/services/walletService');
  wallet.credit(900,225000,'adjust',{ref:'custom-zh-wallet',note:'fake'});
  const beforeBalance = wallet.getBalance(900);
  const paid = await wallet.payOrder(bot,fresh.id,900);
  assert.strictEqual(paid.ok,true);
  assert.strictEqual(wallet.getBalance(900),beforeBalance-225000);
  assert.strictEqual((await wallet.payOrder(bot,fresh.id,900)).ok,false);
  assert.strictEqual(wallet.getBalance(900),beforeBalance-225000);

  db.prepare('UPDATE products SET price_usdt_zh=NULL WHERE id=?').run(id);
  product = products.getById(id);
  const fallback = orderService.create(900,id,1,0,'FALLBACK-PRICE',{lang:'zh'});
  assert.strictEqual(fallback.total_price,50000);
  assert.strictEqual(fallback.usdt_amount,1670000);
  assert.strictEqual(products.priceText(product,'zh'),'1.67 USDT');
  settings.set('usd_rate','27000');
});


test('nút TX hash đúng chủ đơn; đúng tiền xác nhận tự giao một lần, hash khác khách và lặp bị chặn', async () => {
  usdt.setFetch(async()=>({ok:true,text:async()=>JSON.stringify({data:chain.slice().reverse()})}));
  settings.set('usd_rate','27000');settings.set('usdt_enabled','1');settings.set('usdt_address',ADDR);
  const id = db.prepare("INSERT INTO products(name,price,is_active) VALUES('Test hash đơn',106110,1)").run().lastInsertRowid;
  for(let i=0;i<10;i++)db.prepare('INSERT INTO stock(product_id,data) VALUES(?,?)').run(id,'hash-fake-'+i);
  const order=orderService.create(900,id,1,106110,'HASH-UNIQUE');
  assert.strictEqual(usdt.useUsdt(order.id),3930000);
  const screen=await press(`qty_${id}_1`,900);
  assert.ok(text(screen).includes(`orderhash_${order.id}`));
  assert.ok(text(screen).includes('3.93 USDT'));
  assert.ok(text(screen).includes('付款须知'));
  const stranger=await press(`orderhash_${order.id}`,901);
  assert.ok(!stranger.session?.orderHashId);
  const prompt=await press(`orderhash_${order.id}`,900);
  assert.strictEqual(prompt.session.orderHashId,order.id);
  const hash='a'.repeat(64);
  assert.strictEqual(usdt.submitOrderHash(901,order.id,hash),'not_found');
  assert.strictEqual(usdt.submitOrderHash(900,order.id,'sai'),'invalid');
  assert.strictEqual(usdt.submitOrderHash(900,order.id,hash),'waiting');
  assert.strictEqual(orderService.getById(order.id).status,'pending');
  pay(3930000);chain.at(-1).transaction_id=hash;
  const replies=[];
  await h.textHandlers[0]({session:prompt.session,from:{id:900},message:{text:hash.toUpperCase()},reply:async t=>replies.push(t)},async()=>{});
  assert.strictEqual(orderService.getById(order.id).status,'delivered');
  assert.strictEqual(orderService.getById(order.id).usdt_submitted_txid,hash);
  assert.strictEqual(usdt.submitOrderHash(900,order.id,hash),'paid');
  assert.strictEqual((await usdt.poll(bot)).delivered,0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM stock WHERE order_id=?').get(order.id).n,1);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM payment_transactions WHERE message_id=?').get('tron:'+hash).n,1);
  const other=orderService.create(901,id,1,106110,'HASH-OTHER');usdt.useUsdt(other.id);
  assert.strictEqual(usdt.submitOrderHash(901,other.id,hash),'other');
  assert.strictEqual(orderService.getById(other.id).status,'pending');
  orderService.cancel(other.id);
});

test('gửi hash không phá đối soát đơn trùng giá; sai số tiền và sai ví không giao', async () => {
  const id=db.prepare("INSERT INTO products(name,price,is_active) VALUES('Hash trùng',196830,1)").run().lastInsertRowid;
  for(let i=0;i<5;i++)db.prepare("INSERT INTO stock(product_id,data) VALUES(?,'fake')").run(id);
  const a=orderService.create(900,id,1,196830,'HASH-PAIR-A'), b=orderService.create(901,id,1,196830,'HASH-PAIR-B');
  usdt.useUsdt(a.id);usdt.useUsdt(b.id);
  const hash='5'.repeat(64);usdt.submitOrderHash(900,a.id,hash);
  pay(a.total_price/27000*1000000);chain.at(-1).transaction_id=hash;
  await usdt.poll(bot);
  assert.strictEqual(usdt.submitOrderHash(900,a.id,hash),'review');
  assert.strictEqual(orderService.getById(a.id).status,'pending');
  assert.strictEqual(orderService.getById(b.id).status,'pending');
  orderService.cancel(a.id);orderService.cancel(b.id);
  const one=orderService.create(900,id,1,271350,'HASH-EXACT');const micro=usdt.useUsdt(one.id);
  pay(micro-10000);chain.at(-1).transaction_id='6'.repeat(64);
  usdt.submitOrderHash(900,one.id,'6'.repeat(64));await usdt.poll(bot);
  assert.strictEqual(orderService.getById(one.id).status,'pending');
  pay(micro);chain.at(-1).transaction_id='7'.repeat(64);chain.at(-1).to=TYPO;
  usdt.submitOrderHash(900,one.id,'7'.repeat(64));await usdt.poll(bot);
  assert.strictEqual(orderService.getById(one.id).status,'pending');
});


test('hướng dẫn dài tự tách khỏi ảnh, biến amount luôn lấy giá chốt của đơn cũ', async () => {
  const previous=usdt.orderNotes();
  try {
    usdt.saveOrderNotes({vi:'Cần nhận {amount} USDT. '.repeat(48)+'Hạn {minutes} phút.',zh:previous.zh});
    const id=db.prepare("INSERT INTO products(name,price,is_active) VALUES('Hướng dẫn dài',106110,1)").run().lastInsertRowid;
    db.prepare("INSERT INTO stock(product_id,data) VALUES(?,'fake')").run(id);
    const order=orderService.create(901,id,1,106110,'LONG-NOTE');usdt.useUsdt(order.id);
    db.prepare('UPDATE products SET price=200000 WHERE id=?').run(id);
    const result=await press(`payusdt_${order.id}`,901);
    assert.ok(result.log.length>=2);
    assert.ok(text(result).includes('Cần nhận 3.93 USDT'));
    assert.ok(!text(result).includes('{amount}'));
    assert.ok(text(result).includes(`orderhash_${order.id}`));
  } finally { usdt.saveOrderNotes(previous); }
});

test('Khách Trung dùng tiền hoàn trong ví: giữ giá đơn, giao và trừ đúng một lần', async () => {
 const wallet=require('../src/services/walletService');
 const id=db.prepare("INSERT INTO products(name,price,price_usdt_zh,is_active) VALUES('Wallet zh fake',30000,150,1)").run().lastInsertRowid;
 db.prepare("INSERT INTO stock(product_id,data) VALUES(?,'fake-zh-wallet')").run(id);
 wallet.credit(900,200000,'adjust',{ref:'fake-zh-refund'});
 const balance=wallet.getBalance(900);
 const screen=await press('qty_'+id+'_1',900);
 const o=db.prepare('SELECT * FROM orders WHERE product_id=? ORDER BY id DESC').get(id);
 assert.ok(text(screen).includes('paywallet_'+o.id));
 assert.ok(!text(screen).includes('paybank_'));
 settings.set('usd_rate','40000');
 await press('paywallet_'+o.id,900);
 assert.equal(orderService.getById(o.id).status,'delivered');
 assert.equal(wallet.getBalance(900),balance-o.total_price);
 await press('paywallet_'+o.id,900);
 assert.equal(wallet.getBalance(900),balance-o.total_price);
});
