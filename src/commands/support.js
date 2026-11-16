const { Markup } = require('telegraf');
const messages = require('../utils/messages');
const i18n = require('../i18n');

/** Nút bấm mở thẳng Telegram / Zalo hỗ trợ (chỉ tạo nút khi link hợp lệ, vì Telegram từ chối URL sai). */
function supportButtons() {
    const links = messages.supportLinks();
    const row = [];
    if (links.telegram) row.push(Markup.button.url('💬 Telegram', links.telegram));
    if (links.zalo) row.push(Markup.button.url('💬 Zalo', links.zalo));
    return row.length ? Markup.inlineKeyboard([row]) : {};
}

module.exports = (bot) => {
    bot.command('support', (ctx) => {
        ctx.replyWithHTML(messages.supportFor(i18n.langOf(ctx)), { disable_web_page_preview: true, ...supportButtons() });
    });
};

module.exports.supportButtons = supportButtons;
