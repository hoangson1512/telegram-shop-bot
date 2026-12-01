const productService = require('../services/productService');
const messages = require('../utils/messages');
const { quantityKeyboard } = require('../utils/keyboard');
const config = require('../config');
const i18n = require('../i18n');
const { Markup } = require('telegraf');

/**
 * Gửi thông tin sản phẩm: có ảnh thì gửi ảnh kèm chú thích (quá dài thì ảnh trước, chữ sau); gửi ảnh lỗi thì gửi chữ.
 */
async function replyWithProduct(ctx, product, html, keyboard = {}) {
    const productImage = require('../services/productImage');
    try {
        if (html.replace(/<[^>]+>/g, '').length <= productImage.CAPTION_MAX) {
            const r = await productImage.sendWith(product.id, (photo) => ctx.replyWithPhoto(photo, { caption: html, parse_mode: 'HTML', ...keyboard }));
            if (r) return;
        } else {
            await productImage.sendWith(product.id, (photo) => ctx.replyWithPhoto(photo));
        }
    } catch (e) { /* ảnh lỗi: vẫn gửi chữ bên dưới */ }
    await ctx.replyWithHTML(html, keyboard);
}

/**
 * Hiện một sản phẩm cho khách (chọn số lượng, hoặc thông tin liên hệ với SP "liên hệ").
 * Dùng khi bấm sản phẩm trong danh sách và khi mở link "Mua ngay" từ kênh (/start buy_<id>).
 * Trả về false nếu sản phẩm không tồn tại hoặc đang tắt.
 */
async function showProduct(ctx, productId) {
    const lang = i18n.langOf(ctx);
    const product = productService.getById(productId);
    if (!product || !product.is_active) {
        await ctx.reply(i18n.t(lang, 'product_missing'));
        return false;
    }

    // Contact-only products → show contact info + Zalo link
    if (product.contact_only) {
        // Nút liên hệ mua: mọi người hỗ trợ (Telegram / Zalo); chưa có ai thì liên hệ cũ trong Cài đặt
        const buttons = require('../services/supportService').buttonRows(lang);
        if (!buttons.length && require('../services/settingsService').get('support_active', '1') === '1') {
            const adminUsername = String(config.SUPPORT_CONTACT || '').replace('@', '');
            if (/^[A-Za-z0-9_]{5,}$/.test(adminUsername)) buttons.push([Markup.button.url(i18n.t(lang, 'btn_contact_buy'), `https://t.me/${adminUsername}`)]);
        }
        if (product.contact_url) buttons.push([Markup.button.url(i18n.t(lang, 'btn_zalo_hotline'), product.contact_url)]);
        buttons.push([Markup.button.callback(i18n.t(lang, 'btn_back'), 'refresh_products')]);
        await replyWithProduct(ctx, product, messages.contactOnly(product, lang), Markup.inlineKeyboard(buttons));
        return true;
    }

    // Check stock (use display_stock which falls back to sheet_stock)
    const availableStock = product.display_stock || product.stock_count;
    if (availableStock === 0) {
        // Shop cho đặt trước: khách trả bằng ví, có hàng bot tự giao
        if (require('../services/preorderService').canPreorder(product)) {
            await require('./preorder').showPreorder(ctx, product);
            return true;
        }
        await ctx.reply(i18n.t(lang, 'no_stock'));
        return true;
    }

    const maxQty = Math.min(availableStock, 10);
    await replyWithProduct(ctx, product, messages.selectQuantity(product, lang), quantityKeyboard(product.id, maxQty, lang));
    return true;
}

module.exports = (bot) => {
    // Handle product selection
    bot.action(/^product_(\d+)$/, async (ctx) => {
        const productId = parseInt(ctx.match[1]);
        if (!productService.getById(productId)) {
            return ctx.answerCbQuery(i18n.t(i18n.langOf(ctx), 'product_missing_short'));
        }
        ctx.answerCbQuery();
        await showProduct(ctx, productId);
    });
};

module.exports.showProduct = showProduct;
module.exports.replyWithProduct = replyWithProduct;
