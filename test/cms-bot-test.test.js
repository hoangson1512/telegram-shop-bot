const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-preview-')), 'preview.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'fake';
process.env.SEED_SAMPLE = '0';

const db = require('../src/database');
const staffService = require('../src/services/staffService');
const support = require('../src/services/supportService');
const { startTestCms } = require('./helpers/cmsClient');
const sent = [];
let failure, hold, onSend, cms, owner, staff, supportId, productId;
const bot = { telegram: {
    getChat: async id => ({ id, type: 'private', username: 'tester_support' }),
    sendMessage: async (id, text, extra) => {
        sent.push({ id, text, extra });
        if (onSend) onSend();
        if (hold) await hold;
        if (failure) throw failure;
        return { message_id: sent.length };
    },
    sendPhoto: async (id, photo, extra) => { sent.push({ id, photo, extra }); return { message_id: sent.length }; },
} };
const PASS = 'MatKhau-Rat-Dai-1';
const businessState = () => JSON.stringify(Object.fromEntries(
    ['orders', 'stock', 'users', 'wallet_transactions', 'payment_transactions', 'topups', 'usdt_topups', 'bot_start_events', 'settings'].map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()])
));
const formToken = page => page.text.match(/name="form_token" value="([^"]+)"/)[1];
async function send(form = {}) {
    const page = await owner.get('/bot-test');
    return owner.post('/bot-test/send', { form_token: formToken(page), recipient: 'owner', kind: 'menu', lang: 'vi', ...form });
}

test.before(async () => {
    staffService.create({ username: 'chushop', password: PASS, role: 'owner' });
    staffService.create({ username: 'nhanvien', password: PASS, role: 'staff', telegramId: '222' });
    db.prepare("INSERT INTO users(telegram_id,username,language) VALUES(333,'tester_support','vi')").run();
    supportId = support.create({ name: 'Hỗ trợ mẫu', telegram: '@tester_support' });
    support.create({ name: 'Chưa Start', telegram: '@not_started_yet' });
    productId = db.prepare("INSERT INTO products(name,display_name,name_zh,price,price_usdt_zh,is_active) VALUES('Tên gốc','Tên gọn','测试商品',30000,150,1)").run().lastInsertRowid;
    cms = await startTestCms({ bot });
    owner = cms.newClient(); await owner.login('chushop', PASS);
    staff = cms.newClient(); await staff.login('nhanvien', PASS);
});
test.after(async () => { await cms.close(); });

test('chỉ chủ shop có trang kiểm thử, GET không gửi và có đủ người nhận / chức năng', async () => {
    const count = sent.length;
    const page = await owner.get('/bot-test');
    assert.equal(page.status, 200);
    for (const value of ['Gửi thử menu', 'Gửi thử thông báo sản phẩm', 'Gửi thử tới người hỗ trợ', 'Chưa có ID, cần bấm Start bot', 'Hỗ trợ mẫu', 'Tiếng Trung']) assert.ok(page.text.includes(value));
    assert.equal(sent.length, count);
    assert.equal((await staff.get('/bot-test')).status, 403);
    assert.ok(!(await staff.get('/')).text.includes('href="/bot-test"'));
    assert.equal((await staff.post('/bot-test/send', {})).status, 403);
    assert.equal((await cms.newClient().get('/bot-test')).location, '/login');
});

test('gửi menu và sản phẩm ở hai ngôn ngữ, nút thử an toàn, không đổi dữ liệu kinh doanh', async () => {
    const before = businessState();
    for (const lang of ['vi', 'zh']) {
        for (const kind of ['menu', 'product']) {
            const response = await send({ kind, lang, product_id: String(productId) });
            assert.equal(response.status, 303);
            const last = sent.at(-1);
            assert.equal(last.id, 111);
            assert.ok(last.text.includes('KIỂM THỬ'));
            for (const button of last.extra.reply_markup.inline_keyboard.flat()) {
                assert.ok(button.callback_data.startsWith('testpreview_' + lang));
                assert.equal(button.url, undefined);
            }
            if (kind === 'product') assert.ok(last.text.includes(lang === 'zh' ? '1.50 USDT' : '30.000đ'));
            const count = sent.length;
            const result = await owner.get(response.location);
            assert.ok(result.text.includes('Gửi thành công'));
            await owner.get(response.location);
            assert.equal(sent.length, count, 'tải lại kết quả không gửi lại');
        }
    }
    assert.equal(businessState(), before);
});

test('gửi support, ID nhập tay và sản phẩm mẫu, chỉ tới người được chọn', async () => {
    await send({ kind: 'support', recipient: 'support:' + supportId, lang: 'zh' });
    assert.equal(sent.at(-1).id, 333);
    assert.ok(sent.at(-1).text.includes('客服'));
    await send({ kind: 'product', recipient: 'custom', telegram_id: '444' });
    assert.equal(sent.at(-1).id, 444);
    assert.ok(sent.at(-1).text.includes('Sản phẩm mẫu'));
});

test('Telegram từ chối gửi thì CMS báo nguyên nhân, dữ liệu sai và thiếu CSRF không gửi', async () => {
    failure = { response: { error_code: 403 } };
    const failed = await send({ kind: 'support' });
    failure = null;
    const result = await owner.get(failed.location);
    assert.ok(result.text.includes('Chưa gửi thành công'));
    assert.ok(result.text.includes('bấm Start'));
    const count = sent.length;
    for (const form of [{ lang: 'en' }, { kind: 'wrong' }, { recipient: 'custom', telegram_id: '-100123' }, { recipient: 'support:999' }, { kind: 'product', product_id: '9999' }]) {
        assert.equal((await send(form)).status, 400);
    }
    const page = await owner.get('/bot-test');
    assert.equal((await owner.post('/bot-test/send', { form_token: formToken(page), kind: 'support', recipient: 'owner', lang: 'vi' }, { csrf: false })).status, 403);
    assert.equal(sent.length, count);
});

test('hai lần gửi cùng phiếu chỉ gửi một tin, phiếu gắn đúng phiên đăng nhập', async () => {
    const page = await owner.get('/bot-test');
    const form = { form_token: formToken(page), kind: 'support', lang: 'vi', recipient: 'owner' };
    const another = cms.newClient(); await another.login('chushop', PASS); await another.get('/bot-test');
    assert.equal((await another.post('/bot-test/send', form)).status, 400);
    let release;
    hold = new Promise(resolve => { release = resolve; });
    const count = sent.length;
    const entered = new Promise(resolve => { onSend = resolve; });
    const first = owner.post('/bot-test/send', form);
    const second = owner.post('/bot-test/send', form);
    await entered;
    release(); hold = null; onSend = null;
    const responses = await Promise.all([first, second]);
    assert.ok(responses.every(response => response.status === 303));
    assert.equal(sent.length, count + 1);
});

test('bấm nút kiểm thử chỉ hiện thông báo, không tạo đơn hoặc thay ngôn ngữ', async () => {
    const actions = [];
    require('../src/commands/home')({ on: () => {}, action: (pattern, fn) => actions.push({ pattern, fn }) });
    const action = actions.find(item => String(item.pattern).includes('testpreview'));
    const before = businessState();
    let reply;
    await action.fn({ match: ['testpreview_zh', 'zh'], from: { id: 333 }, answerCbQuery: async text => { reply = text; } });
    assert.ok(reply.includes('测试'));
    assert.equal(businessState(), before);
});


test('menu thử mở được nội dung hỗ trợ và giá sỉ đúng ngôn ngữ, mọi nút con vẫn là nút thử', async () => {
    const actions = [];
    require('../src/commands/home')({ on: () => {}, action: (pattern, fn) => actions.push({ pattern, fn }) });
    const action = actions.find(item => String(item.pattern).includes('testpreview'));
    const before = businessState();
    for (const detail of ['support', 'wholesale']) {
        let text, extra;
        await action.fn({ match: ['testpreview_zh_' + detail, 'zh', detail], answerCbQuery: async () => {},
            replyWithHTML: async (message, options) => { text = message; extra = options; } });
        assert.ok(text.includes('KIỂM THỬ'));
        for (const button of extra.reply_markup.inline_keyboard.flat()) assert.ok(button.callback_data.startsWith('testpreview_zh'));
    }
    assert.equal(businessState(), before);
});


test('tin thử sản phẩm dùng ảnh có sẵn và không thay mã ảnh lưu trong dữ liệu', async () => {
    db.prepare('INSERT INTO product_images(product_id,mime,data,tg_file_id) VALUES(?,?,?,?)').run(productId,'image/png',Buffer.from('fake-image'),'fake-file-id');
    await send({kind:'product',product_id:String(productId),lang:'zh'});
    const last = sent.at(-1);
    assert.equal(last.photo,'fake-file-id');
    assert.ok(last.extra.caption.includes('1.50 USDT'));
    assert.equal(db.prepare('SELECT tg_file_id FROM product_images WHERE product_id=?').get(productId).tg_file_id,'fake-file-id');
});

test('tạo báo cáo tự nhập Việt–Trung, không ghi số liệu vào dữ liệu thật và chống gửi trùng', async () => {
    const page=await owner.get('/bot-test?kind=report');
    assert.ok(page.text.includes('value="report" selected'));
    assert.ok(page.text.includes('name="report_starts"') && page.text.includes('Tạo và gửi báo cáo'));
    const before=businessState();
    for(const lang of ['vi','zh']) {
        const p=await owner.get('/bot-test');
        const form={form_token:formToken(p),recipient:'owner',kind:'report',lang,report_orders:'4',report_buyers:'3',report_revenue:'300000',report_cost:'200000',report_starts:'19',report_uniqueUsers:'11',report_newUsers:'6'};
        const count=sent.length;
        const r=await owner.post('/bot-test/send',form);
        assert.equal(r.status,303);
        const last=sent.at(-1);
        assert.ok(last.text.includes(lang==='vi'?'BÁO CÁO BÁN HÀNG':'销售报告'));
        assert.ok(last.text.includes('<b>19</b>') && last.text.includes('<b>11</b>') && last.text.includes('100.000đ'));
        assert.ok(!last.text.includes('KIỂM THỬ') && !last.text.includes('DỮ LIỆU GIẢ'));
        await owner.post('/bot-test/send',form);
        assert.equal(sent.length,count+1);
        assert.ok((await owner.get(r.location)).text.includes('Gửi thành công'));
    }
    assert.equal(businessState(),before);
});

test('báo cáo tự nhập chặn số âm, số lẻ, vượt giới hạn và số khách lớn hơn số lượt', async () => {
    const before=businessState(), count=sent.length;
    for(const extra of [{report_starts:'-1'},{report_starts:'1.5'},{report_starts:'1000001'},{report_starts:'1',report_uniqueUsers:'2'},{report_orders:'1',report_buyers:'2'}]) {
        assert.equal((await send({kind:'report',...extra})).status,400);
    }
    assert.equal(sent.length,count);
    assert.equal(businessState(),before);
});
