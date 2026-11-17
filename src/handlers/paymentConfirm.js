const config = require('../config');
const orderService = require('../services/orderService');
const productService = require('../services/productService');
const messages = require('../utils/messages');
const { postDeliveryKeyboard } = require('../utils/keyboard');
const i18n = require('../i18n');

module.exports = (bot) => {
    // User clicks "Đã thanh toán" button
    bot.action(/^check_paid_(\d+)$/, async (ctx) => {
        const orderId = parseInt(ctx.match[1]);
        const order = orderService.getById(orderId);
        const lang = i18n.langOf(ctx);

        // Chỉ chủ đơn mới xem được trạng thái đơn (không lộ thông tin đơn của người khác)
        if (!order || order.user_id !== ctx.from.id) {
            return ctx.answerCbQuery(i18n.t(lang, 'order_missing'));
        }

        if (order.status === 'delivered') {
            return ctx.answerCbQuery(i18n.t(lang, 'order_delivered'));
        }

        if (order.status === 'cancelled') {
            return ctx.answerCbQuery(i18n.t(lang, 'order_was_cancelled'));
        }

        // For now, show pending message (admin needs to confirm)
        ctx.answerCbQuery();
        ctx.replyWithHTML(i18n.t(lang, 'payment_pending'));
    });

    // Data main callback
    bot.action('data_main', (ctx) => {
        ctx.answerCbQuery();
        // Nút "📊 Data chính" trong tin giao hàng cũ: giờ mở danh sách đơn đã mua
        return require('../commands/donhang').showList(ctx, 0);
    });

    // Buy again callback
    bot.action('buy_again', (ctx) => {
        ctx.answerCbQuery();
        // Trigger product listing
        const lang = i18n.langOf(ctx);
        const products = productService.getForBot();
        const { productListKeyboard } = require('../utils/keyboard');
        ctx.reply(i18n.t(lang, 'product_header'), productListKeyboard(products, lang));
    });
};

/**
 * Gửi lại một lần nếu lỗi mạng. Khách đã chặn bot (403) thì thử lại vô ích nên bỏ qua.
 */
async function sendWithRetry(fn) {
    try {
        return await fn();
    } catch (err) {
        const code = err.code || (err.response && err.response.error_code);
        if (code === 403) throw err;
        await new Promise((r) => setTimeout(r, 1500));
        return fn();
    }
}

/**
 * Gửi tin giao hàng cho khách. Trả về { ok, error }.
 */
async function sendDelivery(bot, order, accounts) {
    const product = productService.getById(order.product_id);
    const lang = i18n.langOf(order.user_id);
    try {
        await sendWithRetry(() =>
            bot.telegram.sendMessage(order.user_id, messages.orderSuccessNotify(order.quantity, lang), { parse_mode: 'HTML' })
        );
        await sendWithRetry(() =>
            bot.telegram.sendMessage(order.user_id, messages.orderSuccess(product, order.quantity, accounts, lang), {
                parse_mode: 'HTML',
                ...postDeliveryKeyboard(order.id, !!(product && product.warranty_days > 0), lang),
            })
        );
        return { ok: true };
    } catch (err) {
        return { ok: false, error: err.description || err.message || String(err) };
    }
}

/**
 * Báo admin: đã trừ kho nhưng không gửi được hàng cho khách.
 */
async function alertSendFailure(bot, orderId, error) {
    console.error(`Failed to send delivery of order #${orderId}:`, error);
    const text =
        `❗ <b>Đơn #${orderId} đã trừ kho nhưng KHÔNG gửi được hàng cho khách</b>\n` +
        `Lý do: ${messages.esc(error)}\n\n` +
        `Khách có thể đã chặn bot hoặc chưa từng /start. Hãy liên hệ khách, rồi gõ <code>/resend ${orderId}</code> ` +
        `hoặc bấm "Gửi lại hàng" trên trang quản lý để gửi lại.`;
    await require('../services/notifyService').notifyTeam(bot, text, {
        ownerExtra: { parse_mode: 'HTML' },
        staffExtra: { parse_mode: 'HTML' },
    });
}

/**
 * Deliver order (called by admin confirm or email watcher).
 * Trả về { success, accounts, order, sent }: sent=false nghĩa là đã trừ kho nhưng KHÔNG gửi được cho khách
 * (admin được báo ngay và dùng /resend để gửi lại).
 */
async function deliverOrder(bot, orderId, { manual = false } = {}) {
    // Sản phẩm lấy từ nguồn sỉ: mua bên nguồn rồi giao (không dùng kho tay)
    const pre = orderService.getById(orderId);
    const preProduct = pre && productService.getById(pre.product_id);
    if (preProduct && preProduct.supplier_id) return require('../services/supplierFulfill').deliver(bot, orderId, { manual });

    const result = orderService.confirmAndDeliver(orderId);

    if (!result.success) {
        return result;
    }

    const sent = await sendDelivery(bot, result.order, result.accounts);
    orderService.markDeliverySent(orderId, sent.ok);
    result.sent = sent.ok;
    if (!sent.ok) await alertSendFailure(bot, orderId, sent.error);
    await require('../services/stockAlert').check(bot, result.order.product_id);
    // Người trong shop giao tay: trừ lại tiền chuyển thiếu của đơn đang giữ trong ví khách
    if (manual) await require('../services/walletService').reclaimUnderpay(bot, orderId);

    return result;
}

/**
 * Sau khi nhập hàng: tự giao các đơn ĐÃ TRẢ TIỀN đang chờ hàng của sản phẩm đó, ai trả trước giao trước.
 * Dừng khi hết hàng. Báo chủ shop / nhân viên số đơn đã tự giao. Trả về số đơn đã giao.
 */
async function deliverWaitingPaid(bot, productId) {
    const waiting = orderService.paidWaiting(productId);
    let delivered = 0;
    for (const o of waiting) {
        const r = await deliverOrder(bot, o.id);
        if (!r.success) break;
        delivered++;
    }
    if (delivered) {
        await require('../services/notifyService').notifyTeam(bot,
            `📦 Vừa nhập hàng: bot đã tự giao ${delivered} đơn đã trả tiền đang chờ hàng` +
            (waiting.length > delivered ? ` (còn ${waiting.length - delivered} đơn chờ, kho chưa đủ).` : '.'), {});
    }
    return delivered;
}

module.exports.deliverOrder = deliverOrder;
module.exports.deliverWaitingPaid = deliverWaitingPaid;
module.exports.sendDelivery = sendDelivery;

module.exports.alertSendFailure = alertSendFailure;
