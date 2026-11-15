/**
 * Tự động chuyển đơn chờ thanh toán quá hạn sang trạng thái "expired".
 * - Giúp danh sách /pending của admin gọn, không phình mãi.
 * - Đơn hết hạn vẫn được giao nếu sau đó khách chuyển khoản (xem emailPayment).
 */
const config = require('../config');
const orderService = require('./orderService');

const CHECK_EVERY_MS = 60 * 1000;
// Chỉ nhắn báo cho khách với đơn mới hết hạn gần đây (tránh nhắn hàng loạt đơn cũ khi bật bot lại)
const NOTIFY_WITHIN_MS = 2 * 60 * 60 * 1000;

function runOnce(bot) {
    const expired = orderService.expireOld(config.ORDER_EXPIRE_MINUTES);
    for (const o of expired) {
        const createdMs = new Date(o.created_at.replace(' ', 'T') + 'Z').getTime();
        if (Date.now() - createdMs > NOTIFY_WITHIN_MS) continue;
        bot.telegram
            .sendMessage(
                o.user_id,
                `⏰ Đơn #${o.id} (${o.product_name}) đã hết hạn thanh toán sau ${config.ORDER_EXPIRE_MINUTES} phút.\n\n` +
                    `• Nếu bạn <b>đã chuyển khoản</b>: hàng vẫn được giao tự động, bạn không cần làm gì thêm.\n` +
                    `• Nếu <b>chưa</b>: vui lòng đặt lại đơn mới bằng /product.`,
                { parse_mode: 'HTML' }
            )
            .catch(() => {}); // khách có thể đã chặn bot
    }
    if (expired.length > 0) console.log(`⌛ Đã chuyển ${expired.length} đơn quá hạn sang "expired".`);
    return expired.length;
}

function start(bot) {
    runOnce(bot);
    setInterval(() => {
        try {
            runOnce(bot);
        } catch (err) {
            console.error('⌛ Lỗi tự hết hạn đơn:', err.message);
        }
    }, CHECK_EVERY_MS);
    console.log(`⌛ Đơn chờ thanh toán tự hết hạn sau ${config.ORDER_EXPIRE_MINUTES} phút.`);
}

module.exports = { start, runOnce };
