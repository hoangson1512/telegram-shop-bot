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
        WHERE p.is_active = 1 AND COALESCE(p.contact_only, 0) = 0 AND p.supplier_id IS NULL
        GROUP BY p.id
        HAVING available <= ?
        ORDER BY available ASC, p.id
        LIMIT 10
    `).all(require('./stockAlert').threshold()); // cùng ngưỡng với cảnh báo Telegram (sửa trong Cài đặt)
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

/** Doanh thu theo từng ngày (giờ máy) trong `days` ngày gần nhất, chỉ đơn đã giao. Cũ → mới. */
function dailyRevenue(days = 7, now = new Date()) {
    const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (n - 1));
    const keyOf = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const pad = (x) => String(x).padStart(2, '0');
    const buckets = [];
    const index = new Map();
    for (let i = 0; i < n; i++) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        index.set(keyOf(d), buckets.length);
        buckets.push({ label: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`, revenue: 0, orders: 0 });
    }
    const rows = db.prepare("SELECT total_price, delivered_at FROM orders WHERE status = 'delivered' AND delivered_at >= ?")
        .all(start.toISOString().slice(0, 19).replace('T', ' '));
    for (const r of rows) {
        const i = index.get(keyOf(new Date(String(r.delivered_at).replace(' ', 'T') + 'Z')));
        if (i !== undefined) { buckets[i].revenue += r.total_price; buckets[i].orders++; }
    }
    return buckets;
}

/** Khách chi nhiều nhất (đơn đã giao). */
function topCustomers(limit = 5) {
    return db.prepare(`
        SELECT u.telegram_id, u.full_name, u.username, SUM(o.total_price) AS spent, COUNT(o.id) AS orders
        FROM orders o JOIN users u ON u.telegram_id = o.user_id
        WHERE o.status = 'delivered'
        GROUP BY o.user_id ORDER BY spent DESC LIMIT ?
    `).all(limit);
}

module.exports = { today, totals, dailyRevenue, topCustomers, botStatus, localDayStartUtc, LOW_STOCK };
