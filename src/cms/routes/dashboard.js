const stats = require('../../services/statsService');
const orderService = require('../../services/orderService');
const { wrap } = require('../middleware');

function formatUptime(sec) {
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return (d ? `${d} ngày ` : '') + (h ? `${h} giờ ` : '') + `${m} phút`;
}

/** Tính tọa độ cột cho biểu đồ SVG (vẽ sẵn từ máy chủ, không cần thư viện/CDN). */
function buildChart(series) {
    const W = 700, H = 200, left = 8, right = 8, top = 10, bottom = 26;
    const max = Math.max(1, ...series.map((d) => d.revenue));
    const slot = (W - left - right) / series.length;
    const barW = Math.max(4, slot * 0.62);
    const every = series.length > 14 ? 5 : series.length > 7 ? 2 : 1;
    const bars = series.map((d, i) => {
        const h = d.revenue > 0 ? Math.max(2, (d.revenue / max) * (H - top - bottom)) : 0;
        return {
            x: +(left + i * slot + (slot - barW) / 2).toFixed(1),
            y: +(H - bottom - h).toFixed(1),
            w: +barW.toFixed(1),
            h: +h.toFixed(1),
            cx: +(left + i * slot + slot / 2).toFixed(1),
            label: d.label,
            showLabel: i % every === 0 || i === series.length - 1,
            revenue: d.revenue,
            orders: d.orders,
        };
    });
    return { W, H, baseY: H - bottom, bars, total: series.reduce((s, d) => s + d.revenue, 0) };
}

module.exports = function registerDashboard(app) {
    app.get('/', wrap(async (req, res) => {
        const t = stats.today();
        const all = stats.totals();
        const s = stats.botStatus();
        const isOwner = req.user.role === 'owner';
        const days = [7, 14, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
        res.render('dashboard', {
            title: 'Dashboard',
            workQueue: orderService.workQueue(isOwner ? null : req.user.id).concat([{
                key:'warranty',label:'Bảo hành chờ xử lý',count:require('../../services/warrantyService').countOpen(),href:'/warranty?status=open',
            }]),
            isOwner,
            today: isOwner ? t : { ...t, revenue: undefined },
            totals: isOwner ? all : { ...all, revenue: undefined },
            status: { ...s, uptimeText: formatUptime(s.uptimeSec) },
            // Chỉ chủ shop: biểu đồ doanh thu, đơn gần đây (có tiền), khách giá trị cao
            days,
            startStats: isOwner ? stats.dailyStarts(days) : null,
            chart: isOwner ? buildChart(stats.dailyRevenue(days)) : null,
            recent: isOwner ? orderService.search({ status: 'all', pageSize: 8 }).rows : [],
            topCustomers: isOwner ? stats.topCustomers(5) : [],
            profitToday: isOwner ? (() => { const p = require('../../services/profitService'); const r = p.range('today'); return p.summary(r.since, r.until); })() : null,
        });
    }));
};
