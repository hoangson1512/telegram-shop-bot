const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DB_PATH=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'aiera-update-')),'test.db');
process.env.BOT_TOKEN='fake';process.env.ADMIN_ID='111';process.env.SEED_SAMPLE='0';
const {runUpdate,backupDatabase,createNoticeStore,broadcastUpdateNotice,NOTICE_TEXT}=require('../scripts/aiera-update');
const update=require('../src/services/aieraUpdate');
const db=require('../src/database');
const staff=require('../src/services/staffService');
const {startTestCms}=require('./helpers/cmsClient');
const SHA='a'.repeat(40);

function fake(failAt) {
    const calls=[], states=[], business={pendingOrder:123,wallet:50000,config:'unchanged'}, backups=[];
    let source='old',running=true;
    const io={};
    for(const name of ['lock','verify','backup','prepare','idle','stop','switch','start','healthy','rollback','unlock'])io[name]=async()=>{
        calls.push(name);
        if(name==='stop')running=false;
        if(name===failAt){failAt=null;throw Error('fake failure');}
        if(name==='backup')backups.push(JSON.stringify(business));
        if(name==='prepare')return {commit:SHA};
        if(name==='switch')source='new';
        if(name==='rollback')source='old';
        if(name==='start')running=true;
    };
    io.state=async state=>states.push(state);
    io.notify=async(stage)=>{calls.push('notify:'+stage);return {sent:3,blocked:0,unknown:0,failed:0};};
    return {io,calls,states,business,backups,get source(){return source;},get running(){return running;}};
}
test('chuẩn bị khi bot còn chạy, chờ tác vụ, backup cuối trước chuyển, giữ đơn/ví/cấu hình', async()=>{
    const f=fake();const before=JSON.stringify(f.business);
    await runUpdate(f.io);
    assert.deepEqual(f.calls,['lock','verify','backup','prepare','notify:before','idle','stop','backup','switch','start','healthy','notify:after','unlock']);
    assert.deepEqual(f.states.map(s=>s.phase),['preparing','notifying','draining','switching','checking','announcing','done']);
    assert.equal(JSON.stringify(f.business),before);assert.equal(f.backups.length,2);
    assert.equal(f.running,true);assert.equal(f.source,'new');
});
test('backup/chuẩn bị/chờ tác vụ lỗi thì không dừng bot; không có bản mới thì không restart', async()=>{
    for(const step of ['verify','backup','prepare','idle']){
        const f=fake(step);await assert.rejects(runUpdate(f.io));
        assert.ok(!f.calls.includes('stop'));assert.equal(f.running,true);assert.equal(f.states.at(-1).phase,'failed');
    }
    const f=fake();f.io.prepare=async()=>({commit:SHA,unchanged:true});await runUpdate(f.io);
    assert.ok(!f.calls.includes('stop'));assert.equal(f.states.at(-1).phase,'unchanged');
});
test('bản mới lỗi sức khỏe thì trở về code cũ, không ghi đè database', async()=>{
    const f=fake('healthy'), before=JSON.stringify(f.business);
    await assert.rejects(runUpdate(f.io));
    assert.equal(f.source,'old');assert.equal(f.running,true);assert.equal(f.states.at(-1).rollbackOk,true);
    assert.equal(JSON.stringify(f.business),before);assert.ok(!f.calls.includes('restoreDatabase'));
});
test('stop lỗi vẫn thử khôi phục dịch vụ; khóa trùng không chạm tác vụ khác', async()=>{
    const f=fake('stop');await assert.rejects(runUpdate(f.io));assert.ok(f.calls.includes('start'));assert.equal(f.running,true);
    const locked=fake('lock');await assert.rejects(runUpdate(locked.io));assert.deepEqual(locked.calls,['lock']);
});
test('backup cuối lỗi khởi động lại code cũ; rollback lỗi giữ trạng thái cần kiểm tra', async()=>{
    const f=fake();let backups=0;
    f.io.backup=async()=>{if(++backups===2)throw Error('disk full');};
    await assert.rejects(runUpdate(f.io));assert.ok(!f.calls.includes('switch'));assert.equal(f.running,true);
    const bad=fake();bad.io.healthy=async()=>{throw Error('not ready');};
    await assert.rejects(runUpdate(bad.io));assert.equal(bad.states.at(-1).rollbackOk,false);assert.equal(bad.states.at(-1).blocked,true);
});
test('drain chặn tác vụ mới nhưng chờ tác vụ cũ hoàn tất; mặc định không ảnh hưởng Pikapu', async()=>{
    let phase='preparing', release;
    const gate=update.createGate(()=>true,()=>({phase}));
    const first=gate.run(()=>new Promise(r=>{release=r;}));assert.equal(gate.status().active,1);
    phase='draining';let ran=false;
    assert.equal(await gate.run(()=>{ran=true;},'skip'),'skip');assert.equal(ran,false);
    assert.equal(gate.status().active,1);release();await first;assert.equal(gate.status().active,0);
    phase='done';await gate.run(()=>{ran=true;});assert.equal(ran,true);
    const off=update.createGate(()=>false,()=>({phase:'draining'}));assert.equal(await off.run(()=>42),42);
});
test('bấm cập nhật đồng thời chỉ khởi chạy một job, có thời gian chống nhấp lại', async()=>{
    let count=0, release, now=100000;
    const requester=update.createRequester(()=>({enabled:true}),()=>{count++;return new Promise(r=>release=r);},()=>now);
    const first=requester.request();
    await assert.rejects(requester.request(),/Đã có/);assert.equal(count,1);
    release();await first;await assert.rejects(requester.request(),/Đã có/);
    now+=31000;assert.equal(requester.busy(),false);
    await assert.rejects(update.createRequester(()=>({enabled:false}),()=>{throw Error('must not run');}).request(),/chưa sẵn sàng/);
});
test('bot trả lời đang chuyển bản, không xử lý đơn mới; tác vụ lỗi vẫn giải phóng bộ đếm', async()=>{
    const gate=update.createGate(()=>true,()=>({phase:'draining'}));
    const replies=[];let ran=false;
    await update.botMiddleware(gate)({reply:async text=>replies.push(text)},()=>{ran=true;});
    assert.equal(ran,false);assert.equal(replies.length,1);
    const open=update.createGate(()=>false);
    await assert.rejects(open.run(()=>{throw Error('fake');}));assert.equal(open.status().active,0);
});
test('thông báo cập nhật Việt–Trung giữ đơn và số dư, callback không vượt giới hạn Telegram', async()=>{
    const gate=update.createGate(()=>true,()=>({phase:'draining'}));
    const userId=9090;
    db.prepare("INSERT INTO users(telegram_id,full_name,language) VALUES(?,?,'zh')").run(userId,'Khách giả Trung');
    let text, options;
    await update.botMiddleware(gate)({from:{id:userId},callbackQuery:{data:'product_1'},answerCbQuery:async(t,o)=>{text=t;options=o;}},()=>{throw Error('không được mua');});
    assert.equal(text,update.updateNotice('zh',true));assert.equal(options.show_alert,true);
    for(const lang of ['vi','zh'])assert.ok(update.updateNotice(lang,true).length<=200);
    assert.ok(update.updateNotice('vi').includes('tiếp tục kiểm tra thanh toán'));
    assert.ok(update.updateNotice('zh').includes('继续核对付款'));
});

let cms,owner,employee,requests=0;
const PASS='Fake-Owner-Password-123';
const originalStatus=update.status, originalRequest=update.request;
test.before(async()=>{
    staff.create({username:'owner',password:PASS,role:'owner'});
    staff.create({username:'staff',password:PASS,role:'staff'});
    update.status=()=>({enabled:true,busy:false,phase:'idle',label:'Sẵn sàng',commit:'',updatedAt:''});
    update.request=async()=>{requests++;};
    cms=await startTestCms();owner=cms.newClient();await owner.login('owner',PASS);
    employee=cms.newClient();await employee.login('staff',PASS);
});
test.after(async()=>{update.status=originalStatus;update.request=originalRequest;await cms.close();});
test('CMS chỉ chủ shop + CSRF + xác nhận; không cho truyền lệnh hay nhánh tùy ý', async()=>{
    const page=await owner.get('/settings');assert.equal(page.status,200);assert.ok(page.text.includes('Sao lưu và cập nhật Aiera'));
    assert.equal((await employee.post('/settings/aiera-update',{password:PASS})).status,403);
    assert.equal((await owner.post('/settings/aiera-update',{password:PASS},{csrf:false})).status,403);
    await owner.get('/settings');
    assert.equal((await owner.post('/settings/aiera-update',{password:'wrong'})).status,400);assert.equal(requests,0);
    const before=db.prepare('SELECT COUNT(*) n FROM orders').get().n;
    const r=await owner.post('/settings/aiera-update',{password:PASS,branch:'shop-pikapu',command:'rm -rf /'});
    assert.equal(r.status,303);assert.equal(requests,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,before);
});
test('health chỉ sẵn sàng khi bot đã launch và không lộ token/config', async()=>{
    const page=await cms.newClient().get('/healthz');assert.equal(page.status,503);assert.equal(JSON.parse(page.text).ready,false);
    assert.ok(!page.text.includes('BOT_TOKEN'));
});
test('helper/installer chỉ điều khiển Aiera, khóa GitHub chỉ đọc, không tự chạy khi import',()=>{
    const text=fs.readFileSync(path.join(__dirname,'../scripts/aiera-update.js'),'utf8');
    assert.ok(text.includes("'refs/heads/shop-aiera'"));assert.ok(text.includes("'aiera.service'"));
    assert.ok(!text.includes('pikapu.service'));
    const installer=fs.readFileSync(path.join(__dirname,'../scripts/install-aiera-updater.sh'),'utf8');
    assert.ok(installer.includes("action.lookup('unit') === 'aiera-update.service'"));
    assert.ok(installer.includes("subject.user === 'shopbot-aiera'"));
    assert.ok(installer.includes("action.lookup('verb') === 'start'"));
    assert.ok(!installer.includes('NoNewPrivileges=false'));
    assert.ok(!installer.includes('systemctl restart'));
});
test('quyền polkit chỉ cho người chạy Aiera bắt đầu job cập nhật Aiera, không cho dừng Pikapu',()=>{
    const script=fs.readFileSync(path.join(__dirname,'../scripts/install-aiera-updater.sh'),'utf8');
    const rule=script.match(/polkit\.addRule\([\s\S]+?\n\}\);/)[0];
    let policy;
    require('vm').runInNewContext(rule,{polkit:{addRule:fn=>{policy=fn;},Result:{YES:'yes'}}});
    const action=(unit,verb)=>({id:'org.freedesktop.systemd1.manage-units',lookup:key=>key==='unit'?unit:verb});
    assert.equal(policy(action('aiera-update.service','start'),{user:'shopbot-aiera'}),'yes');
    for(const [unit,verb,user] of [['pikapu.service','stop','shopbot-aiera'],['aiera.service','restart','shopbot-aiera'],['aiera-update.service','stop','shopbot-aiera'],['aiera-update.service','start','other']]) {
        assert.equal(policy(action(unit,verb),{user}),undefined);
    }
});
test('backup SQLite thật trên dữ liệu giả giữ đơn chờ, số dư và cấu hình; kiểm tra giải mã',async()=>{
    const DB=require('better-sqlite3'),crypto=require('../src/utils/backupCrypto'),z=require('zlib');
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'aiera-backup-')), database=path.join(directory,'fake.db');
    const fixture=new DB(database);
    fixture.exec("CREATE TABLE orders(id INTEGER,status TEXT); INSERT INTO orders VALUES(17,'pending'); CREATE TABLE wallet(balance INTEGER); INSERT INTO wallet VALUES(50000); CREATE TABLE settings(value TEXT); INSERT INTO settings VALUES('fake-aiera-config')");
    const before=fixture.serialize();fixture.close();
    const file=await backupDatabase({DB,crypto,database,directory,pass:'Fake-Backup-Password-123'});
    const restored=path.join(directory,'restored.db');
    fs.writeFileSync(restored,z.gunzipSync(crypto.decrypt(fs.readFileSync(file),'Fake-Backup-Password-123')));
    const copy=new DB(restored,{readonly:true});
    assert.equal(copy.pragma('quick_check',{simple:true}),'ok');
    assert.deepEqual(copy.prepare('SELECT * FROM orders').all(),[{id:17,status:'pending'}]);
    assert.equal(copy.prepare('SELECT balance FROM wallet').get().balance,50000);
    assert.equal(copy.prepare('SELECT value FROM settings').get().value,'fake-aiera-config');copy.close();
    const unchanged=new DB(database,{readonly:true});assert.ok(unchanged.serialize().equals(before));unchanged.close();
    assert.ok(!fs.readdirSync(directory).some(name=>name.startsWith('.update-')),'không để lại snapshot chưa mã hóa');
    await assert.rejects(backupDatabase({DB,crypto,database,directory,pass:''}),/mật khẩu/);
});

test('gửi trước/sau tới toàn bộ khách Việt–Trung, lưu chống trùng qua lần mở lại ledger',async()=>{
    const DB=require('better-sqlite3');
    const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'aiera-notices-')),'notices.db');
    let store=createNoticeStore(DB,file);
    const customers=[{telegram_id:1,language:'vi'},{telegram_id:2,language:'zh'},{telegram_id:3,language:null},{telegram_id:1,language:'zh'},{telegram_id:-100,language:'vi'}];
    const sent=[],sleep=async()=>{};
    const send=async(id,text)=>{sent.push({id,text});return {kind:'sent',messageId:sent.length};};
    const result=await broadcastUpdateNotice({campaign:SHA,stage:'before',customers,store,send,sleep});
    assert.deepEqual(result,{sent:3,blocked:0,unknown:0,failed:0});
    assert.deepEqual(sent.map(r=>r.id),[1,2,3]);
    assert.equal(sent[0].text,NOTICE_TEXT.before.vi);assert.equal(sent[1].text,NOTICE_TEXT.before.zh);assert.equal(sent[2].text,NOTICE_TEXT.before.vi);
    store.close();store=createNoticeStore(DB,file);
    try {
        await broadcastUpdateNotice({campaign:SHA,stage:'before',customers,store,send,sleep});assert.equal(sent.length,3);
        await broadcastUpdateNotice({campaign:SHA,stage:'after',customers,store,send,sleep});assert.equal(sent.length,6);
        assert.equal(sent[4].text,NOTICE_TEXT.after.zh);
        await broadcastUpdateNotice({campaign:SHA,stage:'after',customers,store,send,sleep});assert.equal(sent.length,6);
        await broadcastUpdateNotice({campaign:'b'.repeat(40),stage:'before',customers,store,send,sleep});assert.equal(sent.length,9,'đợt cập nhật mới được thông báo riêng');
    } finally {store.close();}
});

test('khách chặn bot, timeout, gửi dở khi crash không bị gửi lại; 429 chờ rồi thử đúng người',async()=>{
    const DB=require('better-sqlite3'),file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'aiera-rate-')),'notices.db');
    const store=createNoticeStore(DB,file),calls=[],waits=[];let attempts=0;
    const customers=[1,2,3,4].map(telegram_id=>({telegram_id,language:'vi'}));
    store.put(SHA,'before',4,'sending'); // Telegram có thể đã nhận trước khi tiến trình cũ thoát.
    const send=async(id)=>{
        calls.push(id);
        if(id===1)return {kind:'blocked'};
        if(id===2)throw Error('network timeout');
        if(++attempts===1)return {kind:'retry',retryAfter:2};
        return {kind:'sent',messageId:123};
    };
    try {
        const result=await broadcastUpdateNotice({campaign:SHA,stage:'before',customers,store,send,sleep:async ms=>waits.push(ms)});
        assert.deepEqual(result,{sent:1,blocked:1,unknown:2,failed:0});
        assert.deepEqual(calls,[1,2,3,3]);assert.ok(waits.includes(2000));
        const count=calls.length;
        await broadcastUpdateNotice({campaign:SHA,stage:'before',customers,store,send,sleep:async()=>{}});
        assert.equal(calls.length,count,'không thử lại các trường hợp có nguy cơ gửi trùng');
    } finally {store.close();}
});

test('thông báo sau chỉ gửi khi bot khỏe; lỗi gửi sau không dừng/rollback bot đã mở lại',async()=>{
    const failed=fake('healthy');await assert.rejects(runUpdate(failed.io));
    assert.ok(failed.calls.includes('notify:before'));assert.ok(!failed.calls.includes('notify:after'));
    assert.ok(failed.calls.includes('notify:rollback'));assert.equal(failed.running,true);
    const good=fake();good.io.notify=async(stage)=>{good.calls.push('notify:'+stage);if(stage==='after')throw Error('Telegram down');return {sent:2};};
    await runUpdate(good.io);assert.equal(good.source,'new');assert.equal(good.running,true);
    assert.equal(good.states.at(-1).phase,'done');assert.equal(good.states.at(-1).noticeError,true);
    assert.equal(good.calls.filter(c=>c==='stop').length,1);assert.ok(!good.calls.includes('rollback'));
    const unchanged=fake();unchanged.io.prepare=async()=>({commit:SHA,unchanged:true});await runUpdate(unchanged.io);
    assert.ok(!unchanged.calls.some(c=>c.startsWith('notify:')),'không thông báo khi không có bản mới');
});

test('không báo cập nhật thành công nếu bot chưa hồi phục; lỗi ledger sau mở lại không rollback code',async()=>{
    const bad=fake();bad.io.healthy=async()=>{throw Error('not ready');};await assert.rejects(runUpdate(bad.io));
    assert.ok(!bad.calls.includes('notify:after'));assert.ok(!bad.calls.includes('notify:rollback'));
    assert.equal(bad.states.at(-1).blocked,true);
    const healthy=fake(), save=healthy.io.state;let fail=true;
    healthy.io.state=async state=>{if(state.phase==='done'&&fail){fail=false;throw Error('disk full');}await save(state);};
    await assert.rejects(runUpdate(healthy.io));
    assert.equal(healthy.source,'new');assert.equal(healthy.running,true);assert.ok(!healthy.calls.includes('rollback'));
});
