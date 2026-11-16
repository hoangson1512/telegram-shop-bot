const paymentService = require('../services/paymentService');
const wallet = require('../services/walletService');
const { formatPrice } = require('../utils/keyboard');
const i18n = require('../i18n');

const range = () => ({ min: formatPrice(wallet.MIN_TOPUP), max: formatPrice(wallet.MAX_TOPUP) });

module.exports = (bot) => {
    bot.command('nap', async (ctx) => {
        const lang = i18n.langOf(ctx);
        const raw = String((ctx.message && ctx.message.text) || '').split(/\s+/)[1] || '';
        const amount = /^\d{1,12}$/.test(raw.replace(/[.,]/g, '')) ? parseInt(raw.replace(/[.,]/g, ''), 10) : NaN;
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
        });
    });
};
