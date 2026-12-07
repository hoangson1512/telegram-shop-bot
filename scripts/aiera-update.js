#!/usr/bin/env node
// Chương trình được cài root-owned ngoài source; chỉ cập nhật dịch vụ aiera từ shop-aiera.
const fs = require('fs');
const path = require('path');
const SOURCE = '/opt/aiera/source', RELEASES = '/opt/aiera/releases';
const STATE = '/var/lib/aiera-updater', ENV = '/etc/shop-bot/aiera.env';
const DATABASE = '/var/lib/shop-bot/aiera/shop.db', BACKUPS = '/var/lib/shop-bot/aiera/backups';
const REPO = 'git@github.com:hoangson1512/telegram-shop-bot.git';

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
    let stopped = false, switched = false, commit = '';
    try {
        await io.verify();
        await io.state({phase:'preparing'});
        await io.backup();
        const prepared = await io.prepare();
        commit = prepared.commit;
        if (prepared.unchanged) { await io.state({phase:'unchanged',commit}); return; }
        await io.state({phase:'draining',commit});
        await io.idle();
        stopped = true; await io.stop();
        await io.backup(); // Bản chụp cuối, sau khi mọi tác vụ đã dừng.
        await io.state({phase:'switching',commit});
        await io.switch(); switched = true;
        await io.start();
        await io.state({phase:'checking',commit});
        await io.healthy();
        await io.state({phase:'done',commit});
    } catch (error) {
        let rollbackOk = !stopped;
        if (stopped) {
            try { await io.state({phase:'rollback',commit}); } catch (_) { /* Vẫn cố bật lại code cũ dù ghi trạng thái bị lỗi. */ }
            try {
                if (switched) { await io.stop(); await io.rollback(); }
                await io.start(); await io.healthy(); rollbackOk = true;
            } catch (_) { rollbackOk = false; }
        }
        // Không khôi phục DB tự động: tránh làm mất dữ liệu ghi sau khi khởi động.
        try { await io.state({phase:'failed',commit,rollbackOk,blocked:!rollbackOk}); } catch (_) { /* Nhật ký systemd vẫn báo lỗi. */ }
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
    let target, previous, lockFd;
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
        unlock() {if(lockFd!==undefined){fs.closeSync(lockFd);fs.unlinkSync(path.join(STATE,'update.lock'));}},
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
module.exports={runUpdate,backupDatabase};
if(require.main===module)runUpdate(realIO()).catch(()=>{console.error('Cập nhật Aiera thất bại. Kiểm tra aiera.service và aiera-update.service; database không được tự phục hồi/ghi đè.');process.exitCode=1;});
