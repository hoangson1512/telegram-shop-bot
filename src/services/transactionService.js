/**
 * Giao dịch tiền vào (từ email ngân hàng) để chủ shop đối soát trên CMS.
 */
const db = require('../database');

function record({ messageId, code, amount, result, orderId = null }) {
    db.prepare(`
        INSERT OR IGNORE INTO payment_transactions (message_id, code, amount, result, order_id)
        VALUES (?, ?, ?, ?, ?)
    `).run(String(messageId), code || null, Number.isFinite(amount) ? amount : null, result, orderId);
}

function list({ page = 1, pageSize = 25 } = {}) {
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 200);
    const pg = Math.max(parseInt(page, 10) || 1, 1);
    const total = db.prepare('SELECT COUNT(*) AS c FROM payment_transactions').get().c;
    const rows = db.prepare(`
        SELECT t.*, o.user_id, o.total_price
        FROM payment_transactions t LEFT JOIN orders o ON o.id = t.order_id
        ORDER BY t.id DESC LIMIT ? OFFSET ?
    `).all(size, (pg - 1) * size);
    return { rows, total, page: pg, pageSize: size };
}

const RESULTS = {
    delivered: { text: 'Đã giao tự động', chip: 'chip-ok' },
    delivered_send_failed: { text: 'Đã trừ kho, chưa gửi được', chip: 'chip-bad' },
    paid_no_stock: { text: 'Đã nhận tiền, hết hàng', chip: 'chip-warn' },
    underpaid: { text: 'Chuyển thiếu (đã vào ví khách)', chip: 'chip-warn' },
    topup: { text: 'Nạp ví', chip: 'chip-ok' },
    no_amount: { text: 'Không đọc được số tiền', chip: 'chip-warn' },
    not_found: { text: 'Không khớp đơn', chip: 'chip-warn' },
    not_pending: { text: 'Chuyển trùng (đã vào ví khách)', chip: 'chip-warn' },
    outgoing_suspect: { text: 'Nghi là tiền ra', chip: 'chip-muted' },
};
const resultOf = (r) => RESULTS[r] || { text: r, chip: 'chip-muted' };

module.exports = { record, list, resultOf };
