const paymentService = require('../services/paymentService');
const wallet = require('../services/walletService');
const { formatPrice } = require('../utils/keyboard');
const i18n = require('../i18n');
const { Markup } = require('telegraf');

const range = () => ({ min: formatPrice(wallet.MIN_TOPUP), max: formatPrice(wallet.MAX_TOPUP) });

/** Gửi QR nạp ví cho một số tiền (đã kiểm tra trong khoảng cho phép). */
async function sendTopup(ctx, amount) {
    const lang = i18n.langOf(ctx);
    if (!Number.isSafeInteger(amount)) return ctx.replyWithHTML(i18n.t(lang, 'nap_help', range()));
    if (amount < wallet.MIN_TOPUP || amount > wallet.MAX_TOPUP) {
        return ctx.replyWithHTML(i18n.t(lang, 'nap_range', range()) + i18n.t(lang, 'nap_help', range()));
    }
    const topup = wallet.createTopup(ctx.from.id, amount);
    const payment = paymentService.generatePayment(amount, 0, topup.code);
    const qrImage = await paymentService.generateQRImage(amount, topup.code, payment.bank);
    await ctx.replyWithPhoto({ source: qrImage }, {
        caption: i18n.t(lang, 'nap_caption', {
            amount: formatPrice(amount), code: topup.code, bal: formatPrice(wallet.getBalance(ctx.from.id)),
        }),
        parse_mode: 'HTML',
        // Chuyển xong bấm để xem tiền đã vào ví chưa
        ...Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_check_balance'), 'home_wallet')]]),
    });
}

module.exports = (bot) => {
    bot.command('nap', async (ctx) => {
        const raw = String((ctx.message && ctx.message.text) || '').split(/\s+/)[1] || '';
        const amount = /^\d{1,12}$/.test(raw.replace(/[.,]/g, '')) ? parseInt(raw.replace(/[.,]/g, ''), 10) : NaN;
        return sendTopup(ctx, amount);
    });

    // Nút "Nạp X" (ví dụ khi ví chưa đủ để đặt trước)
    bot.action(/^nap_(\d{1,9})$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        return sendTopup(ctx, parseInt(ctx.match[1], 10));
    });
};

module.exports.sendTopup = sendTopup;
