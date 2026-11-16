const userService = require('../services/userService');
const messages = require('../utils/messages');
const i18n = require('../i18n');

module.exports = (bot) => {
    bot.command('menu', (ctx) => {
        const user = userService.findOrCreate(ctx.from);
        ctx.replyWithHTML(messages.accountInfo(user, i18n.langOf(ctx)));
    });
};
