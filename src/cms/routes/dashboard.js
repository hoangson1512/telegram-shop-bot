const stats = require('../../services/statsService');
const { wrap } = require('../middleware');

function formatUptime(sec) {
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return (d ? `${d} ngày ` : '') + (h ? `${h} giờ ` : '') + `${m} phút`;
}

module.exports = function registerDashboard(app) {
    app.get('/', wrap(async (req, res) => {
        const t = stats.today();
        const all = stats.totals();
        const s = stats.botStatus();
        const isOwner = req.user.role === 'owner';
        res.render('dashboard', {
            title: 'Dashboard',
            isOwner,
            today: isOwner ? t : { ...t, revenue: undefined },
            totals: isOwner ? all : { ...all, revenue: undefined },
            status: { ...s, uptimeText: formatUptime(s.uptimeSec) },
        });
    }));
};
