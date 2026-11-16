const messages = require('../utils/messages');
const i18n = require('../i18n');

module.exports = (bot) => {
    bot.command('myid', (ctx) => {
        ctx.replyWithHTML(messages.myId(ctx.from.id, i18n.langOf(ctx)));
    });
};
