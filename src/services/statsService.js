/**
 * Số liệu cho Dashboard và tình trạng bot.
 */
const db = require('../database');

const LOW_STOCK = 3;

/** Đầu ngày theo giờ máy (Việt Nam), đổi sang dạng UTC mà SQLite lưu ("YYYY-MM-DD HH:MM:SS"). */
function localDayStartUtc(now = new Date()) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** Hôm nay: số đơn đã giao, doanh thu (chỉ đơn đã giao), số đơn đang chờ, sản phẩm sắp hết. */
function today(now = new Date()) {
    const start = localDayStartUtc(now);
    const sold = db.prepare(`
        SELECT COUNT(*) AS orders, COALESCE(SUM(total_price), 0) AS revenue
        FROM orders WHERE status = 'delivered' AND delivered_at >= ?
    `).get(start);
    const pending = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status = 'pending'").get().c;
    const lowStock = db.prepare(`
        SELECT p.id, p.name,
          (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) AS available
        FROM products p
        WHERE p.is_active = 1 AND COALESCE(p.contact_only, 0) = 0
        GROUP BY p.id
        HAVING available <= ?
        ORDER BY available ASC, p.id
        LIMIT 10
    `).all(LOW_STOCK);
    return { orders: sold.orders, revenue: sold.revenue, pending, lowStock };
}

function botStatus() {
    const email = require('./emailPayment').getHealth();
    const lastBackupDay = (() => {
        try { return require('./backupService').lastBackupDay(); } catch (e) { return null; }
    })();
    const maintenance = require('./settingsService').isMaintenance();
    const pendingOrders = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status = 'pending'").get().c;
    return { uptimeSec: Math.floor(process.uptime()), email, lastBackupDay, pendingOrders, maintenance };
}

/** Tổng từ trước tới nay (như bảng admin trong Telegram). */
function totals() {
    const sold = db.prepare("SELECT COUNT(*) AS c, COALESCE(SUM(total_price), 0) AS revenue FROM orders WHERE status = 'delivered'").get();
    return {
        users: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
        deliveredOrders: sold.c,
        revenue: sold.revenue,
        stockAvailable: db.prepare('SELECT COUNT(*) AS c FROM stock WHERE is_sold = 0').get().c,
    };
}

module.exports = { today, totals, botStatus, localDayStartUtc, LOW_STOCK };
