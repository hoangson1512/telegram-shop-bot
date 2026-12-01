const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-release-')), 'release.db');
process.env.BOT_TOKEN = 'fake';
process.env.ADMIN_ID = '111';
process.env.APP_VERSION = '1.0.0';
process.env.RELEASE_SHOP = '';
process.env.RELEASE_SHOP_VERSION = '0.0.0';
process.env.RELEASE_GITHUB_TOKEN = 'fake-read-only-token';
process.env.SEED_SAMPLE = '0';
const db = require('../src/database');
const settings = require('../src/services/settingsService');
const service = require('../src/services/releaseService');
const staffService = require('../src/services/staffService');
const { startTestCms } = require('./helpers/cmsClient');
const sent = [];
let rows = [], requests = 0, blocked = false, apiCode = 200, cms, owner, staff;
const bot = { telegram: { sendMessage: async (id, text) => {
    if (blocked && id === 222) throw new Error('bot blocked');
    sent.push({ id, text });
} } };
const fixture = (tag, extra = {}) => ({
    tag_name: tag, target_commitish: 'main', draft: false, prerelease: false,
    published_at: '2026-12-01T00:00:00Z', body: service.TESTED_MARKER + '\nSửa lỗi đã kiểm thử', ...extra,
});
const fakeFetch = async (url, options) => {
    requests++;
    assert.ok(url.startsWith('https://api.github.com/repos/hoangson1512/telegram-shop-bot/releases?'));
    assert.equal(options.headers.Authorization, 'Bearer fake-read-only-token');
    assert.equal(options.redirect, 'error');
    return { ok: apiCode === 200, status: apiCode, json: async () => rows };
};

test.before(async () => {
    staffService.create({ username: 'chushop', password: 'Fake-Password-For-Test-1', role: 'owner', telegramId: '222' });
    staffService.create({ username: 'nhanvien', password: 'Fake-Password-For-Test-1', role: 'staff', telegramId: '333' });
    cms = await startTestCms({ bot });
    owner = cms.newClient(); await owner.login('chushop', 'Fake-Password-For-Test-1');
    staff = cms.newClient(); await staff.login('nhanvien', 'Fake-Password-For-Test-1');
});
test.after(async () => { await cms.close(); });
test.beforeEach(() => {
    db.prepare("DELETE FROM settings WHERE key LIKE 'release_%'").run();
    rows = []; requests = 0; sent.length = 0; apiCode = 200; blocked = false;
    service.setFetch(fakeFetch);
});

test('chỉ bản chính thức của main có xác nhận kiểm thử được xét, so sánh đúng phiên bản', async () => {
    rows = [fixture('v9.0.0', { draft: true }), fixture('v8.0.0', { prerelease: true }),
        fixture('v7.0.0', { body: 'chưa kiểm thử' }), fixture('v6.0.0', { target_commitish: 'shop-aiera' }),
        fixture('v4.0.0-beta'), fixture('v1.0.0'), fixture('v0.9.0')];
    const state = await service.check(bot, { force: true });
    assert.equal(state.available, false);
    assert.equal(state.latest.version, '1.0.0');
    assert.equal(sent.length, 0);
    assert.equal(service.compareVersions('v1.10.0', '1.9.0'), 1);
    assert.equal(service.compareVersions('1.0.0', '1.0.0'), 0);
    assert.equal(service.compareVersions('1.0.0-beta', '1.0.0'), null);
});

test('báo bản mới cho chủ shop, ghi nhớ bản đã báo và không sửa dữ liệu kinh doanh', async () => {
    const before = JSON.stringify(['orders', 'stock', 'users', 'wallet_transactions', 'payment_transactions']
        .map(table => db.prepare(`SELECT * FROM ${table}`).all()));
    rows = [fixture('v1.2.0'), fixture('v1.10.0')];
    const state = await service.check(bot, { force: true });
    assert.equal(state.latest.version, '1.10.0');
    assert.equal(state.available, true);
    assert.deepEqual(sent.map(message => message.id), [111, 222]);
    assert.ok(sent.every(message => message.text.includes('Bản đang chạy của luồng này: 1.0.0')));
    await service.check(bot);
    assert.equal(requests, 1, 'kiểm tra tự động có khoảng nghỉ');
    await service.check(bot, { force: true });
    assert.equal(sent.length, 2, 'cùng bản không gửi lại');
    assert.equal(JSON.stringify(['orders', 'stock', 'users', 'wallet_transactions', 'payment_transactions']
        .map(table => db.prepare(`SELECT * FROM ${table}`).all())), before);
});

test('khởi động lại vẫn nhớ bản đã báo, phiên bản đang chạy được chốt lúc nạp module', async () => {
    rows = [fixture('v1.1.0')];
    await service.check(bot, { force: true });
    const key = require.resolve('../src/services/releaseService');
    const originalModule = require.cache[key];
    try {
        delete require.cache[key];
        const restarted = require(key); restarted.setFetch(fakeFetch);
        await restarted.check(bot, { force: true });
        assert.equal(sent.length, 2);
        process.env.APP_VERSION = '9.0.0';
        assert.equal(restarted.status().currentVersion, '1.0.0');
    } finally {
        require.cache[key] = originalModule;
        process.env.APP_VERSION = '1.0.0';
    }
});

test('người chặn bot được thử lại, người đã nhận không bị gửi lại', async () => {
    rows = [fixture('v1.1.0')]; blocked = true;
    await service.check(bot, { force: true });
    assert.equal(sent.length, 1);
    assert.ok(service.status().notifyError.includes('1 thông báo'));
    blocked = false;
    await service.check(bot, { force: true });
    assert.deepEqual(sent.map(message => message.id), [111, 222]);
    assert.equal(service.status().notifyError, '');
});

test('mất quyền GitHub vẫn giữ thông báo đã đọc, lỗi được che và thiếu token không gọi mạng', async () => {
    rows = [fixture('v1.1.0')]; await service.check(bot, { force: true });
    apiCode = 401;
    const state = await service.check(bot, { force: true });
    assert.equal(state.available, true);
    assert.ok(state.error.includes('Token GitHub'));
    assert.ok(!state.error.includes(process.env.RELEASE_GITHUB_TOKEN));
    delete process.env.RELEASE_GITHUB_TOKEN;
    try {
        const before = requests;
        assert.equal((await service.check(bot, { force: true })).configured, false);
        assert.equal(requests, before);
    } finally { process.env.RELEASE_GITHUB_TOKEN = 'fake-read-only-token'; }
    settings.set('release_repository', 'other/repo');
    settings.set('release_latest', JSON.stringify({version:'9.9.9',url:'https://example.com',notes:'old'}));
    assert.equal((await service.check(bot,{force:true})).latest,null,'lỗi không lấy cache từ repo khác');
});

test('đọc được bản đã kiểm thử ở trang sau và hai lần kiểm tra đồng thời không gửi trùng', async () => {
    let releaseFetch;
    service.setFetch(async url => {
        requests++;
        if (url.endsWith('page=1')) {
            await new Promise(resolve => { releaseFetch = resolve; });
            return { ok: true, json: async () => Array.from({ length: 100 }, (_, index) => fixture('v0.0.' + index, { body: '' })) };
        }
        return { ok: true, json: async () => [fixture('v1.1.0')] };
    });
    const first = service.check(bot, { force: true });
    const second = service.check(bot, { force: true });
    releaseFetch();
    await Promise.all([first, second]);
    assert.equal(requests, 2);
    assert.equal(sent.length, 2);
});

test('CMS hiện bản mới cho chủ shop, nhân viên không xem thông báo hay tự kiểm tra được', async () => {
    rows = [fixture('v1.1.0', { body: service.TESTED_MARKER + '\n<script>ghi chú</script>' })];
    await service.check(bot, { force: true });
    const page = await owner.get('/settings');
    assert.ok(page.text.includes('Có phiên bản mới'));
    assert.ok(page.text.includes('id="phien-ban"'));
    assert.ok(page.text.includes('&lt;script&gt;ghi chú&lt;/script&gt;'));
    assert.ok(!page.text.includes('fake-read-only-token'));
    const staffPage = await staff.get('/');
    assert.ok(!staffPage.text.includes('Có phiên bản mới'));
    assert.equal((await staff.post('/settings/releases/check')).status, 403);
    assert.equal((await owner.post('/settings/releases/check', {}, { csrf: false })).status, 403);
    assert.equal((await owner.post('/settings/releases/check')).status, 303);
    assert.equal(sent.length, 2);
});


async function asShop(shop, version, callback) {
    const key = require.resolve('../src/services/releaseService');
    const original = require.cache[key];
    const oldShop = process.env.RELEASE_SHOP, oldVersion = process.env.RELEASE_SHOP_VERSION;
    process.env.RELEASE_SHOP = shop; process.env.RELEASE_SHOP_VERSION = version;
    delete require.cache[key];
    try {
        const scoped = require(key); scoped.setFetch(fakeFetch);
        return await callback(scoped);
    } finally {
        require.cache[key] = original;
        process.env.RELEASE_SHOP = oldShop; process.env.RELEASE_SHOP_VERSION = oldVersion;
    }
}

test('Pikapu chỉ nhận main và riêng Pikapu, cùng số phiên bản vẫn báo đủ hai luồng', async () => {
    rows = [fixture('v1.1.0'),
        fixture('shop-pikapu-v1.1.0', {target_commitish:'shop-pikapu',body:service.TESTED_MARKER+' PRIVATE_PIKAPU_ONLY'}),
        fixture('shop-aiera-v99.0.0', {target_commitish:'shop-aiera',body:service.TESTED_MARKER+' PRIVATE_AIERA_ONLY'}),
        fixture('v9.0.0', {target_commitish:'shop-pikapu'}),
        fixture('shop-pikapu-vv9.0.0', {target_commitish:'shop-pikapu'}),
        fixture('shop-aiera-v2.0.0', {target_commitish:'shop-pikapu'}),
        fixture('shop-pikapu-v8.0.0', {target_commitish:'shop-pikapu',draft:true}),
        fixture('shop-pikapu-v7.0.0', {target_commitish:'shop-pikapu',prerelease:true}),
        fixture('shop-pikapu-v6.0.0', {target_commitish:'shop-pikapu',body:'Chưa kiểm thử'})];
    await asShop('shop-pikapu','1.0.0',async scoped=>{
        const state=await scoped.check(bot,{force:true});
        assert.deepEqual(state.updates.map(item=>item.channel),['main','shop-pikapu']);
        assert.equal(sent.length,4);
        assert.ok(sent.some(item=>item.text.includes('Bản chung')));
        assert.ok(sent.some(item=>item.text.includes('Riêng Pikapu')));
        assert.ok(!sent.some(item=>item.text.includes('PRIVATE_AIERA_ONLY')));
        await scoped.check(bot,{force:true});assert.equal(sent.length,4);
        const page=await owner.get('/settings');
        assert.ok(page.text.includes('PRIVATE_PIKAPU_ONLY'));
        assert.ok(!page.text.includes('PRIVATE_AIERA_ONLY'));
    });
});

test('Aiera chỉ nhận đúng bản riêng và common vẫn hiện khi phiên bản riêng cao hơn', async () => {
    rows=[fixture('v1.2.0'),fixture('shop-aiera-v5.0.0',{target_commitish:'shop-aiera'}),fixture('shop-pikapu-v99.0.0',{target_commitish:'shop-pikapu'})];
    await asShop('shop-aiera','5.0.0',async scoped=>{
        const state=await scoped.check(bot,{force:true});
        assert.deepEqual(state.releases.map(item=>item.channel),['main','shop-aiera']);
        assert.deepEqual(state.updates.map(item=>item.channel),['main']);
        assert.equal(sent.length,2);
    });
    rows.push(fixture('shop-aiera-v5.0.1',{target_commitish:'shop-aiera'}));
    await asShop('shop-aiera','5.0.0',async scoped=>{
        const state=await scoped.check(bot,{force:true});
        assert.deepEqual(state.updates.map(item=>item.channel),['main','shop-aiera']);
        assert.equal(sent.length,4);
        assert.ok(sent.at(-1).text.includes('Riêng Aiera'));
    });
});

test('đổi nhận diện shop không giữ thông báo riêng của shop trước, nhận diện sai bị chặn', async () => {
    rows=[fixture('shop-pikapu-v1.1.0',{target_commitish:'shop-pikapu'}),fixture('shop-aiera-v1.2.0',{target_commitish:'shop-aiera'})];
    await asShop('shop-pikapu','0.0.0',async scoped=>{await scoped.check(bot,{force:true});});
    await asShop('shop-aiera','0.0.0',async scoped=>{
        assert.equal(scoped.status().available,false,'không dùng cache Pikapu');
        const state=await scoped.check(bot);
        assert.deepEqual(state.updates.map(item=>item.channel),['shop-aiera']);
    });
    const before=requests;
    await asShop('shop-other','0.0.0',async scoped=>{
        const state=await scoped.check(bot,{force:true});
        assert.ok(state.error.includes('RELEASE_SHOP cần là'));
        assert.equal(state.available,false);
    });
    assert.equal(requests,before);
});

test('tương thích cache main và dấu đã báo từ phiên bản cũ', async () => {
    settings.set('release_repository','hoangson1512/telegram-shop-bot');
    settings.set('release_latest',JSON.stringify({version:'1.1.0',notes:'Cũ',url:'https://github.com/hoangson1512/telegram-shop-bot/releases/tag/v1.1.0'}));
    for(const id of [111,222])settings.set('release_notified:hoangson1512/telegram-shop-bot:1.1.0:'+id,'1');
    assert.equal(service.status().available,true);
    rows=[fixture('v1.1.0')];await service.check(bot,{force:true});
    assert.equal(sent.length,0);
});
