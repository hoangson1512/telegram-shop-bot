/**
 * Xác nhận lại danh tính cho thao tác quan trọng: nhập MÃ TELEGRAM (bấm "Gửi mã") hoặc MẬT KHẨU đăng nhập.
 * Dùng chung ô `password` trong form. Sai nhiều lần thì tạm khóa (bộ chống dò dùng chung với đăng nhập).
 */
const auth = require('./auth');
const staffService = require('../services/staffService');
const actionCode = require('../services/actionCode');
const { loginLimiter } = require('./middleware');

const WRONG = 'Mã xác nhận hoặc mật khẩu không đúng. Bấm "📱 Gửi mã qua Telegram" rồi nhập mã 6 số bot vừa gửi.';

async function confirmIdentity(req) {
    const key = 'xac-nhan:' + req.user.username;
    if (loginLimiter.isLocked(req.ip, key)) return false;
    const input = String((req.body && req.body.password) || '');
    let ok = /^\d{6}$/.test(input.trim()) && actionCode.verify(req.user.id, input);
    if (!ok) {
        const me = staffService.findByUsername(req.user.username);
        ok = !!me && (await auth.verifyPasswordAsync(input, me.password_hash));
    }
    if (!ok) loginLimiter.fail(req.ip, key);
    return ok;
}

const REASONS = {
    no_telegram: 'Tài khoản của bạn chưa gắn ID Telegram nên không nhận được mã. Chủ shop gắn ID ở mục Nhân viên, hoặc nhập mật khẩu.',
    wait: 'Mã vừa được gửi, hãy kiểm tra Telegram (đợi 1 phút mới gửi lại được).',
    send_failed: 'Không gửi được mã qua Telegram (bot đang tắt hoặc bạn chưa nhắn /start cho bot). Hãy thử lại hoặc nhập mật khẩu.',
};

/** POST /confirm-code: gửi mã cho người đang đăng nhập. Trả JSON (nút bấm) hoặc 204 (không có JavaScript). */
function registerConfirmCode(app, { bot } = {}) {
    app.post('/confirm-code', async (req, res, next) => {
        try {
            const staff = staffService.findById(req.user.id);
            const r = await actionCode.request(bot || req.app.locals.bot, staff);
            const message = r.ok ? '✅ Đã gửi mã 6 số qua Telegram. Nhập mã vào ô xác nhận.' : REASONS[r.reason] || 'Không gửi được mã.';
            if (String(req.headers.accept || '').includes('application/json')) return res.json({ ok: r.ok, message });
            res.status(204).end();
        } catch (err) {
            next(err);
        }
    });
}

module.exports = { confirmIdentity, registerConfirmCode, WRONG };
