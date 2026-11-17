const { Markup } = require('telegraf');
const userService = require('../services/userService');
const messages = require('../utils/messages');
const i18n = require('../i18n');

/** Lời chào theo ngôn ngữ của khách, kèm nút đổi ngôn ngữ. */
function sendWelcome(ctx, user, lang) {
    return ctx.replyWithHTML(
        messages.welcome(user.full_name || ctx.from.first_name || '', lang),
        Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_lang'), 'lang_menu')]])
    );
}

const askLanguage = (ctx) => ctx.reply(i18n.t('vi', 'choose_lang'), i18n.languageKeyboard());

module.exports = (bot) => {
    bot.start(async (ctx) => {
        const user = userService.findOrCreate(ctx.from);

        // Link "Mua ngay" từ kênh: t.me/<bot>?start=buy_<id> → mở thẳng sản phẩm (ngôn ngữ đoán theo máy nếu chưa chọn)
        const payload = ctx.startPayload || String((ctx.message && ctx.message.text) || '').split(/\s+/)[1] || '';
        const m = /^buy_(\d+)$/.exec(payload);
        if (m) {
            const shown = await require('../handlers/productSelect').showProduct(ctx, parseInt(m[1], 10));
            if (shown) return;
        }

        // Lần đầu mở bot: hỏi ngôn ngữ trước
        const lang = i18n.getLang(ctx.from.id);
        if (!lang) return askLanguage(ctx);
        return sendWelcome(ctx, user, lang);
    });

    // Đổi ngôn ngữ: lệnh /lang hoặc nút "🌐 Đổi ngôn ngữ / 切换语言"
    bot.command(['lang', 'language'], (ctx) => askLanguage(ctx));
    bot.action('lang_menu', async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        return askLanguage(ctx);
    });

    bot.action(/^lang_(vi|zh)$/, async (ctx) => {
        const lang = ctx.match[1];
        const user = userService.findOrCreate(ctx.from);
        i18n.setLang(ctx.from.id, lang);
        // Menu lệnh (nút ☰ cạnh ô chat) đổi theo ngôn ngữ vừa chọn, chỉ cho riêng khách này
        try {
            await ctx.telegram.setMyCommands(i18n.COMMANDS[lang], { scope: { type: 'chat', chat_id: ctx.chat ? ctx.chat.id : ctx.from.id } });
        } catch (e) { /* không quan trọng */ }
        try { await ctx.answerCbQuery(i18n.t(lang, 'lang_saved')); } catch (e) { /* bỏ qua */ }
        return sendWelcome(ctx, user, lang);
    });
};
