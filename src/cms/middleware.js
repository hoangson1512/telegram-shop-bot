/**
 * Middleware dùng chung cho CMS: tiêu đề bảo mật, cookie, đăng nhập, phân quyền, CSRF, chống dò mật khẩu, bắt lỗi.
 */
const config = require('../config');
const auth = require('./auth');

const SESSION_COOKIE = 'cms_sid';
const LOGIN_CSRF_COOKIE = 'cms_lc';

function securityHeaders(req, res, next) {
    res.setHeader('Content-Security-Policy', [
        "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
        "font-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'",
        "form-action 'self'", "frame-ancestors 'none'",
    ].join('; '));
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (isHttps()) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
}

const isHttps = () => /^https:\/\//i.test(config.CMS.BASE_URL || '');

function parseCookies(req, res, next) {
    req.cookies = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
        const i = part.indexOf('=');
        if (i < 1) continue;
        const k = part.slice(0, i).trim();
        try { req.cookies[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { /* cookie hỏng: bỏ qua */ }
    }
    next();
}

function setCookie(res, name, value, { maxAge } = {}) {
    const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
    if (isHttps()) parts.push('Secure');
    if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
    res.append('Set-Cookie', parts.join('; '));
}

function clearCookie(res, name) {
    setCookie(res, name, '', { maxAge: 0 });
}

/** Đọc phiên từ cookie, gắn req.user và các biến cho giao diện. */
function attachUser(req, res, next) {
    const token = req.cookies[SESSION_COOKIE];
    const session = auth.getSession(token);
    req.sessionToken = session ? token : null;
    req.user = session ? session.staff : null;
    res.locals.user = req.user;
    res.locals.csrf = session ? auth.csrfTokenFor(token) : null;
    res.locals.shopName = config.SHOP_NAME;
    res.locals.theme = req.cookies.cms_theme === 'dark' ? 'dark' : 'light'; // giao diện sáng/tối người dùng chọn
    res.locals.path = req.path;
    res.locals.menu = req.user ? buildMenu(req.user.role) : [];
    res.locals.releaseNotice = req.user?.role === 'owner' ? require('../services/releaseService').status() : null;
    if (req.user) res.setHeader('Cache-Control', 'no-store');
    next();
}

/** Menu trái theo spec 5.1; mục ownerOnly bị ẩn với nhân viên. */
function buildMenu(role) {
    const groups = [
        { title: 'Tổng quan', items: [
            { href: '/', icon: '📊', label: 'Dashboard' },
            { href: '/profit', icon: '📈', label: 'Lợi nhuận', ownerOnly: true },
        ] },
        { title: 'Sản phẩm', items: [
            { href: '/categories', icon: '📁', label: 'Danh mục' },
            { href: '/products', icon: '📦', label: 'Sản phẩm' },
            { href: '/suppliers', icon: '🔗', label: 'Nguồn hàng sỉ', ownerOnly: true },
        ] },
        { title: 'Khách hàng', items: [
            { href: '/customers', icon: '👥', label: 'Người dùng' },
            { href: '/orders', icon: '🧾', label: 'Đơn hàng' },
            { href: '/warranty', icon: '🛠', label: 'Bảo hành' },
            { href: '/transactions', icon: '💳', label: 'Giao dịch ngân hàng', ownerOnly: true },
            { href: '/usdt', icon: '💵', label: 'Ví USDT', ownerOnly: true },
        ] },
        { title: 'Hệ thống', items: [
            { href: '/bot-menu', icon: '🧩', label: 'Menu bot', ownerOnly: true },
            { href: '/bot-test', icon: '🧪', label: 'Kiểm thử bot', ownerOnly: true },
            { href: '/staff', icon: '👔', label: 'Nhân viên', ownerOnly: true },
            { href: '/settings', icon: '⚙️', label: 'Cài đặt', ownerOnly: true },
        ] },
    ];
    return groups
        .map((g) => ({ ...g, items: g.items.filter((it) => role === 'owner' || !it.ownerOnly) }))
        .filter((g) => g.items.length);
}

function requireAuth(req, res, next) {
    if (!req.user) return res.redirect(302, '/login');
    next();
}

function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) return res.redirect(302, '/login');
        if (!roles.includes(req.user.role)) {
            return res.status(403).render('error', { title: 'Không có quyền', message: 'Bạn không có quyền vào trang này.' });
        }
        next();
    };
}

/** CSRF cho mọi yêu cầu ghi khi đã đăng nhập (token trong form `_csrf` hoặc header `x-csrf-token`). */
function csrfProtect(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const token = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
    if (!req.sessionToken || !auth.verifyCsrf(req.sessionToken, token)) {
        return res.status(403).render('error', { title: 'Yêu cầu không hợp lệ', message: 'Phiên làm việc đã hết hoặc yêu cầu không hợp lệ. Hãy tải lại trang rồi thử lại.' });
    }
    next();
}

// ── Chống dò mật khẩu: 5 lần sai / 15 phút theo (IP + tên) → khóa 15 phút; thêm giới hạn rộng theo IP ──
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
const MAX_FAILS_PER_IP = 30;
const MAX_ENTRIES = 10000; // giới hạn bộ nhớ: không để kẻ tấn công làm phình RAM (CMS chạy chung tiến trình với bot)
const attempts = new Map(); // key -> { fails, first, lockedUntil }; thứ tự Map = cũ → mới

const expired = (e, now) => now - e.first > WINDOW_MS && (!e.lockedUntil || now > e.lockedUntil);

/** Chỉ đọc (không tạo mục mới). */
function peek(key, now) {
    const e = attempts.get(key);
    return e && !expired(e, now) ? e : null;
}

/** Lấy hoặc tạo mục và đưa nó về cuối Map (mục đang hoạt động không bị loại khi dọn). */
function touch(key, now) {
    let e = attempts.get(key);
    if (!e || expired(e, now)) e = { fails: 0, first: now, lockedUntil: 0 };
    attempts.delete(key);
    attempts.set(key, e);
    // Vượt giới hạn: bỏ mục cũ nhất (đầu Map). Mục vừa dùng luôn ở cuối nên không bị bỏ.
    while (attempts.size > MAX_ENTRIES) attempts.delete(attempts.keys().next().value);
    return e;
}

const loginLimiter = {
    MAX_ENTRIES,
    keys(ip, username) {
        return [`u:${ip}|${String(username || '').toLowerCase()}`, `ip:${ip}`];
    },
    isLocked(ip, username, now = Date.now()) {
        const [ku, kip] = this.keys(ip, username);
        const u = peek(ku, now), i = peek(kip, now);
        return !!((u && u.lockedUntil && now < u.lockedUntil) || (i && i.lockedUntil && now < i.lockedUntil));
    },
    fail(ip, username, now = Date.now()) {
        const [ku, kip] = this.keys(ip, username);
        const u = touch(ku, now);
        const i = touch(kip, now); // khóa theo IP luôn là mục mới nhất → không bị loại khi dọn
        u.fails++; i.fails++;
        if (u.fails >= MAX_FAILS) u.lockedUntil = now + WINDOW_MS;
        if (i.fails >= MAX_FAILS_PER_IP) i.lockedUntil = now + WINDOW_MS;
    },
    success(ip, username) {
        attempts.delete(this.keys(ip, username)[0]);
    },
    size() {
        return attempts.size;
    },
};

/** Bọc handler async: lỗi → trang lỗi chung, không làm sập bot. */
function wrap(handler) {
    return (req, res, next) => {
        Promise.resolve().then(async () => {
            if (['GET','HEAD'].includes(req.method)) return handler(req,res,next);
            const skipped = Symbol('paused');
            const result = await require('../services/aieraUpdate').gate.run(() => handler(req,res,next), skipped);
            if (result === skipped) return res.status(503).send('Đang chuyển phiên bản Aiera. Vui lòng thử lại sau.');
            return result;
        }).catch(next);
    };
}

module.exports = {
    SESSION_COOKIE, LOGIN_CSRF_COOKIE, securityHeaders, parseCookies, setCookie, clearCookie, attachUser,
    buildMenu, requireAuth, requireRole, csrfProtect, loginLimiter, wrap, isHttps,
};
