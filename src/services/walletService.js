/**
 * Ví khách. Mọi thay đổi số dư đi qua SỔ CÁI (wallet_transactions), mỗi dòng ghi số dư sau giao dịch.
 * - credit/debit chạy trong giao dịch SQLite; debit không bao giờ làm âm ví.
 * - `ref` (mã tham chiếu) là duy nhất: cùng một email/đơn không bao giờ cộng/trừ hai lần.
 */
const { customAlphabet } = require('nanoid');
const db = require('../database');
const audit = require('./auditService');

const genCode = customAlphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 6);
const DEFAULT_MIN_TOPUP = 50000;
const MAX_TOPUP = 50000000;

/** Mức nạp ví tối thiểu (chủ shop đặt trên trang quản lý, mặc định 50.000đ). */
function minTopup() {
    const v = parseInt(require('./settingsService').get('min_topup', String(DEFAULT_MIN_TOPUP)), 10);
    return Number.isSafeInteger(v) && v >= 1000 && v <= MAX_TOPUP ? v : DEFAULT_MIN_TOPUP;
}

const TYPES = {
    topup: 'Nạp tiền',
    purchase: 'Mua hàng',
    overpay: 'Tiền thừa khi mua',
    underpay: 'Chuyển thiếu (giữ trong ví)',
    duplicate: 'Chuyển trùng (giữ trong ví)',
    adjust: 'Điều chỉnh',
    refund: 'Hoàn tiền',
    reclaim: 'Trừ lại tiền chuyển thiếu (đơn đã giao tay)',
};

const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n) + 'đ';

function ensureUser(userId) {
    db.prepare('INSERT OR IGNORE INTO users (telegram_id) VALUES (?)').run(userId);
}

function getBalance(userId) {
    const r = db.prepare('SELECT balance FROM users WHERE telegram_id = ?').get(userId);
    return (r && r.balance) || 0;
}

const refExists = (ref) => !!(ref && db.prepare('SELECT 1 FROM wallet_transactions WHERE ref = ?').get(ref));

function insertRow(userId, amount, type, { ref = null, note = null, actor = null, orderId = null } = {}) {
    db.prepare(`
        INSERT INTO wallet_transactions (user_id, amount, type, ref, balance_after, note, staff_id, order_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, amount, type, ref, getBalance(userId), note, actor && actor.id ? actor.id : null, orderId);
}

/** Cộng ví. Trả về false nếu mã tham chiếu đã dùng (không cộng lần nữa). */
function credit(userId, amount, type, opts = {}) {
    if (!(Number.isSafeInteger(amount) && amount > 0)) throw new Error('Số tiền phải lớn hơn 0.');
    let done = false;
    db.transaction(() => {
        if (refExists(opts.ref)) return;
        ensureUser(userId);
        db.prepare('UPDATE users SET balance = COALESCE(balance, 0) + ? WHERE telegram_id = ?').run(amount, userId);
        insertRow(userId, amount, type, opts);
        done = true;
    })();
    return done;
}

/** Trừ ví. Ném lỗi nếu không đủ số dư hoặc mã tham chiếu đã dùng. */
function debit(userId, amount, type, opts = {}) {
    if (!(Number.isSafeInteger(amount) && amount > 0)) throw new Error('Số tiền phải lớn hơn 0.');
    db.transaction(() => {
        if (refExists(opts.ref)) throw new Error('Giao dịch này đã được trừ trước đó.');
        const changed = db.prepare('UPDATE users SET balance = balance - ? WHERE telegram_id = ? AND COALESCE(balance, 0) >= ?')
            .run(amount, userId, amount).changes;
        if (!changed) throw new Error(`Số dư không đủ (cần ${vnd(amount)}, hiện có ${vnd(getBalance(userId))}).`);
        insertRow(userId, -amount, type, opts);
    })();
}

function history(userId, limit = 20) {
    return db.prepare(`
        SELECT w.*, COALESCE(s.name, s.username) AS staff_name
        FROM wallet_transactions w LEFT JOIN staff s ON s.id = w.staff_id
        WHERE w.user_id = ? ORDER BY w.id DESC LIMIT ?
    `).all(userId, limit);
}

/** Tạo lệnh nạp tiền với mã riêng NAPxxxxxx (dùng làm nội dung chuyển khoản). */
function createTopup(userId, amount) {
    if (!(Number.isSafeInteger(amount) && amount >= minTopup() && amount <= MAX_TOPUP)) {
        throw new Error(`Số tiền nạp từ ${vnd(minTopup())} đến ${vnd(MAX_TOPUP)}.`);
    }
    ensureUser(userId);
    const code = require('../utils/transferCode').newCode(); // TRANOxxxxxx (chung kiểu với mua hàng)
    const id = db.prepare('INSERT INTO topups (user_id, amount_requested, code) VALUES (?, ?, ?)').run(userId, amount, code).lastInsertRowid;
    return { id, code, amount };
}

/** Email báo tiền vào cho một mã nạp: cộng đúng số tiền thực nhận (mỗi email một lần). */
function creditTopup(topup, amount, ref) {
    return db.transaction(() => {
        const credited = credit(topup.user_id, amount, 'topup', { ref, note: topup.code });
        if (credited) {
            db.prepare("UPDATE topups SET status = 'paid', amount_received = amount_received + ?, paid_at = CURRENT_TIMESTAMP WHERE id = ?")
            .run(amount, topup.id);
        }
        return credited;
    })();
}

/**
 * Trả đơn bằng số dư: trừ ví + giao hàng trong CÙNG một giao dịch (hết hàng → hoàn tác, ví không bị trừ),
 * rồi gửi hàng cho khách. Bấm hai lần chỉ trừ một lần.
 */
async function payOrder(bot, orderId, userId) {
    const orderService = require('./orderService');
    const order = orderService.getById(orderId);
    // Lỗi trả về kèm `code` để bot dịch sang ngôn ngữ của khách (i18n: wallet_err_<code>)
    const fail = (code, vars = {}) => ({ ok: false, code, vars, error: require('../i18n').t('vi', 'wallet_err_' + code, vars) });
    if (!order || order.user_id !== userId) return fail('not_found');
    if (!['pending', 'expired'].includes(order.status)) return fail('handled');

    const product = db.prepare('SELECT supplier_id FROM products WHERE id = ?').get(order.product_id);
    if (product && product.supplier_id) return payOrderFromSupplier(bot, order, userId, fail);

    let result;
    try {
        db.transaction(() => {
            debit(userId, order.total_price, 'purchase', { ref: 'order:' + orderId, orderId, note: `Đơn #${orderId}` });
            result = orderService.confirmAndDeliver(orderId);
            if (!result.success) throw new Error(result.error);
        })();
    } catch (err) {
        if (/Không đủ hàng/.test(err.message)) return fail('no_stock');
        if (/đã được xử lý/.test(err.message)) return fail('handled');
        if (/không đủ/.test(err.message)) return fail('insufficient', { need: vnd(order.total_price), have: vnd(getBalance(userId)) });
        return { ok: false, error: err.message };
    }

    const { sendDelivery, alertSendFailure } = require('../handlers/paymentConfirm');
    const sent = await sendDelivery(bot, result.order, result.accounts);
    orderService.markDeliverySent(orderId, sent.ok);
    if (!sent.ok) await alertSendFailure(bot, orderId, sent.error);
    await require('./stockAlert').check(bot, order.product_id);
    await require('./notifyService').notifyTeam(bot,
        `💰 Đơn #${orderId} đã trả bằng SỐ DƯ VÍ (${vnd(order.total_price)}) và giao tự động.`, {});
    return { ok: true };
}

/** Trả bằng số dư cho sản phẩm nguồn sỉ: trừ ví + đánh dấu đã trả (một giao dịch), rồi bot mua bên nguồn. */
async function payOrderFromSupplier(bot, order, userId, fail) {
    const orderId = order.id;
    try {
        db.transaction(() => {
            const changed = db.prepare("UPDATE orders SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('pending', 'expired')")
                .run(orderId).changes;
            if (!changed) throw new Error('Đơn này đã được xử lý.');
            debit(userId, order.total_price, 'purchase', { ref: 'order:' + orderId, orderId, note: `Đơn #${orderId}` });
        })();
    } catch (err) {
        if (/đã được xử lý/.test(err.message)) return fail('handled');
        if (/không đủ/.test(err.message)) return fail('insufficient', { need: vnd(order.total_price), have: vnd(getBalance(userId)) });
        return { ok: false, error: err.message };
    }
    const r = await require('./supplierFulfill').deliver(bot, orderId);
    if (!r.success) {
        const i18n = require('../i18n');
        try { await bot.telegram.sendMessage(userId, i18n.t(i18n.langOf(userId), 'paid_no_stock')); } catch (e) { /* bỏ qua */ }
    }
    return { ok: true };
}

/** Tiền chuyển thiếu của một đơn còn đang giữ trong ví khách (chưa bị trừ lại). */
function heldFor(orderId) {
    return db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS v FROM wallet_transactions
        WHERE order_id = ? AND type IN ('underpay', 'reclaim')
    `).get(orderId).v;
}

/**
 * Đơn được người trong shop GIAO TAY (bấm xác nhận) trong khi tiền chuyển thiếu của đơn đang giữ trong ví:
 * trừ lại khoản đó (khách đã nhận hàng nên khoản thiếu được tính vào đơn). Khách đã tiêu bớt thì trừ phần còn lại
 * và báo chủ shop phần thiếu. Chỉ chạy một lần mỗi đơn.
 */
async function reclaimUnderpay(bot, orderId) {
    const order = db.prepare('SELECT id, user_id FROM orders WHERE id = ?').get(orderId);
    const due = order ? heldFor(orderId) : 0;
    if (!(due > 0) || refExists('reclaim:' + orderId)) return 0;
    const take = Math.min(due, getBalance(order.user_id));
    if (take > 0) {
        debit(order.user_id, take, 'reclaim', { ref: 'reclaim:' + orderId, orderId, note: `Đơn #${orderId} đã được giao` });
    }
    const i18n = require('../i18n');
    if (take > 0 && bot) {
        try {
            await bot.telegram.sendMessage(order.user_id, i18n.t(i18n.langOf(order.user_id), 'reclaimed', {
                id: orderId, amount: vnd(take), bal: vnd(getBalance(order.user_id)),
            }), { parse_mode: 'HTML' });
        } catch (e) { /* khách có thể đã chặn bot */ }
    }
    if (take < due && bot) {
        await require('./notifyService').notifyTeam(bot,
            `⚠️ Đơn #${orderId} được giao tay. Khách đã chuyển thiếu ${vnd(due)} (giữ trong ví) nhưng đã tiêu bớt, ` +
            `chỉ trừ lại được ${vnd(take)}. Còn thiếu ${vnd(due - take)} — hãy liên hệ khách.`, {});
    }
    return take;
}

/** Hủy đơn ĐÃ TRẢ TIỀN (chưa giao được vì hết hàng) và hoàn đủ tiền đơn vào ví khách. Chỉ một lần. */
async function refundOrder(bot, orderId, actor) {
    let order;
    db.transaction(() => {
        order = db.prepare("SELECT * FROM orders WHERE id = ? AND status = 'paid' AND COALESCE(supplier_status, '') NOT IN ('buying','unknown','partial') AND NOT EXISTS (SELECT 1 FROM stock WHERE stock.order_id=orders.id)").get(orderId);
        if (!order) return;
        db.prepare("UPDATE orders SET status = 'refunded' WHERE id = ? AND status = 'paid'").run(orderId);
        credit(order.user_id, order.total_price, 'refund', { ref: 'refund:order:' + orderId, orderId, note: `Hoàn đơn #${orderId}`, actor });
    })();
    if (!order) return { ok: false };
    audit.log(actor, 'hoan-tien-don', { order_id: orderId, so_tien: order.total_price });
    const i18n = require('../i18n');
    try {
        await bot.telegram.sendMessage(order.user_id, i18n.t(i18n.langOf(order.user_id), 'order_refunded', {
            id: orderId, amount: vnd(order.total_price), bal: vnd(getBalance(order.user_id)),
        }), { parse_mode: 'HTML' });
    } catch (e) { /* khách có thể đã chặn bot */ }
    return { ok: true };
}

/** Chủ shop điều chỉnh ví bằng tay (số dương = cộng, âm = trừ). */
function adjust(userId, amount, reason, actor) {
    const note = String(reason || '').trim().slice(0, 200);
    if (!note) throw new Error('Hãy ghi lý do điều chỉnh.');
    if (!Number.isSafeInteger(amount) || amount === 0) throw new Error('Số tiền điều chỉnh phải khác 0.');
    const ref = `adjust:${Date.now()}:${genCode()}`;
    if (amount > 0) credit(userId, amount, 'adjust', { ref, note, actor });
    else debit(userId, -amount, 'adjust', { ref, note, actor });
    audit.log(actor, 'dieu-chinh-vi', { telegram_id: userId, so_tien: amount, ly_do: note });
}

module.exports = {
    TYPES, MAX_TOPUP, DEFAULT_MIN_TOPUP, minTopup, getBalance, credit, debit, history, createTopup, creditTopup, payOrder, adjust, vnd,
    heldFor, reclaimUnderpay, refundOrder,
};
// Giữ tên cũ: wallet.MIN_TOPUP luôn đọc mức đang cài
Object.defineProperty(module.exports, 'MIN_TOPUP', { get: minTopup, enumerable: true });
