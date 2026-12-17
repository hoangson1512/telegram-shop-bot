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

const STUCK_MS = 10 * 60 * 1000; // giữ tương thích cho các nơi dùng ngưỡng thời gian này
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function alertTeam(bot, text) {
    if (!bot) return;
    await require('./notifyService').notifyTeam(bot, text, { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
}

async function deliver(bot, orderId, { manual = false } = {}) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return { success: false, error: 'Đơn hàng không tồn tại' };
    if (['unknown', 'buying'].includes(order.supplier_status)) return { success: false, error: 'Chưa rõ kết quả mua nguồn. Cần đối soát trước khi mua lại hoặc hoàn tiền.' };
    if (order.supplier_status === 'partial') {
        if (order.status !== 'paid') return {success:false,error:'Đơn hàng đã được xử lý'};
        let accounts;
        db.transaction(() => {
            const held = db.prepare('SELECT data,cost FROM stock WHERE order_id=? AND is_sold=1 AND claim_id IS NULL ORDER BY id').all(orderId);
            const missing = order.quantity - held.length;
            if (missing < 0) return;
            const extra = require('./productService').getAvailableStock(order.product_id, missing);
            if (extra.length < missing) return;
            require('./productService').markSold(extra.map(x => x.id), order.user_id, orderId);
            const costRows = held.map(x => ({cost:x.cost ?? order.unit_cost})).concat(extra);
            const unitCost = require('./productService').unitCostOf(costRows,order.product_id);
            db.prepare("UPDATE orders SET status='delivered',supplier_status='bought',delivered_at=CURRENT_TIMESTAMP,unit_cost=?,supplier_error=NULL WHERE id=? AND supplier_status='partial'").run(unitCost,orderId);
            accounts = held.map(x => x.data).concat(extra.map(x => x.data));
        })();
        if (!accounts) return { success:false,error:'Đơn giao thiếu: hãy bổ sung đủ hàng vào kho trước khi giao lại.' };
        const done = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
        const sent = await require('../handlers/paymentConfirm').sendDelivery(bot, done, accounts);
        require('./orderService').markDeliverySent(orderId,sent.ok);
        if (!sent.ok) await require('../handlers/paymentConfirm').alertSendFailure(bot,orderId,sent.error);
        return {success:true,accounts,order:done,sent:sent.ok};
    }
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(order.product_id);
    let supplier = product && supplierService.get(product.supplier_id);
    if (!supplier) return { success: false, error: 'Sản phẩm không còn gắn nguồn sỉ' };

    const now = Date.now();
    const claimed = db.prepare(`
        UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP),
          supplier_status = 'buying', supplier_attempt_at = ?, supplier_error = NULL
        WHERE id = ? AND status IN ('pending', 'expired', 'paid')
          AND (supplier_status IS NULL OR supplier_status = 'failed')
    `).run(now, orderId).changes;
    if (!claimed) return { success: false, error: 'Đơn hàng đã được xử lý' };

    // Các nguồn của sản phẩm (chính + dự phòng), thử theo thứ tự: còn đủ hàng trước, rẻ trước
    const sources = supplierService.buyOrder(supplierService.sourcesFor(product), order.quantity);
    const multi = sources.length > 1;

    const fail = async (error, hint = '', uncertain = false) => {
        db.prepare("UPDATE orders SET supplier_status = ?, supplier_error = ? WHERE id = ?").run(uncertain ? 'unknown' : 'failed', String(error).slice(0, 300), orderId);
        const names = sources.map((x) => (x.supplier ? x.supplier.name : '?')).join('", "');
        await alertTeam(bot,
            `❗ <b>Nguồn sỉ không giao được đơn #${orderId}</b>\n📦 ${esc(product.name)} × ${order.quantity} · ${multi ? 'đã thử các nguồn' : 'nguồn'} "${esc(names)}"\n` +
            `Lý do: ${esc(error)}\n${hint}\n` +
            `Khách ĐÃ trả tiền, đơn đang chờ. Cách xử lý: nạp tiền / kiểm tra bên nguồn rồi mở trang quản lý → Đơn hàng → đơn #${orderId} → ` +
            (uncertain ? 'Đối soát bên nguồn trước; đơn đang khóa mua lại và hoàn tiền.' : '"Thử lấy lại từ nguồn", hoặc "Hủy & hoàn tiền vào ví".'));
        return { success: false, error, alerted: true, order };
    };

    // Mã chống trùng gửi nguồn: giữ nguyên khi lần trước CHƯA RÕ (quá thời gian) để nguồn không mua 2 lần;
    // nguồn đã chắc chắn từ chối (hết tiền, hết hàng…) thì lần thử lại dùng mã mới.
    let tries = order.supplier_tries || 0;
    const reasons = [];
    const why = (src, text) => reasons.push(multi ? `${src.supplier ? src.supplier.name : 'Nguồn'}: ${text}` : text);
    // Số còn mới nhất của một nguồn (nhiều nguồn: ghi vào supplier_items rồi tính lại số còn gộp)
    const setStock = (src, n) => {
        if (multi) {
            db.prepare('UPDATE supplier_items SET stock = ? WHERE supplier_id = ? AND item_id = ?').run(Math.max(0, n), src.supplierId, src.itemId);
            supplierService.refreshProduct(product.id);
        } else db.prepare('UPDATE products SET supplier_stock = ? WHERE id = ?').run(Math.max(0, n), product.id);
    };

    let bought = null, unitPrice, used = null;
    for (const src of sources) {
        if (!src.supplier || !src.supplier.active) { why(src, 'Nguồn đang tắt trên trang quản lý.'); continue; }
        // Kiểm tra giá + kho mới nhất bên nguồn (không mua lỗ)
        unitPrice = src.price;
        try {
            const fresh = await supplierService.getItem(src.supplier, src.itemId);
            if (fresh) {
                if (fresh.price !== null && fresh.price !== undefined) unitPrice = fresh.price;
                if (fresh.stock < order.quantity) {
                    setStock(src, fresh.stock);
                    why(src, `Nguồn chỉ còn ${Math.max(0, fresh.stock)} cái, đơn cần ${order.quantity}.`);
                    continue;
                }
            }
        } catch (e) { /* không lấy được giá mới thì dùng giá đã đồng bộ */ }
        if (unitPrice !== null && unitPrice !== undefined && unitPrice * order.quantity > order.total_price) {
            why(src, `Giá bên nguồn hiện là ${vnd(unitPrice)}/cái (${vnd(unitPrice * order.quantity)}), cao hơn số tiền khách đã trả ${vnd(order.total_price)}. Bot không mua để tránh lỗ.`);
            continue;
        }
        const ref = (order.payment_code || `ORDER-${orderId}`) + (tries ? `-R${tries}` : '');
        db.prepare('UPDATE orders SET source_supplier_id=?,source_item_id=? WHERE id=?').run(src.supplierId,src.itemId,orderId);
        try {
            bought = await supplierService.buy(src.supplier, src.itemId, order.quantity, ref);
            used = src;
            break;
        } catch (e) {
            if (e.definite) {
                // Nguồn chắc chắn từ chối → thử nguồn kế tiếp (mã chống trùng mới)
                tries++;
                db.prepare('UPDATE orders SET supplier_tries = ? WHERE id = ?').run(tries, orderId);
                why(src, e.message);
                continue;
            }
            // Chưa rõ nguồn đã mua chưa (quá thời gian / lỗi máy chủ): DỪNG, không mua ở nguồn khác kẻo mua 2 lần
            const timeout = /quá thời gian/.test(e.message);
            return fail(multi ? `${src.supplier.name}: ${e.message}` : e.message,
                timeout ? '⚠️ Nguồn không trả lời kịp: hãy KIỂM TRA bên nguồn xem đã mua/trừ tiền chưa trước khi thử lại (tránh mua 2 lần).'
                    : '⚠️ Chưa rõ nguồn đã nhận đơn chưa: hãy kiểm tra bên nguồn trước khi thử lại.', true);
        }
    }
    if (!bought) return fail(reasons.join(' | ') || 'Không có nguồn nào để mua.');
    supplier = used.supplier;

    const accounts = bought.accounts;
    const partial = accounts.length < order.quantity;
    db.transaction(() => {
        const ins = db.prepare('INSERT INTO stock (product_id, data, is_sold, sold_to, sold_at, order_id, cost) VALUES (?, ?, 1, ?, CURRENT_TIMESTAMP, ?, ?)');
        for (const a of accounts) ins.run(product.id, a, order.user_id, orderId, unitPrice ?? null);
        db.prepare(`UPDATE orders SET status = ?, delivered_at = CASE WHEN ? THEN NULL ELSE CURRENT_TIMESTAMP END, unit_cost = ?, supplier_status = ?,
            supplier_order_id = ?, supplier_error = NULL, source_supplier_id = ?, source_item_id = ? WHERE id = ?`)
            .run(partial ? 'paid' : 'delivered', partial ? 1 : 0, unitPrice === undefined ? null : unitPrice, partial ? 'partial' : 'bought', bought.orderId, used.supplierId, used.itemId, orderId);
        if (multi) {
            db.prepare('UPDATE supplier_items SET stock = MAX(COALESCE(stock, 0) - ?, 0) WHERE supplier_id = ? AND item_id = ?').run(order.quantity, used.supplierId, used.itemId);
        } else {
            db.prepare('UPDATE products SET supplier_stock = MAX(COALESCE(supplier_stock, 0) - ?, 0) WHERE id = ?').run(order.quantity, product.id);
        }
    })();
    if (multi) supplierService.refreshProduct(product.id);

    if (partial) {
        const error = 'Nguồn trả thiếu ' + accounts.length + '/' + order.quantity + '. Hàng đã lưu; bổ sung phần thiếu vào kho rồi xác nhận giao. Chưa gửi hàng cho khách.';
        db.prepare('UPDATE orders SET supplier_error=? WHERE id=?').run(error,orderId);
        await alertTeam(bot, '⚠️ Đơn #' + orderId + ': ' + error);
        if (manual) await require('./walletService').reclaimUnderpay(bot, orderId);
        return {success:false,error,alerted:true,order:db.prepare('SELECT * FROM orders WHERE id=?').get(orderId)};
    }
    const { sendDelivery, alertSendFailure } = require('../handlers/paymentConfirm');
    const delivered = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const sent = await sendDelivery(bot, delivered, accounts);
    db.prepare('UPDATE orders SET delivery_sent = ? WHERE id = ?').run(sent.ok ? 1 : 0, orderId);
    if (!sent.ok) await alertSendFailure(bot, orderId, sent.error);
    if (manual) await require('./walletService').reclaimUnderpay(bot, orderId);
    return { success: true, accounts, order: delivered, sent: sent.ok };
}

module.exports = { deliver, STUCK_MS };
