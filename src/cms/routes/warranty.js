/**
 * Trang Bảo hành: chủ shop và nhân viên DUYỆT đổi tài khoản mới hoặc TỪ CHỐI kèm lý do.
 */
const warranty = require('../../services/warrantyService');
const { wrap } = require('../middleware');

const STATUSES = ['open', 'replaced', 'rejected', 'all'];
const MESSAGES = {
    replaced: { type: 'ok', text: 'Đã duyệt đổi và gửi tài khoản mới cho khách.' },
    unsent: { type: 'warn', text: 'Đã đổi nhưng CHƯA gửi được cho khách (khách có thể đã chặn bot). Hãy liên hệ khách.' },
    rejected: { type: 'ok', text: 'Đã từ chối và gửi lý do cho khách.' },
};

module.exports = function registerWarranty(app, { bot } = {}) {
    const getBot = (req) => bot || req.app.locals.bot;

    const render = (req, res, status = 200, extra = {}) => {
        const st = STATUSES.includes(req.query.status) ? req.query.status : 'open';
        res.status(status).render('warranty', {
            title: 'Bảo hành',
            ...warranty.list({ status: st, page: req.query.page }),
            status: st,
            reasons: warranty.REASONS,
            flash: MESSAGES[req.query.msg] || (req.query.err ? { type: 'bad', text: String(req.query.err).slice(0, 200) } : null),
            ...extra,
        });
    };

    app.get('/warranty', wrap(async (req, res) => render(req, res)));

    app.post('/warranty/:id/replace', wrap(async (req, res) => {
        try {
            const r = await warranty.replace(getBot(req), parseInt(req.params.id, 10), req.body.count, req.user);
            res.redirect(302, '/warranty?msg=' + (r.sent ? 'replaced' : 'unsent'));
        } catch (err) {
            res.redirect(302, '/warranty?err=' + encodeURIComponent(err.message));
        }
    }));

    app.post('/warranty/:id/reject', wrap(async (req, res) => {
        try {
            await warranty.reject(getBot(req), parseInt(req.params.id, 10), req.body.response, req.user);
            res.redirect(302, '/warranty?msg=rejected');
        } catch (err) {
            render(req, res, 400, { flash: { type: 'bad', text: err.message } });
        }
    }));
};
