/**
 * Lợi nhuận = doanh thu − giá vốn hàng bán − chi phí đổi bảo hành (chỉ chủ shop xem).
 *
 * - Giá vốn của đơn: orders.unit_cost (chụp lúc giao). Đơn giao trước khi có tính năng này thì dùng giá vốn
 *   hiện tại của sản phẩm. Sản phẩm chưa nhập giá vốn → đơn đó KHÔNG tính vào lãi, được đếm ở `missingCost`
 *   để nhắc chủ shop (tránh báo lãi ảo bằng cả doanh thu).
 * - Chi phí bảo hành: mỗi tài khoản đổi lấy từ kho tính theo giá vốn lúc đổi (warranty_claims.unit_cost).
 */
const db = require('../database');

const toUtc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

function summary(since, until) {
    const a = toUtc(since), b = toUtc(until);
    const rows = db.prepare(`
        SELECT o.product_id AS id, COALESCE(p.name, 'SP #' || o.product_id) AS name,
          SUM(o.quantity) AS qty, SUM(o.total_price) AS revenue,
          SUM(CASE WHEN COALESCE(o.unit_cost, p.cost_price) IS NULL THEN 0 ELSE o.total_price END) AS revenue_known,
          SUM(COALESCE(o.unit_cost, p.cost_price, 0) * o.quantity) AS cost,
          SUM(CASE WHEN COALESCE(o.unit_cost, p.cost_price) IS NULL THEN 1 ELSE 0 END) AS missing,
          COUNT(*) AS orders
        FROM orders o LEFT JOIN products p ON p.id = o.product_id
        WHERE o.status = 'delivered' AND o.delivered_at >= ? AND o.delivered_at < ?
        GROUP BY o.product_id
    `).all(a, b);
    // Đổi tài khoản: tính theo giá vốn; hoàn tiền vào ví: tính đúng số tiền đã hoàn
    const warrantyCost = db.prepare(`
        SELECT COALESCE(SUM(CASE WHEN c.status = 'refunded' THEN COALESCE(c.refund_amount, 0)
                                 ELSE c.replaced_count * COALESCE(c.unit_cost, p.cost_price, 0) END), 0) AS v
        FROM warranty_claims c LEFT JOIN products p ON p.id = c.product_id
        WHERE c.status IN ('replaced', 'refunded') AND c.resolved_at >= ? AND c.resolved_at < ?
    `).get(a, b).v;

    const products = rows.map((r) => ({
        id: r.id, name: r.name, qty: r.qty, orders: r.orders, revenue: r.revenue, cost: r.cost,
        missing: r.missing, profit: r.revenue_known - r.cost,
    })).sort((x, y) => y.profit - x.profit);
    const sum = (k) => products.reduce((s, p) => s + p[k], 0);
    const revenue = sum('revenue');
    const known = rows.reduce((s, r) => s + r.revenue_known, 0);
    const cost = sum('cost');
    const profit = known - cost - warrantyCost;
    return {
        orders: sum('orders'), revenue, cost, warrantyCost, profit,
        missingCost: sum('missing'),
        margin: known > 0 ? Math.round((profit / known) * 1000) / 10 : null,
        products,
    };
}

const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/**
 * Khoảng thời gian theo lựa chọn trên trang Lợi nhuận. Trả về { since, until, label } hoặc ném lỗi tiếng Việt.
 * period: today | 7d | 30d | 90d | month | custom (from, to dạng YYYY-MM-DD, tính cả ngày `to`).
 */
function range(period = '7d', { from, to } = {}, now = new Date()) {
    const end = new Date(now.getTime() + 1000);
    const back = (n) => { const d = dayStart(now); d.setDate(d.getDate() - (n - 1)); return d; };
    switch (period) {
        case 'today': return { since: dayStart(now), until: end, label: 'Hôm nay' };
        case '30d': return { since: back(30), until: end, label: '30 ngày gần nhất' };
        case '90d': return { since: back(90), until: end, label: '90 ngày gần nhất' };
        case 'month': return { since: new Date(now.getFullYear(), now.getMonth(), 1), until: end, label: 'Tháng này' };
        case 'custom': {
            const parse = (s) => {
                const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
                if (!m) return null;
                const d = new Date(+m[1], +m[2] - 1, +m[3]);
                return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
            };
            const f = parse(from), t = parse(to);
            if (!f || !t) throw new Error('Ngày không hợp lệ. Chọn "Từ ngày" và "Đến ngày".');
            if (f > t) throw new Error('"Từ ngày" phải trước "Đến ngày".');
            const until = new Date(t); until.setDate(until.getDate() + 1);
            return { since: f, until, label: `Từ ${from} đến ${to}` };
        }
        default: return { since: back(7), until: end, label: '7 ngày gần nhất' };
    }
}

/** Lãi 7 / 30 / 90 ngày (thẻ tóm tắt trên trang Lợi nhuận). */
function quick(now = new Date()) {
    return ['7d', '30d', '90d'].map((p) => {
        const r = range(p, {}, now);
        return { period: p, label: r.label, profit: summary(r.since, r.until).profit };
    });
}

module.exports = { summary, range, quick };
