const productService = require('../services/productService');
const { productListKeyboard } = require('../utils/keyboard');
const i18n = require('../i18n');

module.exports = (bot) => {
    bot.command('product', (ctx) => {
        sendProductList(ctx);
    });

    // Refresh products callback
    bot.action('refresh_products', (ctx) => {
        ctx.answerCbQuery(i18n.t(i18n.langOf(ctx), 'refreshing'));
        sendProductList(ctx, true);
    });
};

function sendProductList(ctx, edit = false) {
    const lang = i18n.langOf(ctx);
    const products = productService.getForBot();

    if (products.length === 0) {
        const msg = i18n.t(lang, 'no_products');
        return edit ? ctx.editMessageText(msg) : ctx.reply(msg);
    }

    const keyboard = productListKeyboard(products, lang);
    const text = i18n.t(lang, 'product_header');

    if (edit) {
        ctx.editMessageText(text, keyboard);
    } else {
        ctx.reply(text, keyboard);
    }
}

module.exports.sendProductList = sendProductList;
