/**
 * Mã xác nhận thao tác QUAN TRỌNG trên trang quản lý (đổi ngân hàng / Gmail / ID admin, điều chỉnh ví khách,
 * cộng tiền...): bot gửi mã 6 số về Telegram của chính người đang đăng nhập. Nhập mã thay cho mật khẩu.
 * Mã dùng một lần, hết hạn sau 5 phút, sai 5 lần là hủy, gửi lại cách 60 giây. Chỉ lưu bản băm.
 */
const crypto = require('crypto');
const db = require('../database');
const config = require('../config');

const TTL_MS = 5 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

db.exec(`
  CREATE TABLE IF NOT EXISTS action_codes (
    staff_id INTEGER PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
`);

const hash = (staffId, code) => crypto.createHash('sha256').update(`act:${staffId}:${code}`).digest('hex');

/** ID Telegram nhận mã của tài khoản: ID đã gắn, hoặc (chủ shop chưa gắn) ID admin. */
function telegramFor(staff) {
    if (!staff) return null;
    if (staff.telegram_id) return Number(staff.telegram_id);
    if (staff.role === 'owner' && Number(config.ADMIN_ID) > 0) return Number(config.ADMIN_ID);
    return null;
}

/** Gửi mã. Trả về { ok, reason }: reason = 'no_telegram' | 'wait' | 'send_failed'. */
async function request(bot, staff, now = Date.now()) {
    const tg = telegramFor(staff);
    if (!tg) return { ok: false, reason: 'no_telegram' };
    const row = db.prepare('SELECT created_at FROM action_codes WHERE staff_id = ?').get(staff.id);
    if (row && now - row.created_at < RESEND_MS) return { ok: false, reason: 'wait' };
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    db.prepare(`
        INSERT INTO action_codes (staff_id, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)
        ON CONFLICT(staff_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at
    `).run(staff.id, hash(staff.id, code), now + TTL_MS, now);
    try {
        await bot.telegram.sendMessage(tg,
            `🔐 Mã xác nhận thao tác trên trang quản lý: <code>${code}</code>\n` +
            `Hết hạn sau 5 phút. Không đưa mã này cho ai.\n` +
            `Nếu bạn KHÔNG đang thao tác, hãy vào trang quản lý → Nhân viên để khóa tài khoản lạ.`,
            { parse_mode: 'HTML' });
        return { ok: true };
    } catch (err) {
        return { ok: false, reason: 'send_failed' };
    }
}

/** Kiểm tra mã (dùng một lần). */
function verify(staffId, code, now = Date.now()) {
    const c = String(code || '').trim();
    if (!/^\d{6}$/.test(c)) return false;
    const row = db.prepare('SELECT * FROM action_codes WHERE staff_id = ?').get(staffId);
    if (!row) return false;
    if (now > row.expires_at || row.attempts >= MAX_ATTEMPTS) {
        db.prepare('DELETE FROM action_codes WHERE staff_id = ?').run(staffId);
        return false;
    }
    const given = hash(staffId, c);
    if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash))) {
        db.prepare('UPDATE action_codes SET attempts = attempts + 1 WHERE staff_id = ?').run(staffId);
        return false;
    }
    db.prepare('DELETE FROM action_codes WHERE staff_id = ?').run(staffId);
    return true;
}

module.exports = { request, verify, telegramFor, TTL_MS, RESEND_MS, MAX_ATTEMPTS };
