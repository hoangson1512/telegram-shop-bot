const productService = require('../services/productService');
const messages = require('../utils/messages');
const { quantityKeyboard } = require('../utils/keyboard');
const config = require('../config');
const { Markup } = require('telegraf');

/**
 * Hiện một sản phẩm cho khách (chọn số lượng, hoặc thông tin liên hệ với SP "liên hệ").
 * Dùng khi bấm sản phẩm trong danh sách và khi mở link "Mua ngay" từ kênh (/start buy_<id>).
 * Trả về false nếu sản phẩm không tồn tại hoặc đang tắt.
 */
async function showProduct(ctx, productId) {
    const product = productService.getById(productId);
    if (!product || !product.is_active) {
        await ctx.reply('❌ Sản phẩm không tồn tại hoặc đã ngừng bán.');
        return false;
    }

    // Contact-only products → show contact info + Zalo link
    if (product.contact_only) {
        const buttons = [];
        const adminUsername = String(config.SUPPORT_CONTACT || '').replace('@', '');
        if (adminUsername) buttons.push([Markup.button.url('💬 Liên hệ mua', `https://t.me/${adminUsername}`)]);
        if (product.contact_url) buttons.push([Markup.button.url('📱 Hotline Zalo 24/7', product.contact_url)]);
        buttons.push([Markup.button.callback('↩️ Quay lại', 'refresh_products')]);
        await ctx.replyWithHTML(messages.contactOnly(product), Markup.inlineKeyboard(buttons));
        return true;
    }

    // Check stock (use display_stock which falls back to sheet_stock)
    const availableStock = product.display_stock || product.stock_count;
    if (availableStock === 0) {
        await ctx.reply(messages.noStock);
        return true;
    }

    const maxQty = Math.min(availableStock, 10);
    await ctx.replyWithHTML(messages.selectQuantity(product), quantityKeyboard(product.id, maxQty));
    return true;
}

module.exports = (bot) => {
    // Handle product selection
    bot.action(/^product_(\d+)$/, async (ctx) => {
        const productId = parseInt(ctx.match[1]);
        if (!productService.getById(productId)) {
            return ctx.answerCbQuery('❌ Sản phẩm không tồn tại');
        }
        ctx.answerCbQuery();
        await showProduct(ctx, productId);
    });
};

module.exports.showProduct = showProduct;
