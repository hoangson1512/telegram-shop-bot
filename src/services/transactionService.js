/**
 * Giao dịch tiền vào (từ email ngân hàng) để chủ shop đối soát trên CMS.
 */
const db = require('../database');

// Ghi chú nội dung chuyển khoản + đã cộng vào ví khách nào (xử lý tay khoản không mã)
try { db.exec('ALTER TABLE payment_transactions ADD COLUMN note TEXT'); } catch (e) { /* đã có */ }
try { db.exec('ALTER TABLE payment_transactions ADD COLUMN credited_user INTEGER'); } catch (e) { /* đã có */ }
try { db.exec('ALTER TABLE payment_transactions ADD COLUMN resolved_at DATETIME'); } catch (e) { /* đã có */ }
try { db.exec('ALTER TABLE payment_transactions ADD COLUMN resolved_by INTEGER'); } catch (e) { /* đã có */ }

/** Khoản tiền vào chưa khớp đơn mà chủ shop có thể cộng tay vào ví khách. */
const CREDITABLE = ['no_code_money', 'not_found', 'usdt_unmatched'];

function record({ messageId, code, amount, result, orderId = null, note = null }) {
    db.prepare(`
        INSERT OR IGNORE INTO payment_transactions (message_id, code, amount, result, order_id, note)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(String(messageId), code || null, Number.isFinite(amount) ? amount : null, result, orderId, note);
}

/**
 * Chủ shop cộng một khoản tiền vào không khớp đơn (khách quên/ghi sai nội dung) vào ví khách.
 * Mỗi khoản chỉ cộng một lần. Ném lỗi tiếng Việt nếu không hợp lệ.
 */
function creditToWallet(id, rawUserId, actor) {
    const wallet = require('./walletService');
    const t = db.prepare('SELECT * FROM payment_transactions WHERE id = ?').get(id);
    if (!t) throw new Error('Không tìm thấy giao dịch.');
    if (!CREDITABLE.includes(t.result) || !(t.amount > 0)) throw new Error('Giao dịch này không cộng vào ví được.');
    if (t.credited_user) throw new Error('Khoản này đã được cộng vào ví trước đó.');
    const userId = /^\d{1,15}$/.test(String(rawUserId || '').trim()) ? Number(String(rawUserId).trim()) : null;
    if (!userId || !db.prepare('SELECT 1 FROM users WHERE telegram_id = ?').get(userId)) {
        throw new Error('Không tìm thấy khách có ID này (khách phải từng nhắn bot).');
    }
    db.transaction(() => {
        const ok = wallet.credit(userId, t.amount, 'topup', { ref: 'txn:' + t.id, note: `Chuyển khoản không khớp đơn (giao dịch #${t.id})`, actor });
        if (!ok) throw new Error('Khoản này đã được cộng vào ví trước đó.');
        db.prepare('UPDATE payment_transactions SET credited_user = ?, resolved_at = CURRENT_TIMESTAMP, resolved_by = ? WHERE id = ?')
            .run(userId, actor && actor.id ? actor.id : null, t.id);
    })();
    require('./auditService').log(actor, 'cong-vi-giao-dich', { giao_dich: t.id, telegram_id: userId, so_tien: t.amount });
    return { userId, amount: t.amount };
}

function list({ page = 1, pageSize = 25 } = {}) {
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 200);
    const pg = Math.max(parseInt(page, 10) || 1, 1);
    // Trang Giao dịch chỉ là tiền vào NGÂN HÀNG; USDT xem riêng ở trang "Ví USDT"
    const total = db.prepare("SELECT COUNT(*) AS c FROM payment_transactions WHERE COALESCE(code, '') <> 'USDT'").get().c;
    const rows = db.prepare(`
        SELECT t.*, o.user_id, o.total_price
        FROM payment_transactions t LEFT JOIN orders o ON o.id = t.order_id
        WHERE COALESCE(t.code, '') <> 'USDT'
        ORDER BY t.id DESC LIMIT ? OFFSET ?
    `).all(size, (pg - 1) * size);
    return { rows, total, page: pg, pageSize: size };
}

const RESULTS = {
    no_code_money: { text: 'Tiền vào không có mã', chip: 'chip-warn' },
    usdt_unmatched: { text: 'USDT vào không khớp đơn', chip: 'chip-warn' },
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

module.exports = { record, list, resultOf, creditToWallet, CREDITABLE };
