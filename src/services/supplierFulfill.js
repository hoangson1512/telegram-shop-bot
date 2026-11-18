/**
 * Giao đơn của sản phẩm lấy từ NGUỒN SỈ: khách đã trả tiền → bot mua bên nguồn → giao cho khách.
 *
 * - Mỗi đơn chỉ mua MỘT lần: "giành" đơn bằng một câu UPDATE có điều kiện (bấm 2 lần / 2 email cùng lúc không mua đôi).
 * - Giá bên nguồn tăng cao hơn số tiền khách đã trả → KHÔNG mua (tránh lỗ), giữ đơn chờ, báo chủ shop.
 * - Nguồn lỗi / hết hàng / hết tiền → đơn ở trạng thái "Đã trả tiền, chờ giao", báo chủ shop cách xử lý
 *   (nạp tiền nguồn rồi bấm "Thử lấy lại từ nguồn", hoặc "Hủy & hoàn tiền vào ví").
 */
const db = require('../database');
const supplierService = require('./supplierService');

const STUCK_MS = 10 * 60 * 1000; // lần mua treo quá 10 phút mới cho thử lại
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function alertTeam(bot, text) {
    if (!bot) return;
    await require('./notifyService').notifyTeam(bot, text, { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
}

async function deliver(bot, orderId, { manual = false } = {}) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return { success: false, error: 'Đơn hàng không tồn tại' };
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(order.product_id);
    const supplier = product && supplierService.get(product.supplier_id);
    if (!supplier) return { success: false, error: 'Sản phẩm không còn gắn nguồn sỉ' };

    const now = Date.now();
    const claimed = db.prepare(`
        UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP),
          supplier_status = 'buying', supplier_attempt_at = ?, supplier_error = NULL
        WHERE id = ? AND status IN ('pending', 'expired', 'paid')
          AND (supplier_status IS NULL OR supplier_status = 'failed' OR (supplier_status = 'buying' AND supplier_attempt_at < ?))
    `).run(now, orderId, now - STUCK_MS).changes;
    if (!claimed) return { success: false, error: 'Đơn hàng đã được xử lý' };

    const fail = async (error, hint = '') => {
        db.prepare("UPDATE orders SET supplier_status = 'failed', supplier_error = ? WHERE id = ?").run(String(error).slice(0, 300), orderId);
        await alertTeam(bot,
            `❗ <b>Nguồn sỉ không giao được đơn #${orderId}</b>\n📦 ${esc(product.name)} × ${order.quantity} · nguồn "${esc(supplier.name)}"\n` +
            `Lý do: ${esc(error)}\n${hint}\n` +
            `Khách ĐÃ trả tiền, đơn đang chờ. Cách xử lý: nạp tiền / kiểm tra bên nguồn rồi mở trang quản lý → Đơn hàng → đơn #${orderId} → ` +
            `"Thử lấy lại từ nguồn", hoặc "Hủy & hoàn tiền vào ví".`);
        return { success: false, error, alerted: true, order };
    };

    if (!supplier.active) return fail('Nguồn đang tắt trên trang quản lý.');

    // Kiểm tra giá + kho mới nhất bên nguồn (không mua lỗ)
    let unitPrice = product.supplier_price;
    try {
        const fresh = await supplierService.getItem(supplier, product.supplier_item_id);
        if (fresh) {
            if (fresh.price !== null && fresh.price !== undefined) unitPrice = fresh.price;
            if (fresh.stock < order.quantity) {
                db.prepare('UPDATE products SET supplier_stock = ? WHERE id = ?').run(Math.max(0, fresh.stock), product.id);
                return fail(`Nguồn chỉ còn ${Math.max(0, fresh.stock)} cái, đơn cần ${order.quantity}.`);
            }
        }
    } catch (e) { /* không lấy được giá mới thì dùng giá đã đồng bộ */ }
    if (unitPrice !== null && unitPrice !== undefined && unitPrice * order.quantity > order.total_price) {
        return fail(`Giá bên nguồn hiện là ${vnd(unitPrice)}/cái (${vnd(unitPrice * order.quantity)}), cao hơn số tiền khách đã trả ${vnd(order.total_price)}. Bot không mua để tránh lỗ.`);
    }

    // Mã chống trùng gửi nguồn: giữ nguyên khi lần trước CHƯA RÕ (quá thời gian) để nguồn không mua 2 lần;
    // nguồn đã chắc chắn từ chối (hết tiền, hết hàng…) thì lần thử lại dùng mã mới.
    const tries = order.supplier_tries || 0;
    const ref = (order.payment_code || `ORDER-${orderId}`) + (tries ? `-R${tries}` : '');
    let bought;
    try {
        bought = await supplierService.buy(supplier, product.supplier_item_id, order.quantity, ref);
    } catch (e) {
        if (e.definite) db.prepare('UPDATE orders SET supplier_tries = COALESCE(supplier_tries, 0) + 1 WHERE id = ?').run(orderId);
        const timeout = /quá thời gian/.test(e.message);
        return fail(e.message, timeout ? '⚠️ Nguồn không trả lời kịp: hãy KIỂM TRA bên nguồn xem đã mua/trừ tiền chưa trước khi thử lại (tránh mua 2 lần).' : '');
    }

    const accounts = bought.accounts;
    db.transaction(() => {
        const ins = db.prepare('INSERT INTO stock (product_id, data, is_sold, sold_to, sold_at, order_id) VALUES (?, ?, 1, ?, CURRENT_TIMESTAMP, ?)');
        for (const a of accounts) ins.run(product.id, a, order.user_id, orderId);
        db.prepare(`UPDATE orders SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP, unit_cost = ?, supplier_status = 'bought',
            supplier_order_id = ?, supplier_error = NULL WHERE id = ?`).run(unitPrice === undefined ? null : unitPrice, bought.orderId, orderId);
        db.prepare('UPDATE products SET supplier_stock = MAX(COALESCE(supplier_stock, 0) - ?, 0) WHERE id = ?').run(order.quantity, product.id);
    })();

    const { sendDelivery, alertSendFailure } = require('../handlers/paymentConfirm');
    const delivered = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const sent = await sendDelivery(bot, delivered, accounts);
    db.prepare('UPDATE orders SET delivery_sent = ? WHERE id = ?').run(sent.ok ? 1 : 0, orderId);
    if (!sent.ok) await alertSendFailure(bot, orderId, sent.error);
    if (accounts.length < order.quantity) {
        await alertTeam(bot, `⚠️ Đơn #${orderId}: nguồn "${esc(supplier.name)}" chỉ trả ${accounts.length}/${order.quantity} tài khoản. ` +
            `Đã giao cho khách số nhận được — hãy giao bù hoặc hoàn tiền phần thiếu (Người dùng → Điều chỉnh ví).`);
    }
    if (manual) await require('./walletService').reclaimUnderpay(bot, orderId);
    return { success: true, accounts, order: delivered, sent: sent.ok };
}

module.exports = { deliver, STUCK_MS };
