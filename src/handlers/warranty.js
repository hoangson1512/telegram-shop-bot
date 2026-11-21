/**
 * Bảo hành trên Telegram (phía khách): nút "Báo lỗi / Bảo hành" trong tin giao hàng, lệnh /baohanh,
 * chọn lý do (Khác → gõ mô tả). Luôn có nút liên hệ admin. Shop DUYỆT trên trang quản lý.
 */
const { Markup } = require('telegraf');
const warranty = require('../services/warrantyService');
const i18n = require('../i18n');

const contactRow = (lang) => {
    const kb = warranty.supportKeyboard(lang);
    return kb.reply_markup ? kb.reply_markup.inline_keyboard[0] : [];
};

const withContact = (rows, lang) => {
    const c = contactRow(lang);
    return Markup.inlineKeyboard(c.length ? [...rows, c] : rows);
};

/** Lỗi bảo hành theo ngôn ngữ khách (dịch theo mã lỗi; không có mã thì giữ nguyên câu). */
const errText = (lang, e) => (e && e.code ? i18n.t(lang, 'wr_err_' + e.code, e.vars || {}) : (e && (e.error || e.message)) || '');

async function askReason(ctx, orderId) {
    const lang = i18n.langOf(ctx);
    const e = warranty.eligibility(orderId, ctx.from.id);
    if (!e.ok) return ctx.reply('⚠️ ' + errText(lang, e), withContact([], lang));
    const rows = Object.keys(warranty.REASONS).map((key) => [Markup.button.callback(i18n.t(lang, 'reason_' + key), `wrr_${orderId}_${key}`)]);
    return ctx.reply(
        i18n.t(lang, 'wr_ask', { id: orderId, name: i18n.productName(e.product, lang), days: e.daysLeft }),
        withContact(rows, lang)
    );
}

async function submit(ctx, orderId, reason, note) {
    const lang = i18n.langOf(ctx);
    try {
        const c = await warranty.createClaim(ctx.telegram ? { telegram: ctx.telegram } : ctx, { orderId, userId: ctx.from.id, reason, note });
        await ctx.reply(i18n.t(lang, 'wr_sent', { claim: c.id, id: orderId }), withContact([], lang));
    } catch (err) {
        await ctx.reply('⚠️ ' + errText(lang, err), withContact([], lang));
    }
}

/** Danh sách đơn còn bảo hành để khách chọn (lệnh /baohanh và nút "🛡 Bảo hành" trên menu). */
function showWarranty(ctx) {
    const lang = i18n.langOf(ctx);
    const list = warranty.eligibleOrders(ctx.from.id);
    if (!list.length) {
        return ctx.reply(i18n.t(lang, 'wr_none'), withContact([], lang));
    }
    const rows = list.map((e) => [Markup.button.callback(
        i18n.t(lang, 'wr_btn_order', { id: e.order.id, name: i18n.productName(e.product, lang), days: e.daysLeft }),
        `wr_${e.order.id}`
    )]);
    return ctx.reply(i18n.t(lang, 'wr_choose'), withContact(rows, lang));
}

module.exports = (bot) => {
    bot.command('baohanh', (ctx) => showWarranty(ctx));

    bot.action(/^wr_(\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        await askReason(ctx, parseInt(ctx.match[1], 10));
    });

    bot.action(/^wrr_(\d+)_([a-z]+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        const lang = i18n.langOf(ctx);
        const orderId = parseInt(ctx.match[1], 10);
        const reason = ctx.match[2];
        if (reason === 'other') {
            const e = warranty.eligibility(orderId, ctx.from.id);
            if (!e.ok) return ctx.reply('⚠️ ' + errText(lang, e), withContact([], lang));
            ctx.session = ctx.session || {};
            ctx.session.warrantyNote = { orderId };
            return ctx.reply(i18n.t(lang, 'wr_describe'));
        }
        await submit(ctx, orderId, reason, '');
    });

    // Tin nhắn mô tả cho lý do "Khác"
    bot.on('text', async (ctx, next) => {
        const pending = ctx.session && ctx.session.warrantyNote;
        if (!pending) return next();
        const text = String((ctx.message && ctx.message.text) || '');
        if (text.startsWith('/')) { ctx.session.warrantyNote = null; return next(); } // khách gõ lệnh khác: bỏ qua
        ctx.session.warrantyNote = null;
        await submit(ctx, pending.orderId, 'other', text);
    });
};

module.exports.showWarranty = showWarranty;
