/**
 * Đăng nhập / đăng xuất. Trang đăng nhập dùng token chống giả mạo kiểu "double submit" (cookie + ô ẩn).
 */
const crypto = require('crypto');
const auth = require('../auth');
const staffService = require('../../services/staffService');
const audit = require('../../services/auditService');
const { SESSION_COOKIE, LOGIN_CSRF_COOKIE, setCookie, clearCookie, loginLimiter, wrap } = require('../middleware');

// Băm giả để thời gian xử lý giống nhau dù tên đăng nhập có tồn tại hay không
const DUMMY_HASH = auth.hashPassword(crypto.randomBytes(16).toString('hex'));

function renderLogin(req, res, status, error) {
    let token = req.cookies[LOGIN_CSRF_COOKIE];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
        token = crypto.randomBytes(32).toString('hex');
        setCookie(res, LOGIN_CSRF_COOKIE, token);
    }
    res.status(status).render('login', { error, csrf: token, ownerExists: staffService.ownerExists() });
}

module.exports = function registerAuthRoutes(app) {
    app.get('/login', (req, res) => {
        if (req.user) return res.redirect(302, '/');
        renderLogin(req, res, 200, null);
    });

    app.post('/login', wrap(async (req, res) => {
        const cookieToken = req.cookies[LOGIN_CSRF_COOKIE];
        const formToken = req.body && req.body._csrf;
        if (!cookieToken || !formToken || cookieToken.length !== formToken.length ||
            !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(formToken))) {
            return res.status(403).render('error', { title: 'Yêu cầu không hợp lệ', message: 'Hãy tải lại trang đăng nhập rồi thử lại.' });
        }

        const username = String((req.body && req.body.username) || '').trim().slice(0, 64);
        const password = String((req.body && req.body.password) || '');
        const ip = req.ip || 'unknown';

        if (loginLimiter.isLocked(ip, username)) {
            return renderLogin(req, res, 429, 'Bạn đã thử sai quá nhiều lần. Hãy thử lại sau 15 phút.');
        }

        const staff = staffService.findByUsername(username);
        const ok = (await auth.verifyPasswordAsync(password, staff ? staff.password_hash : DUMMY_HASH)) && staff && staff.active;
        if (!ok) {
            loginLimiter.fail(ip, username);
            // Chỉ ghi tên khi là tài khoản có thật (tránh lưu mật khẩu người dùng gõ nhầm vào ô tên)
            audit.log(null, 'dang-nhap-sai', { username: staff ? staff.username : '(không tồn tại)' });
            return renderLogin(req, res, 401, 'Sai tên đăng nhập hoặc mật khẩu.');
        }

        loginLimiter.success(ip, username);
        const { token } = auth.createSession(staff.id);
        setCookie(res, SESSION_COOKIE, token);
        clearCookie(res, LOGIN_CSRF_COOKIE);
        audit.log({ id: staff.id, username: staff.username }, 'dang-nhap');
        res.redirect(302, '/');
    }));

    // Đăng xuất đi qua csrfProtect (đăng ký sau requireAuth trong server.js)
    return function registerLogout(appAfterAuth) {
        appAfterAuth.post('/logout', (req, res) => {
            auth.destroySession(req.sessionToken);
            clearCookie(res, SESSION_COOKIE);
            if (req.user) audit.log(req.user, 'dang-xuat');
            res.redirect(302, '/login');
        });
    };
};
