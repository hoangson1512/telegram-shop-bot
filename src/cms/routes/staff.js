const staffService = require('../../services/staffService');
const { wrap, requireRole } = require('../middleware');

const MESSAGES = {
    created: 'Đã tạo tài khoản. Gửi tên đăng nhập và mật khẩu cho người đó qua kênh riêng.',
    saved: 'Đã lưu.',
    password: 'Đã đặt lại mật khẩu. Người đó đã bị đăng xuất khỏi mọi nơi.',
};

function render(req, res, status, error, form) {
    res.status(status).render('staff', {
        title: 'Nhân viên',
        staff: staffService.list(),
        error,
        form: form || {},
        flash: MESSAGES[req.query.msg] ? { type: 'ok', text: MESSAGES[req.query.msg] } : null,
    });
}

module.exports = function registerStaff(app) {
    const ownerOnly = requireRole('owner');

    app.get('/staff', ownerOnly, wrap(async (req, res) => render(req, res, 200, null)));

    app.post('/staff', ownerOnly, wrap(async (req, res) => {
        const { username, name, password, role, telegram_id: telegramId } = req.body;
        try {
            staffService.create({ username, name, password, role, telegramId }, req.user);
            res.redirect(302, '/staff?msg=created');
        } catch (err) {
            render(req, res, 400, err.message, { username, name, role, telegram_id: telegramId });
        }
    }));

    const action = (fn, msg) => wrap(async (req, res) => {
        const id = parseInt(req.params.id, 10);
        try {
            if (!staffService.findById(id)) throw new Error('Không tìm thấy tài khoản.');
            fn(id, req);
            res.redirect(302, '/staff?msg=' + msg);
        } catch (err) {
            render(req, res, 400, err.message);
        }
    });

    app.post('/staff/:id/active', ownerOnly, action((id, req) => staffService.setActive(id, req.body.active === '1', req.user), 'saved'));
    app.post('/staff/:id/role', ownerOnly, action((id, req) => staffService.setRole(id, req.body.role, req.user), 'saved'));
    app.post('/staff/:id/password', ownerOnly, action((id, req) => staffService.setPassword(id, req.body.password, req.user), 'password'));
    app.post('/staff/:id', ownerOnly, action((id, req) => staffService.update(id, { name: req.body.name, telegramId: req.body.telegram_id }, req.user), 'saved'));
};
