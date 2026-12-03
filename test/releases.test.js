// Chức năng thông báo phiên bản đã được gỡ, kể cả khi còn cấu hình cũ.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shop-no-release-')), 'test.db');
process.env.BOT_TOKEN = 'fake';
process.env.ADMIN_ID = '111';
process.env.SEED_SAMPLE = '0';
process.env.RELEASE_GITHUB_TOKEN = 'fake-unused-token';
const staff = require('../src/services/staffService');
const settings = require('../src/services/settingsService');
const { startTestCms } = require('./helpers/cmsClient');

test('CMS không còn mục phiên bản, banner và đường dẫn kiểm tra dù còn cache cũ', async () => {
    staff.create({username:'owner',password:'Fake-Password-Test-123',role:'owner'});
    settings.set('release_latest', JSON.stringify({version:'99.0.0',notes:'Old cache'}));
    settings.set('release_catalog', JSON.stringify([{version:'99.0.0',channel:'main'}]));
    const sent=[];
    const cms=await startTestCms({bot:{telegram:{sendMessage:async(...args)=>sent.push(args)}}});
    try {
        const owner=cms.newClient();
        await owner.login('owner','Fake-Password-Test-123');
        for (const url of ['/', '/settings']) {
            const page=await owner.get(url);
            assert.equal(page.status,200);
            assert.ok(!page.text.includes('Có phiên bản mới'));
            assert.ok(!page.text.includes('Phiên bản và cập nhật'));
            assert.ok(!page.text.includes('/settings/releases/check'));
        }
        const result=await owner.post('/settings/releases/check',{});
        assert.equal(result.status,404);
        assert.equal(sent.length,0);
    } finally { await cms.close(); }
});

test('bot không khởi chạy kiểm tra Release và mẫu cấu hình không yêu cầu token GitHub', () => {
    const root=path.join(__dirname,'..');
    assert.ok(!fs.readFileSync(path.join(root,'src/bot.js'),'utf8').includes('releaseService'));
    assert.ok(!fs.existsSync(path.join(root,'src/services/releaseService.js')));
    assert.ok(!fs.readFileSync(path.join(root,'.env.example'),'utf8').includes('RELEASE_GITHUB_TOKEN'));
});
