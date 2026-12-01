/**
 * Khách hàng cho CMS: một dòng mỗi khách (mua lại không tạo dòng mới), kèm "đã mua gì".
 */
const db = require('../database');
const orders = require('./orderService');

function buildWhere(q) {
    const s = String(q || '').trim().replace(/^@/, '');
    if (!s) return { sql: '', params: [] };
    const like = '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    return {
        sql: "WHERE (CAST(u.telegram_id AS TEXT) = ? OR u.full_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')",
        params: [s, like, like],
    };
}

/** Chuỗi "Tên ×N, ..." cho từng khách (chỉ đơn đã giao, nhiều nhất đứng trước). */
function purchasedMap(ids) {
    const map = new Map(ids.map((id) => [id, []]));
    if (!ids.length) return map;
    const rows = db.prepare(`
        SELECT o.user_id, COALESCE(p.name, 'SP #' || o.product_id) AS name, SUM(o.quantity) AS qty
        FROM orders o LEFT JOIN products p ON p.id = o.product_id
        WHERE o.status = 'delivered' AND o.user_id IN (${ids.map(() => '?').join(',')})
        GROUP BY o.user_id, o.product_id
        ORDER BY qty DESC, name
    `).all(...ids);
    for (const r of rows) map.get(r.user_id).push(`${r.name} ×${r.qty}`);
    return map;
}

function list({ q = '', page = 1, pageSize = 25 } = {}) {
    const where = buildWhere(q);
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 200);
    const pg = Math.max(parseInt(page, 10) || 1, 1);
    const total = db.prepare(`SELECT COUNT(*) AS c FROM users u ${where.sql}`).get(...where.params).c;
    const rows = db.prepare(`
        SELECT u.telegram_id, u.full_name, u.username, u.created_at, COALESCE(u.balance, 0) AS balance,
          COUNT(o.id) AS orders, COALESCE(SUM(o.total_price), 0) AS total_spent,
          MIN(o.delivered_at) AS first_order_at, MAX(o.delivered_at) AS last_order_at
        FROM users u
        LEFT JOIN orders o ON o.user_id = u.telegram_id AND o.status = 'delivered'
        ${where.sql}
        GROUP BY u.telegram_id
        ORDER BY (MAX(o.delivered_at) IS NULL), MAX(o.delivered_at) DESC, u.created_at DESC
        LIMIT ? OFFSET ?
    `).all(...where.params, size, (pg - 1) * size);
    const purchased = purchasedMap(rows.map((r) => r.telegram_id));
    for (const r of rows) r.purchased = purchased.get(r.telegram_id).join(', ');
    return { rows, total, page: pg, pageSize: size };
}

function findById(telegramId) {
    return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
}

/** Mọi đơn của khách (mọi trạng thái), mới nhất trước. */
function history(telegramId, limit = 200) {
    return db.prepare(`
        SELECT o.*, COALESCE(p.name, 'SP #' || o.product_id) AS product_name
        FROM orders o LEFT JOIN products p ON p.id = o.product_id
        WHERE o.user_id = ? AND ${orders.visibleHistorySql} ORDER BY o.id DESC LIMIT ?
    `).all(telegramId, orders.historyWindow(), limit);
}

/** Tổng hợp của MỘT khách, tra đúng theo ID (không tìm kiếm tự do để khỏi lẫn khách khác). */
function summary(telegramId) {
    const row = db.prepare(`
        SELECT u.telegram_id, u.full_name, u.username, u.created_at, COALESCE(u.balance, 0) AS balance,
          COUNT(o.id) AS orders, COALESCE(SUM(o.total_price), 0) AS total_spent,
          MIN(o.delivered_at) AS first_order_at, MAX(o.delivered_at) AS last_order_at
        FROM users u
        LEFT JOIN orders o ON o.user_id = u.telegram_id AND o.status = 'delivered'
        WHERE u.telegram_id = ?
        GROUP BY u.telegram_id
    `).get(Number(telegramId));
    if (!row) return null;
    row.purchased = purchasedMap([row.telegram_id]).get(row.telegram_id).join(', ');
    return row;
}

module.exports = { list, findById, history, summary };
