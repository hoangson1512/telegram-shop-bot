const customerService = require('../../services/customerService');
const audit = require('../../services/auditService');
const wallet = require('../../services/walletService');
const staffService = require('../../services/staffService');
const config = require('../../config');
const auth = require('../auth');
const { wrap, requireRole, loginLimiter } = require('../middleware');

function renderDetail(req, res, customer, { status = 200, error = null, flash = null, text = '', walletForm = {} } = {}) {
    res.status(status).render('customer', {
        title: 'Khách ' + customer.telegram_id,
        customer,
        balance: wallet.getBalance(customer.telegram_id),
        walletHistory: wallet.history(customer.telegram_id, 30),
        walletTypes: wallet.TYPES,
        walletForm,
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
        const flash = req.query.sent ? { type: 'ok', text: 'Đã gửi tin cho khách.' }
            : req.query.wallet ? { type: 'ok', text: 'Đã điều chỉnh ví và báo cho khách.' } : null;
        renderDetail(req, res, customer, { flash });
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

    // Chủ shop điều chỉnh ví khách (cộng/trừ tay): phải ghi lý do + nhập lại mật khẩu; báo khách và chủ shop
    app.post('/customers/:id/wallet', requireRole('owner'), wrap(async (req, res) => {
        const customer = load(req, res);
        if (!customer) return;
        const walletForm = { amount: String(req.body.amount || ''), reason: String(req.body.reason || '') };
        const fail = (msg) => renderDetail(req, res, customer, { status: 400, error: msg, walletForm });

        const key = 'xac-nhan:' + req.user.username;
        const me = staffService.findByUsername(req.user.username);
        const passOk = !loginLimiter.isLocked(req.ip, key) && !!me
            && (await auth.verifyPasswordAsync(String(req.body.password || ''), me.password_hash));
        if (!passOk) {
            loginLimiter.fail(req.ip, key);
            return fail('Mật khẩu không đúng. Nhập mật khẩu đăng nhập trang quản lý của bạn để xác nhận.');
        }
        const raw = walletForm.amount.replace(/[.,\s]/g, '');
        if (!/^[+-]?\d{1,10}$/.test(raw) || Number(raw) === 0) return fail('Số tiền không hợp lệ. Ví dụ: 50000 để cộng, -50000 để trừ.');
        const amount = Number(raw);
        try {
            wallet.adjust(customer.telegram_id, amount, walletForm.reason, req.user);
        } catch (err) {
            return fail(err.message);
        }

        const telegram = (bot || req.app.locals.bot).telegram;
        const bal = wallet.getBalance(customer.telegram_id);
        const sign = amount > 0 ? '+' : '-';
        const reason = walletForm.reason.trim().slice(0, 200);
        try {
            const i18n = require('../../i18n');
            await telegram.sendMessage(customer.telegram_id, i18n.t(i18n.langOf(customer.telegram_id),
                amount > 0 ? 'wallet_adjust_plus' : 'wallet_adjust_minus',
                { amount: wallet.vnd(Math.abs(amount)), reason, bal: wallet.vnd(bal) }));
        } catch (e) { /* khách có thể đã chặn bot */ }
        const owners = staffService.list().filter((s) => s.role === 'owner' && s.active && s.telegram_id).map((s) => Number(s.telegram_id));
        const ids = [...new Set([Number(config.ADMIN_ID), ...owners])].filter((id) => Number.isSafeInteger(id) && id > 0);
        for (const id of ids) {
            try {
                await telegram.sendMessage(id,
                    `⚠️ Điều chỉnh ví khách ${customer.telegram_id}: ${sign}${wallet.vnd(Math.abs(amount))}\n` +
                    `Lý do: ${reason}\nNgười làm: ${req.user.username} · ${new Date().toLocaleString('vi-VN')}\n` +
                    `Số dư mới: ${wallet.vnd(bal)}`);
            } catch (e) { /* có thể chặn bot */ }
        }
        res.redirect(302, `/customers/${customer.telegram_id}?wallet=1`);
    }));
};
