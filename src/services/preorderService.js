/**
 * ĐẶT TRƯỚC khi hết hàng: khách trả bằng số dư ví (nạp ví tối thiểu theo cài đặt), đơn nằm ở trạng thái
 * "Đã trả tiền, chờ hàng". Nhập hàng (hoặc nguồn sỉ có hàng lại) → bot tự giao, ai đặt trước giao trước.
 * - Trừ ví + tạo đơn trong MỘT giao dịch: không đủ tiền thì không có đơn, bấm 2 lần không trừ 2 lần.
 * - Khách hủy được bất cứ lúc nào trước khi giao → hoàn đủ vào ví (mỗi đơn hoàn 1 lần).
 */
const { customAlphabet } = require('nanoid');
const db = require('../database');
const settings = require('./settingsService');
const wallet = require('./walletService');

const genCode = customAlphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 6);
const MAX_QTY = 10;
const MAX_OPEN_PER_USER = 5;

const enabled = () => settings.get('preorder_enabled', '1') === '1';

const stockOf = (p) => (p.display_stock || p.stock_count || 0);

/** Sản phẩm đang hết hàng và shop cho đặt trước. */
function canPreorder(product) {
    return !!(product && enabled() && product.is_active && !product.contact_only && stockOf(product) <= 0);
}

/** Số đơn đặt trước đang chờ của khách (mọi sản phẩm). */
const openCount = (userId) => db.prepare("SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND preorder = 1 AND status = 'paid'").get(userId).c;

/** Thứ tự của đơn trong hàng chờ sản phẩm (1 = được giao đầu tiên). */
function position(order) {
    return db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE product_id = ? AND status = 'paid'
        AND (paid_at < ? OR (paid_at = ? AND id <= ?))`).get(order.product_id, order.paid_at, order.paid_at, order.id).c;
}

/**
 * Khách đặt trước: trừ ví + tạo đơn "đã trả tiền". Trả { ok, order, position } hoặc { ok:false, code, vars }.
 * code: off | in_stock | qty | too_many | insufficient
 */
function place(userId, product, quantity, lang = 'vi') {
    if (!product || !enabled() || !product.is_active || product.contact_only) return { ok: false, code: 'off' };
    if (stockOf(product) > 0) return { ok: false, code: 'in_stock' };
    if (!(Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= MAX_QTY)) return { ok: false, code: 'qty' };
    if (openCount(userId) >= MAX_OPEN_PER_USER) return { ok: false, code: 'too_many', vars: { n: MAX_OPEN_PER_USER } };
    const total = require('./productService').quote(product, quantity, lang).total;
    if (wallet.getBalance(userId) < total) {
        return { ok: false, code: 'insufficient', vars: insufficientVars(userId, total) };
    }
    let orderId;
    try {
        db.transaction(() => {
            orderId = db.prepare(`INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status, paid_at, preorder)
                VALUES (?, ?, ?, ?, ?, 'paid', CURRENT_TIMESTAMP, 1)`).run(userId, product.id, quantity, total, 'PRE' + genCode()).lastInsertRowid;
            wallet.debit(userId, total, 'purchase', { ref: 'order:' + orderId, orderId, note: `Đặt trước đơn #${orderId}` });
        })();
    } catch (err) {
        if (/không đủ/.test(err.message)) return { ok: false, code: 'insufficient', vars: insufficientVars(userId, total) };
        throw err;
    }
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    return { ok: true, order, position: position(order) };
}

/** Số tiền cần nạp thêm (ít nhất bằng mức nạp tối thiểu). */
function insufficientVars(userId, total) {
    const have = wallet.getBalance(userId);
    const topup = Math.min(Math.max(total - have, wallet.minTopup()), wallet.MAX_TOPUP);
    return { need: total, have, topup, min: wallet.minTopup() };
}

/**
 * Khách hủy đơn đặt trước chưa giao → hoàn đủ vào ví. Không hủy được khi bot đang mua bên nguồn cho đơn đó.
 * Trả { ok, order, balance } hoặc { ok:false }.
 */
function cancel(userId, orderId) {
    let order = null;
    db.transaction(() => {
        const changed = db.prepare(`UPDATE orders SET status = 'refunded' WHERE id = ? AND user_id = ? AND preorder = 1 AND status = 'paid'
            AND (supplier_status IS NULL OR supplier_status = 'failed')`).run(orderId, userId).changes;
        if (!changed) return;
        order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
        wallet.credit(userId, order.total_price, 'refund', { ref: 'refund:order:' + orderId, orderId, note: `Khách hủy đặt trước #${orderId}` });
    })();
    if (!order) return { ok: false };
    require('./auditService').log(null, 'khach-huy-dat-truoc', { order_id: orderId, so_tien: order.total_price });
    return { ok: true, order, balance: wallet.getBalance(userId) };
}

/** Đơn đặt trước đang chờ của một khách. */
function openForUser(userId) {
    return db.prepare(`SELECT o.*, p.name AS product_name, p.name_zh AS product_name_zh FROM orders o JOIN products p ON p.id = o.product_id
        WHERE o.user_id = ? AND o.preorder = 1 AND o.status = 'paid' ORDER BY o.id`).all(userId);
}

/**
 * Sau khi đồng bộ nguồn sỉ: sản phẩm nguồn có hàng lại → bot tự mua & giao các đơn đặt trước (ai trước giao trước).
 * Chỉ lấy đơn chưa thử mua (đơn đã lỗi thì chủ shop bấm "Thử lấy lại từ nguồn") để không báo lỗi lặp lại.
 */
async function deliverSupplierWaiting(bot) {
    if (!bot) return 0;
    const fulfill = require('./supplierFulfill');
    const rows = db.prepare(`SELECT o.id, o.product_id, o.quantity, p.supplier_stock FROM orders o JOIN products p ON p.id = o.product_id
        WHERE o.status = 'paid' AND o.preorder = 1 AND p.supplier_id IS NOT NULL AND o.supplier_status IS NULL
          AND COALESCE(p.supplier_stock, 0) > 0
        ORDER BY o.paid_at, o.id`).all();
    let delivered = 0;
    const stopped = new Set();
    for (const o of rows) {
        if (stopped.has(o.product_id)) continue;
        const p = db.prepare('SELECT supplier_stock FROM products WHERE id = ?').get(o.product_id);
        if (!p || (p.supplier_stock || 0) < o.quantity) { stopped.add(o.product_id); continue; }
        const r = await fulfill.deliver(bot, o.id);
        if (r.success) delivered++;
        else stopped.add(o.product_id);
    }
    if (delivered) {
        await require('./notifyService').notifyTeam(bot, `📦 Nguồn sỉ có hàng lại: bot đã tự mua & giao ${delivered} đơn đặt trước.`, {});
    }
    return delivered;
}

module.exports = { enabled, canPreorder, place, cancel, position, openForUser, openCount, deliverSupplierWaiting, MAX_QTY, MAX_OPEN_PER_USER };
