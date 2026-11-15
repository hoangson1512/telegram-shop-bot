const customerService = require('../../services/customerService');
const audit = require('../../services/auditService');
const { wrap } = require('../middleware');

function renderDetail(req, res, customer, { status = 200, error = null, flash = null, text = '' } = {}) {
    res.status(status).render('customer', {
        title: 'Khách ' + customer.telegram_id,
        customer,
        summary: customerService.summary(customer.telegram_id),
        // Nhân viên chỉ thấy đơn cần xử lý và đơn mình đã xử lý (giống trang Đơn hàng)
        orders: customerService.history(customer.telegram_id).filter((o) => req.user.role === 'owner'
            || ['pending', 'expired', 'paid'].includes(o.status) || o.handled_by === req.user.id),
        isOwner: req.user.role === 'owner',
        error,
        flash,
        text,
    });
}

function load(req, res) {
    const id = Number(req.params.id);
    const customer = Number.isSafeInteger(id) ? customerService.findById(id) : null;
    if (!customer) {
        res.status(404).render('error', { title: 'Không tìm thấy', message: 'Không tìm thấy khách này.' });
        return null;
    }
    return customer;
}

module.exports = function registerCustomers(app, { bot } = {}) {
    app.get('/customers', wrap(async (req, res) => {
        const result = customerService.list({ q: req.query.q, page: req.query.page });
        res.render('customers', { title: 'Người dùng', ...result, q: req.query.q || '', isOwner: req.user.role === 'owner' });
    }));

    app.get('/customers/:id', wrap(async (req, res) => {
        const customer = load(req, res);
        if (!customer) return;
        renderDetail(req, res, customer, { flash: req.query.sent ? { type: 'ok', text: 'Đã gửi tin cho khách.' } : null });
    }));

    // Nhắn riêng cho một khách qua bot (chữ thường, không HTML)
    app.post('/customers/:id/message', wrap(async (req, res) => {
        const customer = load(req, res);
        if (!customer) return;
        const text = String(req.body.text || '').trim();
        if (!text || text.length > 4000) {
            return renderDetail(req, res, customer, { status: 400, error: 'Tin nhắn không được để trống và tối đa 4.000 ký tự.', text });
        }
        const telegram = (bot || req.app.locals.bot).telegram;
        try {
            await telegram.sendMessage(customer.telegram_id, text);
        } catch (err) {
            const code = err.code || (err.response && err.response.error_code);
            const reason = code === 403
                ? 'Khách đã chặn bot hoặc chưa từng nhắn bot, nên không gửi được.'
                : 'Không gửi được: ' + (err.description || err.message);
            return renderDetail(req, res, customer, { status: 400, error: reason, text });
        }
        audit.log(req.user, 'nhan-tin-khach', { telegram_id: customer.telegram_id, length: text.length });
        res.redirect(302, `/customers/${customer.telegram_id}?sent=1`);
    }));
};
