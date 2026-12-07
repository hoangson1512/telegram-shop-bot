const fs = require('fs');
const { execFile } = require('child_process');
const STATE_FILE = '/var/lib/aiera-updater/status.json';
const BUSY = ['preparing', 'notifying', 'draining', 'switching', 'checking', 'rollback', 'announcing'];
const PAUSED = ['draining', 'switching', 'checking', 'rollback'];
const enabled = () => process.platform === 'linux' && process.env.AIERA_CMS_UPDATE === '1' && process.env.BOT_ENV_FILE === '/etc/shop-bot/aiera.env';

function readState() {
    try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
    catch (error) { return error.code === 'ENOENT' ? {phase:'idle'} : {phase:'unavailable'}; }
}
function createGate(isEnabled = enabled, read = readState) {
    let active = 0;
    const paused = () => {
        if (!isEnabled()) return false;
        const state=read();
        return state.blocked === true || PAUSED.includes(state.phase) || state.phase === 'unavailable';
    };
    async function run(work, skipped) {
        if (paused()) return skipped;
        active++;
        try { return await work(); } finally { active--; }
    }
    return {run, paused, status:() => ({active, paused:paused()})};
}
const gate = createGate();
function status() {
    const state = enabled() ? readState() : {phase:'disabled'};
    const phases = {idle:'Sẵn sàng',preparing:'Đang sao lưu và chuẩn bị bản mới',notifying:'Đang thông báo trước cập nhật tới toàn bộ khách',draining:'Đang chờ tác vụ hoàn tất',switching:'Đang chuyển phiên bản',checking:'Đang kiểm tra bot và CMS',rollback:'Đang quay lại code cũ',announcing:'Bot đã hoạt động lại, đang thông báo tới khách',done:'Cập nhật thành công',unchanged:'Đang dùng bản mới nhất',failed:'Cập nhật chưa thành công; xem trạng thái dịch vụ trên VPS',disabled:'Chưa cài bộ cập nhật riêng cho VPS Aiera',unavailable:'Chưa đọc được trạng thái cập nhật'};
    return {enabled:enabled(), phase:state.phase, label:phases[state.phase] || 'Chưa rõ trạng thái',
        busy:state.blocked === true || requester.busy() || BUSY.includes(state.phase),
        commit:/^[a-f0-9]{40}$/.test(state.commit || '') ? state.commit.slice(0,12) : '',
        updatedAt:typeof state.updatedAt === 'string' ? state.updatedAt : '',
        rollbackOk:state.rollbackOk === true,noticeError:state.noticeError===true,
        notices:['beforeNotice','afterNotice','rollbackNotice'].flatMap(key=>{
            const n=state[key];if(!n)return [];
            return [{stage:key,sent:Number(n.sent)||0,blocked:Number(n.blocked)||0,unknown:Number(n.unknown)||0,failed:Number(n.failed)||0}];
        })};
}
function createRequester(getStatus, launch, now = Date.now) {
    let requesting=false, acceptedUntil=0;
    const busy=()=>requesting || now()<acceptedUntil;
    return {busy, async request() {
        const state=getStatus();
        if (!state.enabled || state.phase === 'unavailable') throw new Error('Bộ cập nhật Aiera chưa sẵn sàng.');
        if (busy() || state.busy) throw new Error('Đã có yêu cầu cập nhật, vui lòng chờ và tải lại trang.');
        requesting=true;
        try {await launch();acceptedUntil=now()+30000;} finally {requesting=false;}
    }};
}
const requester=createRequester(status,()=>new Promise((resolve,reject)=>execFile('/usr/bin/systemctl',
    ['--no-ask-password','start','--no-block','aiera-update.service'],{timeout:10000,maxBuffer:4096},
    error=>error?reject(new Error('Chưa khởi chạy được bộ cập nhật. Kiểm tra cài đặt quyền trên VPS.')):resolve())));
const request=()=>requester.request();
function updateNotice(lang = 'vi', short = false) {
    if (lang === 'zh') return short
        ? '商店正在更新，暂停接收新订单。已有订单和余额会保留。更新结束后请重试。'
        : '🛠 商店正在更新，暂时停止接收新订单。\n已有订单和钱包余额会保留。更新完成后将继续核对付款，符合条件的订单会按原有流程处理。请稍后重试。';
    return short
        ? 'Shop đang cập nhật, tạm ngưng nhận đơn mới. Đơn và số dư được giữ lại. Vui lòng thử lại sau ít phút.'
        : '🛠 Shop đang cập nhật, tạm ngưng nhận đơn mới.\nĐơn đã tạo và số dư ví được giữ lại. Sau cập nhật, bot tiếp tục kiểm tra thanh toán và xử lý đơn đủ điều kiện theo luồng hiện tại. Vui lòng thử lại sau ít phút.';
}
function botMiddleware(activity = gate) {
    const skipped = Symbol('paused');
    return (ctx,next) => activity.run(next, skipped).then(result => {
        if (result !== skipped) return result;
        const lang = require('../i18n').langOf(ctx);
        return ctx.callbackQuery ? ctx.answerCbQuery(updateNotice(lang, true), {show_alert:true}) : ctx.reply(updateNotice(lang));
    });
}
function httpMiddleware(req,res,next) {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (gate.paused()) return res.status(503).send('Đang chuyển phiên bản Aiera. Vui lòng thử lại sau.');
    return next(); // Promise của handler được theo dõi trong middleware.wrap, kể cả client mất kết nối.
}
module.exports = {status, request, gate, createGate, createRequester, updateNotice, botMiddleware, httpMiddleware};
