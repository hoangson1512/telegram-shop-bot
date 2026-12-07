#!/usr/bin/env node
// Chương trình được cài root-owned ngoài source; chỉ cập nhật dịch vụ aiera từ shop-aiera.
const fs = require('fs');
const path = require('path');
const SOURCE = '/opt/aiera/source', RELEASES = '/opt/aiera/releases';
const STATE = '/var/lib/aiera-updater', ENV = '/etc/shop-bot/aiera.env';
const DATABASE = '/var/lib/shop-bot/aiera/shop.db', BACKUPS = '/var/lib/shop-bot/aiera/backups';
const REPO = 'git@github.com:hoangson1512/telegram-shop-bot.git';

const NOTICE_TEXT = {
    before: {
        vi:'🛠 Shop sắp cập nhật hệ thống.\nTrong lúc chuyển phiên bản, shop sẽ tạm ngưng nhận đơn mới. Đơn đã tạo và số dư ví được giữ lại. Khi bot hoạt động trở lại, hệ thống tiếp tục kiểm tra thanh toán và xử lý đơn đủ điều kiện. Shop sẽ thông báo lại khi hoàn tất.',
        zh:'🛠 商店即将更新系统。\n切换版本期间将暂停接收新订单。已有订单和钱包余额会保留。机器人恢复后将继续核对付款并处理符合条件的订单。完成后会再次通知。',
    },
    after: {
        vi:'✅ Shop đã cập nhật xong và hoạt động trở lại.\nBạn có thể đặt đơn mới. Đơn đã tạo và số dư ví được giữ lại; bot tiếp tục kiểm tra thanh toán và xử lý đơn đủ điều kiện theo quy trình hiện tại.',
        zh:'✅ 商店已完成更新并恢复运行。\n现在可以提交新订单。已有订单和钱包余额会保留，机器人将继续核对付款并按现有流程处理符合条件的订单。',
    },
    rollback: {
        vi:'ℹ️ Đợt cập nhật chưa hoàn tất; shop đã hoạt động trở lại với phiên bản trước.\nBạn có thể tiếp tục sử dụng bot. Đơn và số dư ví được giữ lại; việc kiểm tra thanh toán tiếp tục theo quy trình hiện tại.',
        zh:'ℹ️ 本次更新尚未完成，商店已使用原版本恢复运行。\n您可以继续使用机器人。已有订单和钱包余额会保留，并继续按现有流程核对付款。',
    },
};

function createNoticeStore(DB, file) {
    if(!fs.existsSync(file)){const fd=fs.openSync(file,'wx',0o600);fs.closeSync(fd);}
    fs.chmodSync(file,0o600);
    const db=new DB(file);
    db.pragma('busy_timeout = 5000');
    db.exec(`CREATE TABLE IF NOT EXISTS notices(
        campaign TEXT NOT NULL, stage TEXT NOT NULL, user_id INTEGER NOT NULL,
        status TEXT NOT NULL, message_id INTEGER, updated_at INTEGER NOT NULL,
        PRIMARY KEY(campaign,stage,user_id))`);
    return {
        get:(campaign,stage,id)=>db.prepare('SELECT status,message_id FROM notices WHERE campaign=? AND stage=? AND user_id=?').get(campaign,stage,id),
        put:(campaign,stage,id,status,messageId=null)=>db.prepare(`INSERT INTO notices VALUES(?,?,?,?,?,?)
            ON CONFLICT(campaign,stage,user_id) DO UPDATE SET status=excluded.status,message_id=excluded.message_id,updated_at=excluded.updated_at`)
            .run(campaign,stage,id,status,messageId,Date.now()),
        close:()=>db.close(),
    };
}

async function broadcastUpdateNotice({campaign,stage,customers,store,send,sleep=ms=>new Promise(r=>setTimeout(r,ms))}) {
    if(!/^[a-f0-9]{40}$/.test(campaign) || !NOTICE_TEXT[stage])throw Error('Đợt thông báo không hợp lệ');
    const summary={sent:0,blocked:0,unknown:0,failed:0};
    const seen=new Set();
    for(const customer of customers){
        const id=Number(customer.telegram_id);
        if(!Number.isSafeInteger(id)||id<=0||seen.has(id))continue;
        seen.add(id);
        const receipt=store.get(campaign,stage,id);
        if(receipt && ['sent','blocked','rejected','unknown','sending'].includes(receipt.status)){
            const field=receipt.status==='sent'?'sent':receipt.status==='blocked'?'blocked':receipt.status==='rejected'?'failed':'unknown';
            summary[field]++;continue;
        }
        if(seen.size>1)await sleep(60); // Dưới 20 tin/giây cho mỗi bot.
        const text=NOTICE_TEXT[stage][customer.language==='zh'?'zh':'vi'];
        for(let attempt=0;attempt<3;attempt++){
            // Ghi TRƯỚC khi gửi. Nếu timeout/crash không rõ đã gửi hay chưa, không tự gửi lại gây trùng.
            store.put(campaign,stage,id,'sending');
            let result;
            try {result=await send(id,text);} catch(_){result={kind:'unknown'};}
            if(result?.kind==='sent'){
                store.put(campaign,stage,id,'sent',result.messageId);summary.sent++;break;
            }
            if(result?.kind==='retry' && Number.isFinite(result.retryAfter) && result.retryAfter>=0 && result.retryAfter<=300){
                store.put(campaign,stage,id,'retryable');
                if(attempt<2){await sleep(Math.max(1,result.retryAfter)*1000);continue;}
                summary.failed++;break;
            }
            if(result?.kind==='auth'){
                store.put(campaign,stage,id,'retryable');throw Error('Không xác thực được bot để gửi thông báo');
            }
            const status=result?.kind==='blocked'?'blocked':result?.kind==='rejected'?'rejected':'unknown';
            store.put(campaign,stage,id,status);
            summary[status==='blocked'?'blocked':status==='rejected'?'failed':'unknown']++;break;
        }
    }
    return summary;
}

async function backupDatabase({DB,crypto,database,directory,pass}) {
    if(!pass)throw Error('Thiếu mật khẩu backup');
    const stamp=new Date().toISOString().replace(/[:.]/g,'-')+'-'+require('crypto').randomBytes(4).toString('hex');
    const db=new DB(database,{readonly:true}), tmp=path.join(directory,'.update-'+stamp+'.db');
    try {
        await db.backup(tmp);fs.chmodSync(tmp,0o600);
        const z=require('zlib'),plain=fs.readFileSync(tmp),encrypted=crypto.encrypt(z.gzipSync(plain),pass);
        const file=path.join(directory,'before-update-'+stamp+'.db.gz.enc');
        fs.writeFileSync(file,encrypted,{mode:0o600,flag:'wx'});
        if(!z.gunzipSync(crypto.decrypt(fs.readFileSync(file),pass)).equals(plain))throw Error('Backup không hợp lệ');
        return file;
    } finally {db.close();if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}

async function runUpdate(io) {
    await io.lock();
    let stopped = false, switched = false, commit = '', noticeStarted = false, activated = false;
    try {
        await io.verify();
        await io.state({phase:'preparing'});
        await io.backup();
        const prepared = await io.prepare();
        commit = prepared.commit;
        if (prepared.unchanged) { await io.state({phase:'unchanged',commit}); return; }
        await io.state({phase:'notifying',commit});
        noticeStarted = true;
        const beforeNotice = await io.notify('before',commit);
        await io.state({phase:'draining',commit});
        await io.idle();
        stopped = true; await io.stop();
        await io.backup(); // Bản chụp cuối, sau khi mọi tác vụ đã dừng.
        await io.state({phase:'switching',commit});
        await io.switch(); switched = true;
        await io.start();
        await io.state({phase:'checking',commit});
        await io.healthy();
        await io.state({phase:'announcing',commit}); // Mở lại bot ngay sau khi đạt sức khỏe, không chờ gửi hết tin.
        activated = true;
        let afterNotice, noticeError=false;
        try {afterNotice=await io.notify('after',commit);} catch(_){noticeError=true;}
        await io.state({phase:'done',commit,beforeNotice,afterNotice,noticeError});
    } catch (error) {
        if(activated){
            // Bot đã mở lại cho khách: lỗi lưu/gửi thông báo không được dừng bot hay rollback code đang dùng.
            try {await io.state({phase:'done',commit,noticeError:true});} catch(_){}
            throw new Error('Bot đã hoạt động lại nhưng chưa lưu đủ kết quả thông báo.');
        }
        let rollbackOk = !stopped;
        if (stopped) {
            try { await io.state({phase:'rollback',commit}); } catch (_) { /* Vẫn cố bật lại code cũ dù ghi trạng thái bị lỗi. */ }
            try {
                if (switched) { await io.stop(); await io.rollback(); }
                await io.start(); await io.healthy(); rollbackOk = true;
            } catch (_) { rollbackOk = false; }
        } else if(noticeStarted) {
            try {await io.healthy();} catch(_){rollbackOk=false;}
        }
        // Không khôi phục DB tự động: tránh làm mất dữ liệu ghi sau khi khởi động.
        try { await io.state({phase:'failed',commit,rollbackOk,blocked:!rollbackOk}); } catch (_) { /* Nhật ký systemd vẫn báo lỗi. */ }
        if(noticeStarted && rollbackOk){
            let rollbackNotice, noticeError=false;
            try {
                await io.state({phase:'announcing',commit});
                rollbackNotice=await io.notify('rollback',commit);
            } catch(_){noticeError=true;}
            try {await io.state({phase:'failed',commit,rollbackOk,rollbackNotice,noticeError});} catch(_){}
        }
        throw new Error('Cập nhật Aiera không thành công; kiểm tra dịch vụ và nhật ký riêng của bộ cập nhật.');
    } finally { await io.unlock(); }
}

function realIO() {
    // Source và trạng thái phải đọc được bởi tài khoản dịch vụ; backup vẫn tạo riêng với mode 600.
    process.umask(0o022);
    const {execFile} = require('child_process');
    const stamp = () => new Date().toISOString().replace(/[:.]/g,'-');
    const command = (bin,args,options={}) => new Promise((resolve,reject) => execFile(bin,args,
        {timeout:120000,maxBuffer:2*1024*1024,...options},(error,stdout) => error ? reject(new Error('Lệnh cập nhật thất bại.')) : resolve(stdout.trim())));
    const systemctl = (...args) => command('/usr/bin/systemctl',[...args,'aiera.service']);
    const gitEnv = {...process.env, GIT_SSH_COMMAND:'ssh -i /root/.ssh/aiera_github -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519'};
    let target, previous, lockFd, noticeStore;
    const state = data => {
        const tmp=path.join(STATE,'status.tmp');
        fs.writeFileSync(tmp,JSON.stringify({...data,updatedAt:new Date().toISOString()}),{mode:0o644});
        fs.chmodSync(tmp,0o644);
        fs.renameSync(tmp,path.join(STATE,'status.json'));
    };
    const readHealth = async () => {
        const r=await fetch('http://127.0.0.1:3100/healthz',{signal:AbortSignal.timeout(3000)});
        if(!r.ok)throw Error('CMS chưa sẵn sàng');
        const h=await r.json();
        const pid=Number(await command('/usr/bin/systemctl',['show','aiera.service','-p','MainPID','--value']));
        if(!h.ready || h.pid!==pid)throw Error('Bot chưa sẵn sàng');
        return h;
    };
    const waitFor = async (test,seconds) => {
        const end=Date.now()+seconds*1000;
        do {try{if(await test())return;}catch(_){}await new Promise(r=>setTimeout(r,1000));}while(Date.now()<end);
        throw Error('Hết thời gian chờ');
    };
    return {
        lock() { lockFd=fs.openSync(path.join(STATE,'update.lock'),'wx',0o600); },
        unlock() {if(noticeStore)noticeStore.close();if(lockFd!==undefined){fs.closeSync(lockFd);fs.unlinkSync(path.join(STATE,'update.lock'));}},
        state,
        async verify() {
            if(process.platform!=='linux'||process.getuid()!==0)throw Error('Chỉ chạy trên VPS Aiera');
            const envStat=fs.statSync(ENV);
            if(envStat.uid!==0 || (envStat.mode & 0o022))throw Error('Quyền cấu hình không an toàn');
            const values={};
            for(const line of fs.readFileSync(ENV,'utf8').split(/\r?\n/)){
                const m=/^([A-Z_]+)=(.*)$/.exec(line);if(m)values[m[1]]=m[2].replace(/^"|"$/g,'');
            }
            if(values.DB_PATH!==DATABASE || values.BACKUP_DIR!==BACKUPS || values.CMS_HOST!=='127.0.0.1' || values.CMS_PORT!=='3100' || values.AIERA_CMS_UPDATE!=='1')throw Error('Không đúng cấu hình Aiera');
            if(await command('/usr/bin/systemctl',['show','aiera.service','-p','User','--value'])!=='shopbot-aiera')throw Error('Sai dịch vụ');
            if(await command('/usr/bin/systemctl',['show','aiera.service','-p','WorkingDirectory','--value'])!==SOURCE)throw Error('Sai thư mục dịch vụ');
            const actual=fs.realpathSync(SOURCE);
            if(actual!==SOURCE&&!actual.startsWith(RELEASES+'/'))throw Error('Source nằm ngoài Aiera');
            if(fs.existsSync(path.join(SOURCE,'.env'))||fs.existsSync(path.join(SOURCE,'data','shop.db')))throw Error('Cần tách cấu hình/dữ liệu khỏi source trước');
            const origin=await command('/usr/bin/git',['-C',SOURCE,'remote','get-url','origin']);
            if(origin!==REPO)throw Error('Sai repo');
            if(await command('/usr/bin/git',['-C',SOURCE,'status','--porcelain']))throw Error('Source có sửa riêng chưa lưu');
            const h=await readHealth();if(h.paused)throw Error('Có bản cập nhật khác chưa hoàn tất');
        },
        async backup() {
            const DB=require(path.join(SOURCE,'node_modules/better-sqlite3'));
            const config=require(path.join(SOURCE,'src/secretsFile')).readFile(ENV);
            return backupDatabase({DB,crypto:require(path.join(SOURCE,'src/utils/backupCrypto')),database:DATABASE,directory:BACKUPS,pass:config.BACKUP_PASSPHRASE});
        },
        async notify(stage,campaign) {
            const DB=require(path.join(SOURCE,'node_modules/better-sqlite3'));
            if(!noticeStore)noticeStore=createNoticeStore(DB,path.join(STATE,'notices.db'));
            const customersDb=new DB(DATABASE,{readonly:true});
            let customers;
            try {customers=customersDb.prepare('SELECT telegram_id,language FROM users ORDER BY telegram_id').all();} finally {customersDb.close();}
            const config=require(path.join(SOURCE,'src/secretsFile')).readFile(ENV);
            if(!config.BOT_TOKEN)throw Error('Thiếu cấu hình bot');
            return broadcastUpdateNotice({campaign,stage,customers,store:noticeStore,send:async(id,text)=>{
                const r=await fetch('https://api.telegram.org/bot'+config.BOT_TOKEN+'/sendMessage',{
                    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:id,text}),
                    signal:AbortSignal.timeout(15000),redirect:'error',
                });
                const j=await r.json().catch(()=>null);
                if(j?.ok===true && Number.isSafeInteger(j.result?.message_id))return {kind:'sent',messageId:j.result.message_id};
                if(j?.error_code===403)return {kind:'blocked'};
                if(j?.error_code===400)return {kind:'rejected'};
                if(j?.error_code===401)return {kind:'auth'};
                if(j?.error_code===429)return {kind:'retry',retryAfter:Number(j.parameters?.retry_after)};
                return {kind:'unknown'};
            }});
        },
        async prepare() {
            const old=await command('/usr/bin/git',['-C',SOURCE,'rev-parse','HEAD']);
            const remote=await command('/usr/bin/git',['ls-remote',REPO,'refs/heads/shop-aiera'],{env:gitEnv});
            const commit=remote.split(/\s/)[0];if(!/^[a-f0-9]{40}$/.test(commit))throw Error('Không đọc được nhánh');
            if(commit===old)return {commit,unchanged:true};
            fs.mkdirSync(RELEASES,{recursive:true});
            fs.chmodSync(RELEASES,0o755);
            target=path.join(RELEASES,commit+'-'+stamp());
            await command('/usr/bin/git',['clone','--single-branch','--branch','shop-aiera',REPO,target],{env:gitEnv});
            await command('/usr/bin/git',['-C',target,'checkout','--detach',commit]);
            await command('/usr/bin/git',['-C',target,'merge-base','--is-ancestor',old,commit]);
            // Npm chỉ được phép chuẩn bị code riêng, không đọc cấu hình production.
            await command('/usr/bin/npm',['ci','--omit=dev','--foreground-scripts'],{cwd:target,timeout:600000,env:{...process.env,NODE_OPTIONS:'--dns-result-order=ipv4first'}});
            await command('/usr/bin/node',['--check',path.join(target,'src/bot.js')]);
            if(!fs.existsSync(path.join(target,'src/services/aieraUpdate.js')) || !fs.readFileSync(path.join(target,'src/cms/server.js'),'utf8').includes("'/healthz'"))throw Error('Bản mới thiếu hỗ trợ kiểm tra cập nhật an toàn');
            await command('/usr/bin/node',['-e',"const D=require('better-sqlite3');const db=new D(':memory:');db.prepare('SELECT 1').get();db.close()"],{cwd:target});
            return {commit};
        },
        idle:()=>waitFor(async()=>{const h=await readHealth();return h.paused&&h.active===0;},90),
        stop:()=>systemctl('stop'),start:()=>systemctl('start'),
        switch() {
            previous=path.join(RELEASES,'previous-'+stamp());
            fs.renameSync(SOURCE,previous);
            try {fs.symlinkSync(target,SOURCE,'dir');} catch(error){fs.renameSync(previous,SOURCE);throw error;}
        },
        rollback() {fs.renameSync(SOURCE,path.join(RELEASES,'failed-link-'+stamp()));fs.renameSync(previous,SOURCE);},
        healthy:()=>waitFor(async()=>{await systemctl('is-active');await readHealth();return true;},90),
    };
}
module.exports={runUpdate,backupDatabase,createNoticeStore,broadcastUpdateNotice,NOTICE_TEXT};
if(require.main===module)runUpdate(realIO()).catch(()=>{console.error('Cập nhật Aiera thất bại. Kiểm tra aiera.service và aiera-update.service; database không được tự phục hồi/ghi đè.');process.exitCode=1;});
