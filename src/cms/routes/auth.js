/**
 * Đăng nhập / đăng xuất. Trang đăng nhập dùng token chống giả mạo kiểu "double submit" (cookie + ô ẩn).
 */
const crypto = require('crypto');
const auth = require('../auth');
const staffService = require('../../services/staffService');
const audit = require('../../services/auditService');
const { SESSION_COOKIE, LOGIN_CSRF_COOKIE, setCookie, clearCookie, loginLimiter, wrap } = require('../middleware');

const tgLogin = require('../../services/telegramLogin');

// Băm giả để thời gian xử lý giống nhau dù tên đăng nhập có tồn tại hay không
const DUMMY_HASH = auth.hashPassword(crypto.randomBytes(16).toString('hex'));

// Nhớ ID Telegram trên máy này để lần sau chỉ cần bấm "Gửi mã" (ID không phải bí mật)
const TGID_COOKIE = 'cms_tgid';
const TGID_MAX_AGE = 180 * 24 * 3600;

// Chống gửi mã dồn dập từ một máy: tối đa 10 lần / 15 phút
const SEND_WINDOW_MS = 15 * 60 * 1000;
const SEND_MAX = 10;
const sendLog = new Map();
function sendAllowed(ip, now = Date.now()) {
    const list = (sendLog.get(ip) || []).filter((t) => now - t < SEND_WINDOW_MS);
    if (list.length >= SEND_MAX) { sendLog.set(ip, list); return false; }
    list.push(now);
    sendLog.set(ip, list);
    if (sendLog.size > 5000) sendLog.delete(sendLog.keys().next().value);
    return true;
}

function renderLogin(req, res, status, error, { step = 'id', tgId } = {}) {
    let token = req.cookies[LOGIN_CSRF_COOKIE];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
        token = crypto.randomBytes(32).toString('hex');
        setCookie(res, LOGIN_CSRF_COOKIE, token);
    }
    const remembered = tgLogin.parseId(req.cookies[TGID_COOKIE]);
    res.status(status).render('login', {
        error, csrf: token, ownerExists: staffService.ownerExists(),
        step, tgId: tgId || remembered || '',
    });
}

/** Trang đăng nhập dùng token "double submit" (cookie + ô ẩn). */
function loginCsrfOk(req) {
    const cookieToken = req.cookies[LOGIN_CSRF_COOKIE];
    const formToken = req.body && req.body._csrf;
    return !!(cookieToken && formToken && cookieToken.length === formToken.length &&
        crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(formToken)));
}
const csrfFail = (res) => res.status(403).render('error', { title: 'Yêu cầu không hợp lệ', message: 'Hãy tải lại trang đăng nhập rồi thử lại.' });

module.exports = function registerAuthRoutes(app) {
    app.get('/login', (req, res) => {
        if (req.user) return res.redirect(302, '/');
        renderLogin(req, res, 200, null);
    });

    // ── Đăng nhập bằng mã Telegram ──
    app.post('/login/tg/send', wrap(async (req, res) => {
        if (!loginCsrfOk(req)) return csrfFail(res);
        const id = tgLogin.parseId(req.body && req.body.telegram_id);
        if (!id) return renderLogin(req, res, 400, 'ID Telegram là một dãy số (gõ /myid cho bot để xem ID của bạn).');
        if (!sendAllowed(req.ip || 'unknown')) {
            return renderLogin(req, res, 429, 'Bạn đã yêu cầu mã quá nhiều lần. Hãy thử lại sau 15 phút.', { step: 'code', tgId: id });
        }
        await tgLogin.requestCode(req.app.locals.bot, id);
        setCookie(res, TGID_COOKIE, String(id), { maxAge: TGID_MAX_AGE });
        renderLogin(req, res, 200, null, { step: 'code', tgId: id });
    }));

    app.post('/login/tg/verify', wrap(async (req, res) => {
        if (!loginCsrfOk(req)) return csrfFail(res);
        const id = tgLogin.parseId(req.body && req.body.telegram_id);
        const ip = req.ip || 'unknown';
        const key = 'tg:' + (id || '?');
        if (!id) return renderLogin(req, res, 400, 'ID Telegram không hợp lệ.');
        if (loginLimiter.isLocked(ip, key)) {
            return renderLogin(req, res, 429, 'Bạn đã nhập sai quá nhiều lần. Hãy thử lại sau 15 phút.', { step: 'code', tgId: id });
        }
        const staff = tgLogin.verify(id, req.body && req.body.code);
        if (!staff) {
            loginLimiter.fail(ip, key);
            return renderLogin(req, res, 401, 'Mã không đúng hoặc đã hết hạn. Kiểm tra lại tin nhắn của bot, hoặc bấm "Gửi lại mã".', { step: 'code', tgId: id });
        }
        loginLimiter.success(ip, key);
        const { token } = auth.createSession(staff.id);
        setCookie(res, SESSION_COOKIE, token);
        clearCookie(res, LOGIN_CSRF_COOKIE);
        audit.log({ id: staff.id, username: staff.username }, 'dang-nhap', { cach: 'ma-telegram' });
        res.redirect(302, '/');
    }));

    // ── Đăng nhập bằng mật khẩu ──
    app.post('/login', wrap(async (req, res) => {
        if (!loginCsrfOk(req)) return csrfFail(res);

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
