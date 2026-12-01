/**
 * Trang Bảo hành: chủ shop và nhân viên DUYỆT đổi tài khoản mới hoặc TỪ CHỐI kèm lý do.
 */
const warranty = require('../../services/warrantyService');
const { wrap, requireRole } = require('../middleware');

const STATUSES = ['open', 'replaced', 'refunded', 'rejected', 'all'];
const MESSAGES = {
    claimed: { type:'ok', text:'Bạn đã nhận xử lý yêu cầu.' },
    unavailable: { type:'warn', text:'Yêu cầu đã có người phụ trách hoặc đã đóng.' },
    replaced: { type: 'ok', text: 'Đã duyệt đổi và gửi tài khoản mới cho khách.' },
    unsent: { type: 'warn', text: 'Đã đổi nhưng CHƯA gửi được cho khách (khách có thể đã chặn bot). Hãy liên hệ khách.' },
    rejected: { type: 'ok', text: 'Đã từ chối và gửi lý do cho khách.' },
    refunded: { type: 'ok', text: 'Đã hoàn tiền vào ví khách và báo cho khách.' },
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
            isOwner: req.user.role === 'owner',
            flash: MESSAGES[req.query.msg] || (req.query.err ? { type: 'bad', text: String(req.query.err).slice(0, 200) } : null),
            ...extra,
        });
    };

    app.get('/warranty', wrap(async (req, res) => render(req, res)));

    app.post('/warranty/:id/claim', wrap(async (req,res) => {
        const won = warranty.claimOpen(Number(req.params.id),req.user);
        res.redirect('/warranty?msg=' + (won ? 'claimed' : 'unavailable'));
    }));

    app.post('/warranty/:id/replace', wrap(async (req, res) => {
        try {
            const r = await warranty.replace(getBot(req), parseInt(req.params.id, 10), req.body.count, req.user);
            res.redirect(302, '/warranty?msg=' + (r.sent ? 'replaced' : 'unsent'));
        } catch (err) {
            res.redirect(302, '/warranty?err=' + encodeURIComponent(err.message));
        }
    }));

    // Chỉ chủ shop: hoàn tiền vào ví thay vì đổi (vd. hết hàng để đổi)
    app.post('/warranty/:id/refund', requireRole('owner'), wrap(async (req, res) => {
        try {
            await warranty.refund(getBot(req), parseInt(req.params.id, 10), req.body.count, req.user);
            res.redirect(302, '/warranty?msg=refunded');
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
