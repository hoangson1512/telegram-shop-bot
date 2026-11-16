const orderService = require('../services/orderService');
const messages = require('../utils/messages');
const i18n = require('../i18n');

module.exports = (bot) => {
    bot.command('checkpay', (ctx) => {
        const lang = i18n.langOf(ctx);
        const orders = orderService.getRecentByUser(ctx.from.id, 5);

        if (orders.length === 0) {
            return ctx.reply(i18n.t(lang, 'checkpay_none'));
        }

        let text = i18n.t(lang, 'checkpay_head');
        orders.forEach((order) => {
            text += messages.checkPayStatus(order, lang) + '\n\n━━━━━━━━━━━━━━━━━\n\n';
        });

        ctx.replyWithHTML(text);
    });
};
