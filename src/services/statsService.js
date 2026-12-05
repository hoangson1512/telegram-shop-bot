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

/** Chỉ ghi Start trong chat riêng; khóa tin nhắn chống Telegram gửi lại cùng update. */
function recordStart(ctx) {
    const m = ctx.message;
    if (ctx.chat?.type !== 'private' || !ctx.from || ctx.from.is_bot ||
        !/^\/start(?:@\w+)?(?:\s|$)/i.test(m?.text || '') ||
        !Number.isSafeInteger(m.message_id) || !Number.isSafeInteger(m.date)) return false;
    return db.transaction(() => {
        if (db.prepare('SELECT 1 FROM bot_start_events WHERE chat_id=? AND message_id=?').get(ctx.chat.id, m.message_id)) return false;
        const users = require('./userService');
        users.findOrCreate(ctx.from);
        db.prepare('INSERT INTO bot_start_events(chat_id,message_id,user_id,occurred_at) VALUES(?,?,?,?)')
            .run(ctx.chat.id, m.message_id, ctx.from.id, m.date * 1000);
        return true;
    })();
}

function startMiddleware() {
    return (ctx, next) => {
        try { recordStart(ctx); } catch (error) { console.error('Chưa ghi được thống kê Start.'); }
        return next();
    };
}

/** Ngày Việt Nam cố định UTC+7, độc lập múi giờ của VPS. */
function startSummary(since, until) {
    const events = db.prepare(`SELECT COUNT(*) starts, COUNT(DISTINCT user_id) uniqueUsers
        FROM bot_start_events WHERE occurred_at >= ? AND occurred_at < ?`).get(since.getTime(), until.getTime());
    const stamp = d => d.toISOString().slice(0,19).replace('T',' ');
    const newUsers = db.prepare('SELECT COUNT(*) total FROM users WHERE created_at >= ? AND created_at < ?')
        .get(stamp(since), stamp(until)).total;
    return {...events, newUsers};
}

function dailyStarts(days = 7, now = new Date()) {
    const n = [7, 14, 30].includes(Number(days)) ? Number(days) : 7;
    const dayMs = 86400000, offset = 7 * 3600000;
    const endDay = Math.floor((now.getTime() + offset) / dayMs) * dayMs - offset;
    const since = endDay - (n - 1) * dayMs;
    const rows = db.prepare(`SELECT date(occurred_at / 1000, 'unixepoch', '+7 hours') day,
        COUNT(*) starts, COUNT(DISTINCT user_id) uniqueUsers
        FROM bot_start_events WHERE occurred_at >= ? AND occurred_at < ? GROUP BY day`).all(since, endDay + dayMs);
    const byDay = new Map(rows.map(r => [r.day, r]));
    const stamp = ms => new Date(ms).toISOString().slice(0,19).replace('T',' ');
    const newUsers = new Map(db.prepare(`SELECT date(created_at, '+7 hours') day, COUNT(*) total
        FROM users WHERE created_at >= ? AND created_at < ? GROUP BY day`)
        .all(stamp(since), stamp(endDay + dayMs)).map(r => [r.day, r.total]));
    return Array.from({length:n}, (_, i) => {
        const day = new Date(since + i * dayMs + offset).toISOString().slice(0,10);
        return {...(byDay.get(day) || {day, starts:0, uniqueUsers:0}), newUsers:newUsers.get(day) || 0};
    }).reverse();
}

module.exports = { today, totals, dailyRevenue, topCustomers, botStatus, localDayStartUtc, LOW_STOCK, recordStart, startMiddleware, dailyStarts, startSummary };
