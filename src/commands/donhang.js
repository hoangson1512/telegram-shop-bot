/**
 * /donhang — khách xem lại các đơn ĐÃ GIAO và tài khoản đã nhận (kèm tài khoản đổi bảo hành, hướng dẫn).
 * Chỉ trong chat riêng với bot (không hiện tài khoản trong nhóm), chỉ đơn của chính khách.
 */
const { Markup } = require('telegraf');
const db = require('../database');
const productService = require('../services/productService');
const messages = require('../utils/messages');
const warranty = require('../services/warrantyService');
const i18n = require('../i18n');

const PAGE_SIZE = 8;
const pad = (x) => String(x).padStart(2, '0');
const when = (s, withTime = false) => {
    if (!s) return '';
    const d = new Date(String(s).replace(' ', 'T') + 'Z');
    const day = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    return withTime ? `${pad(d.getHours())}:${pad(d.getMinutes())} ${day}` : day;
};
const isPrivate = (ctx) => !ctx.chat || ctx.chat.type === 'private';

function deliveredOrders(userId, page) {
    const history=require('../services/orderService');
    const total = db.prepare('SELECT COUNT(*) AS c FROM orders o WHERE o.user_id=? AND '+history.visibleHistorySql).get(userId,history.historyWindow()).c;
    const rows = db.prepare(`
        SELECT o.id, o.quantity, o.status, o.created_at, o.delivered_at, p.name, p.name_zh
        FROM orders o LEFT JOIN products p ON p.id = o.product_id
        WHERE o.user_id = ? AND ${history.visibleHistorySql}
        ORDER BY o.id DESC LIMIT ? OFFSET ?
    `).all(userId, history.historyWindow(), PAGE_SIZE, page * PAGE_SIZE);
    return { total, rows };
}

/** Danh sách đơn (trang `page`, bắt đầu từ 0). */
async function showList(ctx, page = 0) {
    const lang = i18n.langOf(ctx);
    if (!isPrivate(ctx)) return ctx.reply(i18n.t(lang, 'private_only'));
    const { total, rows } = deliveredOrders(ctx.from.id, page);
    if (!total) return ctx.reply(i18n.t(lang, 'my_orders_none'));
    if (!rows.length) return showList(ctx, 0);

    const buttons = rows.map((o) => [Markup.button.callback(
        i18n.t(lang, 'my_orders_btn', { id: o.id, name: i18n.productName(o, lang) || '?', date: when(o.delivered_at || o.created_at) }).slice(0, 45)+' · '+i18n.statusText(lang,o.status),
        `myorder_${o.id}`
    )]);
    const nav = [];
    if (page > 0) nav.push(Markup.button.callback(i18n.t(lang, 'btn_prev'), `myorders_${page - 1}`));
    if ((page + 1) * PAGE_SIZE < total) nav.push(Markup.button.callback(i18n.t(lang, 'btn_next'), `myorders_${page + 1}`));
    if (nav.length) buttons.push(nav);
    return ctx.replyWithHTML(i18n.t(lang, 'my_orders_head', { n: total }), Markup.inlineKeyboard(buttons));
}

/** Xem lại một đơn: tài khoản đã nhận, tài khoản đổi bảo hành, hướng dẫn. */
async function showOrder(ctx, orderId) {
    const lang = i18n.langOf(ctx);
    if (!isPrivate(ctx)) return ctx.reply(i18n.t(lang, 'private_only'));
    const order = db.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ? AND status = 'delivered'").get(orderId, ctx.from.id);
    if (!order) return require('./checkpay').showStatus(ctx,orderId);
    const product = productService.getById(order.product_id) || { name: 'SP #' + order.product_id };

    const accounts = productService.getOrderAccounts(order.id);
    const replaced = db.prepare(`
        SELECT s.data FROM stock s JOIN warranty_claims c ON c.id = s.claim_id
        WHERE c.order_id = ? ORDER BY s.id
    `).all(order.id).map((r) => r.data);

    let text = i18n.t(lang, 'my_order_head', {
        id: order.id, name: messages.esc(i18n.productName(product, lang)), qty: order.quantity, date: when(order.delivered_at, true),
    });
    text += messages.orderStateLines(order,lang)+'\n';
    if (accounts.length) text += messages.itemsBlock(accounts, product, lang);
    else if (!replaced.length) text += i18n.t(lang, 'my_order_manual');
    if (replaced.length) {
        text += i18n.t(lang, 'my_order_warranty_title');
        text += messages.itemsBlock(replaced, product, lang, { title: false });
    }
    const guide = i18n.productGuide(product, lang).trim();
    if (guide) text += `\n${i18n.t(lang, 'guide_title')}\n${messages.esc(guide)}`;

    const rows = [];
    if (product.warranty_days > 0) rows.push([Markup.button.callback(i18n.t(lang, 'btn_warranty'), `wr_${order.id}`)]);
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_my_orders'), 'myorders_0')]);
    rows.push([Markup.button.callback((lang==='zh'?'订单状态 / 支持 #':'Trạng thái / hỗ trợ đơn #')+order.id,'orderstatus_'+order.id)]);
    return ctx.replyWithHTML(text.length > 4000 ? text.slice(0, 3990) + '\n…' : text, Markup.inlineKeyboard(rows));
}

module.exports = (bot) => {
    bot.command(['donhang', 'orders'], (ctx) => showList(ctx, 0));

    bot.action(/^myorders_(\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        return showList(ctx, parseInt(ctx.match[1], 10));
    });

    bot.action(/^myorder_(\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        return showOrder(ctx, parseInt(ctx.match[1], 10));
    });
};

module.exports.showList = showList;
