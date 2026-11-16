/**
 * Trang Lợi nhuận (chỉ chủ shop): doanh thu, giá vốn, chi phí bảo hành, lãi theo kỳ và theo sản phẩm.
 */
const profit = require('../../services/profitService');
const { wrap, requireRole } = require('../middleware');

const PERIODS = [
    ['today', 'Hôm nay'], ['7d', '7 ngày'], ['30d', '30 ngày'], ['month', 'Tháng này'], ['custom', 'Tùy chọn'],
];

module.exports = function registerProfit(app) {
    app.get('/profit', requireRole('owner'), wrap(async (req, res) => {
        const period = PERIODS.some(([k]) => k === req.query.period) ? req.query.period : '7d';
        const from = String(req.query.from || ''), to = String(req.query.to || '');
        let r, error = null, status = 200;
        try {
            r = profit.range(period, { from, to });
        } catch (err) {
            error = err.message;
            status = 400;
            r = profit.range('7d');
        }
        res.status(status).render('profit', {
            title: 'Lợi nhuận',
            periods: PERIODS, period, from, to, error,
            label: r.label,
            s: profit.summary(r.since, r.until),
            quick: profit.quick(),
        });
    }));
};
