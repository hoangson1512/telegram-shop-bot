const orderService = require('../services/orderService');
const messages = require('../utils/messages');
const i18n = require('../i18n');
const {Markup}=require('telegraf');

async function showStatus(ctx,id,support=false) {
    const lang=i18n.langOf(ctx), zh=lang==='zh';
    if(ctx.chat && ctx.chat.type!=='private') return ctx.reply(i18n.t(lang,'private_only'));
    const order=orderService.getById(id);
    if(!order || order.user_id!==ctx.from.id) return ctx.reply(i18n.t(lang,'order_missing'));
    const rows=[];
    let text=messages.checkPayStatus(order,lang);
    if(support) {
        const draft=(zh?'您好，我需要订单支持 #':'Tôi cần hỗ trợ đơn #')+order.id;
        const contacts=require('../services/supportService').contacts(lang);
        for(const c of contacts) {
            if(c.telegram) rows.push([Markup.button.url((c.name || 'Telegram')+' · #'+order.id,c.telegram+'?text='+encodeURIComponent(draft))]);
            if(c.zalo) rows.push([Markup.button.url('Zalo '+(c.name||'')+' · #'+order.id,c.zalo)]);
        }
        text+='\n\n'+(zh?'联系支持时请发送：':'Khi liên hệ hỗ trợ, gửi nội dung:')+'\n<code>'+messages.esc(draft)+'</code>';
        if(!rows.length) text+='\n'+(zh?'暂未配置支持联系方式，请稍后再试。':'Shop chưa cấu hình liên hệ hỗ trợ, vui lòng thử lại sau.');
    } else rows.push([Markup.button.callback((zh?'💬 订单支持 #':'💬 Hỗ trợ đơn #')+order.id,'ordersupport_'+order.id)]);
    rows.push([Markup.button.callback(zh?'🔄 刷新状态':'🔄 Làm mới trạng thái','orderstatus_'+order.id)]);
    if(order.status==='delivered') rows.push([Markup.button.callback(zh?'📦 查看商品':'📦 Xem hàng đã nhận','myorder_'+order.id)]);
    return ctx.replyWithHTML(text,Markup.inlineKeyboard(rows));
}
module.exports = bot => {
    bot.command('checkpay',ctx=> {
        const lang=i18n.langOf(ctx);
        if(ctx.chat && ctx.chat.type!=='private') return ctx.reply(i18n.t(lang,'private_only'));
        const id=String(ctx.message?.text||'').trim().split(/\s+/)[1];
        if(id && /^#?\d+$/.test(id)) return showStatus(ctx,Number(id.replace('#','')));
        const orders=orderService.getRecentByUser(ctx.from.id,5);
        if(!orders.length) return ctx.reply(i18n.t(lang,'checkpay_none'));
        return ctx.replyWithHTML(i18n.t(lang,'checkpay_head')+orders.map(o=>messages.checkPayStatus(o,lang)).join('\n\n━━━━━━━━━━━━\n\n'),Markup.inlineKeyboard(orders.map(o=>[Markup.button.callback('#'+o.id+' · '+i18n.statusText(lang,o.status),'orderstatus_'+o.id)])));
    });
    for(const [prefix,support] of [['orderstatus',false],['ordersupport',true]]) bot.action(new RegExp('^'+prefix+'_(\\d+)$'),async ctx=>{await ctx.answerCbQuery();return showStatus(ctx,Number(ctx.match[1]),support);});
};
module.exports.showStatus=showStatus;
