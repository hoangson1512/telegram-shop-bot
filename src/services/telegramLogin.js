/**
 * Đăng nhập trang quản lý bằng MÃ 6 SỐ gửi qua Telegram — không cần nhớ mật khẩu.
 *
 * - Ai nhận được mã: tài khoản trong shop (chủ shop / nhân viên) đang hoạt động có ID Telegram trùng,
 *   và ID admin trong cấu hình. Lần đầu ID admin đăng nhập mà chưa có tài khoản → tự tạo tài khoản CHỦ SHOP
 *   (tên đăng nhập = ID admin). Nếu đã có tài khoản chủ shop tên đăng nhập = ID admin thì dùng lại tài khoản đó.
 * - Mã: 6 số, hết hạn sau 5 phút, sai 5 lần là hủy, chỉ lưu bản băm. Gửi lại tối thiểu cách 60 giây.
 * - ID không có quyền: trả lời y hệt nhưng không gửi gì (không lộ ID nào có quyền).
 */
const crypto = require('crypto');
const db = require('../database');
const config = require('../config');
const audit = require('./auditService');

const TTL_MS = 5 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const ID_RE = /^[1-9]\d{0,14}$/;

db.exec(`
  CREATE TABLE IF NOT EXISTS login_codes (
    telegram_id INTEGER PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
`);

const hash = (id, code) => crypto.createHash('sha256').update(`${id}:${code}`).digest('hex');
const isAdmin = (id) => Number(config.ADMIN_ID) > 0 && Number(id) === Number(config.ADMIN_ID);

/** Chuẩn hóa ID Telegram người dùng gõ. Trả về số hoặc null. */
function parseId(raw) {
    const s = String(raw || '').trim();
    return ID_RE.test(s) ? Number(s) : null;
}

/**
 * Tài khoản đăng nhập ứng với ID Telegram (null nếu không có quyền).
 * create=true (chỉ sau khi đã nhập đúng mã): ID admin chưa có tài khoản thì tạo chủ shop.
 */
function accountFor(id, { create = false } = {}) {
    const linked = db.prepare('SELECT * FROM staff WHERE telegram_id = ? ORDER BY id LIMIT 1').get(id);
    if (linked) return linked.active ? linked : null; // tài khoản bị khóa: không cho đăng nhập, không tạo mới
    if (!isAdmin(id)) return null;

    const byName = db.prepare('SELECT * FROM staff WHERE username = ?').get(String(id));
    if (byName) {
        if (byName.role !== 'owner' || !byName.active) return null;
        if (create) db.prepare('UPDATE staff SET telegram_id = ? WHERE id = ?').run(id, byName.id);
        return { ...byName, telegram_id: id };
    }
    if (!create) return { pending: true };
    const staffService = require('./staffService');
    const created = staffService.create({
        username: String(id),
        password: crypto.randomBytes(24).toString('hex'), // không dùng: đăng nhập bằng mã Telegram, đặt mật khẩu sau nếu muốn
        role: 'owner',
        name: 'Chủ shop',
        telegramId: String(id),
    });
    audit.log({ id: created.id, username: created.username }, 'tao-chu-shop-qua-telegram', { telegram_id: id });
    return db.prepare('SELECT * FROM staff WHERE id = ?').get(created.id);
}

/** Gửi mã nếu ID có quyền. Luôn trả về như nhau để không lộ ID nào có quyền. */
async function requestCode(bot, id, now = Date.now()) {
    const row = db.prepare('SELECT created_at FROM login_codes WHERE telegram_id = ?').get(id);
    if (row && now - row.created_at < RESEND_MS) return; // vừa gửi: chờ chút rồi gửi lại
    if (!accountFor(id)) return;

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    db.prepare(`
        INSERT INTO login_codes (telegram_id, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)
        ON CONFLICT(telegram_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at
    `).run(id, hash(id, code), now + TTL_MS, now);
    try {
        await bot.telegram.sendMessage(id,
            `🔐 Mã đăng nhập trang quản lý: <code>${code}</code>\n` +
            `Mã hết hạn sau 5 phút. Không đưa mã này cho bất kỳ ai.\n` +
            `Nếu bạn không đăng nhập, hãy bỏ qua tin này.`,
            { parse_mode: 'HTML' });
    } catch (err) {
        console.error('Không gửi được mã đăng nhập qua Telegram:', err.message);
    }
}

/** Kiểm tra mã. Đúng → trả về tài khoản (tạo chủ shop lần đầu nếu là ID admin); sai/hết hạn → null. */
function verify(id, code, now = Date.now()) {
    const row = db.prepare('SELECT * FROM login_codes WHERE telegram_id = ?').get(id);
    if (!row) return null;
    if (now > row.expires_at || row.attempts >= MAX_ATTEMPTS) {
        db.prepare('DELETE FROM login_codes WHERE telegram_id = ?').run(id);
        return null;
    }
    const given = hash(id, String(code || '').trim());
    const ok = given.length === row.code_hash.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash));
    if (!ok) {
        db.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE telegram_id = ?').run(id);
        return null;
    }
    db.prepare('DELETE FROM login_codes WHERE telegram_id = ?').run(id);
    const account = accountFor(id, { create: true });
    return account && !account.pending ? account : null;
}

module.exports = { parseId, accountFor, requestCode, verify, TTL_MS, RESEND_MS, MAX_ATTEMPTS };
