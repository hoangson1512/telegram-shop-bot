/**
 * Xác thực cho CMS: băm mật khẩu (scrypt), phiên đăng nhập lưu SQLite, token CSRF (HMAC).
 */
const crypto = require('crypto');
const db = require('../database');

const IDLE_MS = 8 * 3600 * 1000; // phiên hết hạn nếu 8 giờ không hoạt động

function hashPassword(plain) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(String(plain), salt, 64);
    return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(plain, stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    try {
        const salt = Buffer.from(parts[1], 'hex');
        const expected = Buffer.from(parts[2], 'hex');
        if (!salt.length || !expected.length) return false;
        const actual = crypto.scryptSync(String(plain), salt, expected.length);
        return crypto.timingSafeEqual(actual, expected);
    } catch (e) {
        return false;
    }
}

/** Như verifyPassword nhưng không chặn tiến trình (bot dùng chung tiến trình với CMS). */
function verifyPasswordAsync(plain, stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return Promise.resolve(false);
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    if (!salt.length || !expected.length) return Promise.resolve(false);
    return new Promise((resolve) => {
        crypto.scrypt(String(plain), salt, expected.length, (err, actual) => {
            resolve(!err && crypto.timingSafeEqual(actual, expected));
        });
    });
}

/** Xóa phiên đã hết hạn (gọi định kỳ). Trả về số phiên đã xóa. */
function pruneSessions(now = Date.now()) {
    return db.prepare('DELETE FROM cms_sessions WHERE last_seen < ?').run(now - IDLE_MS).changes;
}

function createSession(staffId) {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    db.prepare('INSERT INTO cms_sessions (token, staff_id, created_at, last_seen) VALUES (?, ?, ?, ?)')
        .run(token, staffId, now, now);
    return { token, expiresAt: now + IDLE_MS };
}

/** Trả về { staff } nếu phiên còn hiệu lực và nhân viên còn hoạt động; ngược lại null. */
function getSession(token, now = Date.now()) {
    if (!token || typeof token !== 'string') return null;
    const row = db.prepare(`
        SELECT t.token, t.last_seen, s.id, s.username, s.role, s.name, s.telegram_id, s.active
        FROM cms_sessions t JOIN staff s ON s.id = t.staff_id
        WHERE t.token = ?
    `).get(token);
    if (!row) return null;
    if (!row.active || now - row.last_seen > IDLE_MS) {
        db.prepare('DELETE FROM cms_sessions WHERE token = ?').run(token);
        return null;
    }
    db.prepare('UPDATE cms_sessions SET last_seen = ? WHERE token = ?').run(now, token);
    return { staff: { id: row.id, username: row.username, role: row.role, name: row.name, telegram_id: row.telegram_id } };
}

function destroySession(token) {
    if (token) db.prepare('DELETE FROM cms_sessions WHERE token = ?').run(token);
}

// Khóa bí mật cho CSRF: lưu một lần trong database
function secret() {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'cms_secret'").get();
    if (row) return row.value;
    const value = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('cms_secret', ?)").run(value);
    return db.prepare("SELECT value FROM settings WHERE key = 'cms_secret'").get().value;
}

function csrfTokenFor(sessionToken) {
    return crypto.createHmac('sha256', secret()).update('csrf:' + sessionToken).digest('hex');
}

function verifyCsrf(sessionToken, token) {
    if (!sessionToken || typeof token !== 'string' || !token) return false;
    const expected = Buffer.from(csrfTokenFor(sessionToken));
    const given = Buffer.from(token);
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

module.exports = { hashPassword, verifyPassword, verifyPasswordAsync, pruneSessions, createSession, getSession, destroySession, csrfTokenFor, verifyCsrf, IDLE_MS };
