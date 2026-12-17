/**
 * Tạm dừng bán (bảo trì): chặn CHỈ các lối vào mua hàng. Đơn đã chuyển khoản vẫn được giao,
 * /checkpay, /support... vẫn chạy; chủ shop và nhân viên được miễn để thử.
 */
const settings = require('./settingsService');

const MESSAGE = '🛠️ Shop đang bảo trì, bạn quay lại sau nhé. Đơn đã chuyển khoản vẫn được giao bình thường.';
const PURCHASE_ACTIONS = [/^preqty_\d+$/, /^preq_\d+_\d+$/, /^preok_\d+_\d+$/, /^buyamount_\d+$/, /^product_\d+$/, /^qty_\d+_\d+$/, /^bank_\d+_\d+_\d+$/, /^buy_again$/, /^refresh_products$/, /^cat_(\d+|back)$/];

function isPurchaseEntry(ctx) {
    const data = ctx.callbackQuery && ctx.callbackQuery.data;
    if (typeof data === 'string') return PURCHASE_ACTIONS.some((re) => re.test(data));
    const text = ctx.message && ctx.message.text;
    if (typeof text === 'string') {
        const t = text.trim();
        return /^\/product(@\w+)?(\s|$)/i.test(t) || /^\/start(@\w+)?\s+buy_\d+/i.test(t); // cả link "Mua ngay" từ kênh
    }
    return false;
}

function middleware() {
    return async (ctx, next) => {
        if (!settings.isMaintenance() || !isPurchaseEntry(ctx)) return next();
        const id = ctx.from && ctx.from.id;
        if (id && require('./notifyService').recipients().includes(id)) return next();
        const i18n = require('../i18n');
        const text = i18n.t(i18n.langOf(ctx), 'maintenance');
        try {
            if (ctx.callbackQuery) await ctx.answerCbQuery(text, { show_alert: true });
            else await ctx.reply(text);
        } catch (e) { /* khách có thể đã chặn bot */ }
    };
}

module.exports = { middleware, isPurchaseEntry, MESSAGE };
