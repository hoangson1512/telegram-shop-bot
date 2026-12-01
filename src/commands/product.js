/**
 * Danh sách sản phẩm trên bot.
 * - Có sản phẩm thuộc danh mục → /product hiện DANH MỤC trước (🤖 ChatGPT (5), ✨ Gemini (3)...), bấm vào mới thấy sản phẩm,
 *   có nút "⬅️ Danh mục" để quay lại. Món không có danh mục nằm trong "📦 Khác". Danh mục không còn món hiện thì ẩn.
 * - Chưa dùng danh mục → hiện thẳng danh sách sản phẩm như trước.
 */
const { Markup } = require('telegraf');
const productService = require('../services/productService');
const { productListKeyboard } = require('../utils/keyboard');
const i18n = require('../i18n');

/** Tên danh mục theo ngôn ngữ (chưa nhập tiếng Trung thì dùng tên tiếng Việt). */
const catName = (c, lang) => (lang === 'zh' && c.name_zh ? c.name_zh : c.name);

/** Danh mục có ít nhất 1 sản phẩm đang hiện trên bot (theo thứ tự sắp xếp), kèm số món; 0 = "Khác". */
function categoriesFor(products) {
    const cats = productService.getCategories();
    const count = new Map();
    for (const p of products) count.set(p.category_id || 0, (count.get(p.category_id || 0) || 0) + 1);
    const known = new Set(cats.map((c) => c.id));
    const list = cats.filter((c) => count.get(c.id)).map((c) => ({ id: c.id, name: c.name, name_zh: c.name_zh, emoji: c.emoji, n: count.get(c.id) }));
    // Món không có danh mục (hoặc danh mục đã bị xóa) → "Khác"
    const other = products.filter((p) => !p.category_id || !known.has(p.category_id)).length;
    return { list, other };
}

function send(ctx, edit, text, keyboard) {
    return edit ? ctx.editMessageText(text, keyboard) : ctx.reply(text, keyboard);
}

function hideSoldOut(ctx) {
    return ctx.session?.hideSoldOut ?? (require('../services/settingsService').get('hide_out_of_stock', '0') === '1');
}

function filterRow(ctx, scope) {
    const hide = hideSoldOut(ctx);
    return [Markup.button.callback(i18n.t(i18n.langOf(ctx), hide ? 'btn_show_sold_out' : 'btn_hide_sold_out'), `stockfilter_${hide ? 'show' : 'hide'}_${scope}`)];
}

/** Màn đầu: danh mục (hoặc danh sách sản phẩm nếu chưa dùng danh mục). */
function sendProductList(ctx, edit = false) {
    const lang = i18n.langOf(ctx);
    const products = productService.getForBot({ hideOutOfStock: hideSoldOut(ctx) });
    if (products.length === 0) return send(ctx, edit, i18n.t(lang, 'no_products'), Markup.inlineKeyboard([filterRow(ctx, 'all')]));

    const { list, other } = categoriesFor(products);
    if (!list.length) {
        const kb = productListKeyboard(products, lang);
        kb.reply_markup.inline_keyboard.push(filterRow(ctx, 'all'));
        return send(ctx, edit, i18n.t(lang, 'product_header'), kb);
    }

    const rows = list.map((c) => [Markup.button.callback(`${c.emoji || '📁'} ${catName(c, lang)} (${c.n})`, `cat_${c.id}`)]);
    if (other) rows.push([Markup.button.callback(`${i18n.t(lang, 'category_other')} (${other})`, 'cat_0')]);
    rows.push(filterRow(ctx, 'all'));
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_refresh'), 'refresh_products')]);
    return send(ctx, edit, i18n.t(lang, 'choose_category'), Markup.inlineKeyboard(rows));
}

/** Sản phẩm của một danh mục (0 = Khác) + nút quay lại danh mục. */
function sendCategory(ctx, categoryId) {
    const lang = i18n.langOf(ctx);
    const products = productService.getForBot({ hideOutOfStock: hideSoldOut(ctx) });
    const known = new Set(productService.getCategories().map((c) => c.id));
    const inCat = categoryId
        ? products.filter((p) => p.category_id === categoryId)
        : products.filter((p) => !p.category_id || !known.has(p.category_id));
    const cat = productService.getCategories().find((c) => c.id === categoryId);
    const title = cat ? `${cat.emoji || '📁'} ${catName(cat, lang)}` : i18n.t(lang, 'category_other');

    const kb = productListKeyboard(inCat, lang);
    const rows = kb.reply_markup.inline_keyboard.filter((r) => !r.some((b) => b.callback_data === 'refresh_products'));
    rows.push(filterRow(ctx, `cat${categoryId}`));
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_back_categories'), 'cat_back')]);
    const text = inCat.length ? i18n.t(lang, 'category_header', { name: title }) : i18n.t(lang, 'category_empty', { name: title });
    return ctx.editMessageText(text, Markup.inlineKeyboard(rows));
}

module.exports = (bot) => {
    bot.command('product', (ctx) => {
        sendProductList(ctx);
    });

    // Refresh products callback
    bot.action('refresh_products', (ctx) => {
        ctx.answerCbQuery(i18n.t(i18n.langOf(ctx), 'refreshing'));
        sendProductList(ctx, true);
    });

    bot.action(/^cat_(\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        return sendCategory(ctx, parseInt(ctx.match[1], 10));
    });

    bot.action(/^stockfilter_(show|hide)_(all|cat\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        ctx.session ??= {};
        ctx.session.hideSoldOut = ctx.match[1] === 'hide';
        return ctx.match[2] === 'all' ? sendProductList(ctx, true) : sendCategory(ctx, Number(ctx.match[2].slice(3)));
    });

    bot.action('cat_back', async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        return sendProductList(ctx, true);
    });
};

module.exports.sendProductList = sendProductList;
module.exports.categoriesFor = categoriesFor;
