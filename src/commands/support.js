const { Markup } = require('telegraf');
const messages = require('../utils/messages');
const i18n = require('../i18n');

/** Nút bấm mở thẳng Telegram / Zalo của TỪNG người hỗ trợ (mỗi người một hàng). */
function supportButtons(lang = 'vi') {
    const rows = require('../services/supportService').buttonRows(lang);
    return rows.length ? Markup.inlineKeyboard(rows) : {};
}

module.exports = (bot) => {
    bot.command('support', (ctx) => {
        const lang = i18n.langOf(ctx);
        ctx.replyWithHTML(messages.supportFor(lang), { disable_web_page_preview: true, ...supportButtons(lang) });
    });
};

module.exports.supportButtons = supportButtons;
