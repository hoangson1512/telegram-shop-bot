/**
 * Bot: đặt trước sản phẩm hết hàng (trả bằng số dư ví), hủy đặt trước (hoàn vào ví).
 *  preq_{productId}_{qty}  → màn xác nhận (đủ tiền: nút trả; thiếu: nút nạp thêm)
 *  preok_{productId}_{qty} → trừ ví + tạo đơn đặt trước
 *  precancel_{orderId}     → khách hủy, hoàn tiền vào ví
 */
const { Markup } = require('telegraf');
const productService = require('../services/productService');
const preorder = require('../services/preorderService');
const wallet = require('../services/walletService');
const messages = require('../utils/messages');
const { formatPrice } = require('../utils/keyboard');
const i18n = require('../i18n');

/** Màn sản phẩm hết hàng có cho đặt trước: chọn số lượng. */
async function showPreorder(ctx, product) {
    const lang = i18n.langOf(ctx);
    if (lang === 'zh') return ctx.reply(i18n.t(lang, 'usdt_only'));
    const rows = [[1, 2, 3, 5].map((n) => Markup.button.callback(String(n), `preq_${product.id}_${n}`))];
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_custom_quantity'), `preqty_${product.id}`)]);
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_back'), 'refresh_products')]);
    await require('./productSelect').replyWithProduct(ctx, product, i18n.t(lang, 'preorder_intro', {
        name: messages.esc(i18n.productName(product, lang)), price: productService.priceText(product, lang),
        bal: formatPrice(wallet.getBalance(ctx.from.id)), min: formatPrice(wallet.minTopup()),
        desc: i18n.productDescription(product, lang),
    }), Markup.inlineKeyboard(rows));
}

function errorText(lang, r) {
    const v = r.vars || {};
    if (r.code === 'insufficient') {
        return i18n.t(lang, 'preorder_err_insufficient', { need: formatPrice(v.need), have: formatPrice(v.have), topup: formatPrice(v.topup), min: formatPrice(v.min) });
    }
    return i18n.t(lang, 'preorder_err_' + r.code, v);
}

async function confirmQuantity(ctx, productId, qty) {
        const lang = i18n.langOf(ctx);
        if (lang === 'zh') return ctx.reply(i18n.t(lang, 'usdt_only'));
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        const product = productService.getById(productId);
        if (!product || !product.is_active) return ctx.reply(i18n.t(lang, 'product_missing'));
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > preorder.MAX_QTY) {
            return ctx.reply(i18n.t(lang, 'quantity_input_invalid', { max: preorder.MAX_QTY }));
        }
        if (!preorder.canPreorder(product)) {
            // Có hàng lại rồi → mua bình thường
            return require('./productSelect').showProduct(ctx, product.id);
        }
        const total = productService.quote(product, qty, lang).total;
        const have = wallet.getBalance(ctx.from.id);
        const name = messages.esc(i18n.productName(product, lang));
        if (have >= total) {
            return ctx.replyWithHTML(i18n.t(lang, 'preorder_confirm', { name, qty, total: formatPrice(total), bal: formatPrice(have) }),
                Markup.inlineKeyboard([
                    [Markup.button.callback(i18n.t(lang, 'btn_preorder_pay', { total: formatPrice(total) }), `preok_${product.id}_${qty}`)],
                    [Markup.button.callback(i18n.t(lang, 'btn_cancel'), 'cancel_order')],
                ]));
        }
        const r = { code: 'insufficient', vars: { need: total, have, topup: Math.min(Math.max(total - have, wallet.minTopup()), wallet.MAX_TOPUP), min: wallet.minTopup() } };
        return ctx.replyWithHTML(i18n.t(lang, 'preorder_summary', { name, qty, total: formatPrice(total) }) + errorText(lang, r),
            Markup.inlineKeyboard([
                [Markup.button.callback(i18n.t(lang, 'btn_topup_amount', { amount: formatPrice(r.vars.topup) }), `nap_${r.vars.topup}`)],
                [Markup.button.callback(i18n.t(lang, 'btn_cancel'), 'cancel_order')],
            ]));
}

/** Chỉ nhận số khi khách đang ở bước nhập; điều hướng khác sẽ bỏ bước nhập cũ. */
async function quantityInput(ctx, next) {
    const pending = ctx.session?.preorderQuantity;
    if (!pending) return next();
    const text = String(ctx.message?.text || '').trim();
    if (ctx.callbackQuery || text.startsWith('/') || Date.now() > pending.expiresAt) {
        delete ctx.session.preorderQuantity;
        return next();
    }
    if (!ctx.message?.text) return next();
    const qty = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > preorder.MAX_QTY) {
        return ctx.reply(i18n.t(i18n.langOf(ctx), 'quantity_input_invalid', { max: preorder.MAX_QTY }));
    }
    delete ctx.session.preorderQuantity;
    return confirmQuantity(ctx, pending.productId, qty);
}

module.exports = (bot) => {
    bot.action(/^preqty_(\d+)$/, async (ctx) => {
        const lang = i18n.langOf(ctx);
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        if (lang === 'zh') return ctx.reply(i18n.t(lang, 'usdt_only'));
        const product = productService.getById(Number(ctx.match[1]));
        if (!product || !product.is_active) return ctx.reply(i18n.t(lang, 'product_missing'));
        if (!preorder.canPreorder(product)) return require('./productSelect').showProduct(ctx, product.id);
        ctx.session ??= {};
        ctx.session.preorderQuantity = { productId: product.id, expiresAt: Date.now() + 5 * 60 * 1000 };
        return ctx.reply(i18n.t(lang, 'quantity_input_prompt', { max: preorder.MAX_QTY }),
            Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_cancel'), 'refresh_products')]]));
    });

    bot.action(/^preq_(\d+)_(\d+)$/, ctx => confirmQuantity(ctx, Number(ctx.match[1]), Number(ctx.match[2])));

    bot.action(/^preok_(\d+)_(\d+)$/, async (ctx) => {
        const lang = i18n.langOf(ctx);
        if (lang === 'zh') return ctx.reply(i18n.t(lang, 'usdt_only'));
        require('../services/userService').findOrCreate(ctx.from);
        const product = productService.getById(parseInt(ctx.match[1], 10));
        const r = preorder.place(ctx.from.id, product, parseInt(ctx.match[2], 10), lang);
        if (!r.ok) {
            if (r.code === 'in_stock') {
                try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
                return require('./productSelect').showProduct(ctx, product.id);
            }
            const text = errorText(lang, r);
            try { await ctx.answerCbQuery(text.replace(/<[^>]+>/g, '').slice(0, 190), { show_alert: true }); } catch (e) { /* bỏ qua */ }
            return ctx.replyWithHTML('❌ ' + text);
        }
        try { await ctx.answerCbQuery(i18n.t(lang, 'preorder_done_short')); } catch (e) { /* bỏ qua */ }
        try { await ctx.editMessageReplyMarkup(undefined); } catch (e) { /* tin cũ: bỏ qua */ }
        await ctx.replyWithHTML(i18n.t(lang, 'preorder_done', {
            id: r.order.id, name: messages.esc(i18n.productName(product, lang)), qty: r.order.quantity,
            total: formatPrice(r.order.total_price), pos: r.position, bal: formatPrice(wallet.getBalance(ctx.from.id)),
        }), Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_preorder_cancel'), `precancel_${r.order.id}`)]]));

        const who = messages.esc([ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ')) || 'Khách';
        await require('../services/notifyService').notifyTeam(bot,
            `⏳ <b>ĐẶT TRƯỚC #${r.order.id}</b> (đã trừ ví ${formatPrice(r.order.total_price)})\n` +
            `👤 ${who} (<code>${ctx.from.id}</code>)\n📦 ${messages.esc(product.name)} × ${r.order.quantity} · thứ tự chờ: ${r.position}\n` +
            (product.supplier_id
                ? 'Nguồn sỉ có hàng lại là bot tự mua & giao. Nhớ để đủ tiền bên nguồn.'
                : 'Nhập hàng cho sản phẩm này là bot tự giao theo thứ tự.'),
            { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
    });

    bot.action(/^precancel_(\d+)$/, async (ctx) => {
        const lang = i18n.langOf(ctx);
        const r = preorder.cancel(ctx.from.id, parseInt(ctx.match[1], 10));
        if (!r.ok) {
            try { await ctx.answerCbQuery(i18n.t(lang, 'preorder_cancel_fail'), { show_alert: true }); } catch (e) { /* bỏ qua */ }
            return;
        }
        try { await ctx.answerCbQuery(i18n.t(lang, 'cancelled_short')); } catch (e) { /* bỏ qua */ }
        try { await ctx.editMessageReplyMarkup(undefined); } catch (e) { /* bỏ qua */ }
        await ctx.replyWithHTML(i18n.t(lang, 'preorder_cancelled', { id: r.order.id, amount: formatPrice(r.order.total_price), bal: formatPrice(r.balance) }));
        await require('../services/notifyService').notifyTeam(bot,
            `↩️ Khách hủy đặt trước #${r.order.id}, đã hoàn ${formatPrice(r.order.total_price)} vào ví khách (<code>${ctx.from.id}</code>).`,
            { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
    });
};

module.exports.showPreorder = showPreorder;
module.exports.quantityInput = quantityInput;
