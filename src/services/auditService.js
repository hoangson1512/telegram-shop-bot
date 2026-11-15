/**
 * Nhật ký thao tác (ai làm gì, lúc nào). KHÔNG bao giờ ghi mật khẩu hay nội dung kho.
 */
const db = require('../database');

// Khóa có tên như vậy bị loại khỏi nhật ký (so khớp không phân biệt hoa thường)
const SENSITIVE_KEY = /pass|secret|token|data|account|content|noi_?dung/i;

function sanitize(value) {
    if (Array.isArray(value)) return value.map(sanitize);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (!SENSITIVE_KEY.test(k)) out[k] = sanitize(v);
        }
        return out;
    }
    return value;
}

/**
 * @param {{id:number|null, username:string}|null} actor  null = hệ thống
 * @param {string} action
 * @param {string|object} [detail]
 */
function log(actor, action, detail) {
    const who = actor || { id: null, username: 'he-thong' };
    const text = detail === undefined ? null : typeof detail === 'string' ? detail : JSON.stringify(sanitize(detail));
    db.prepare('INSERT INTO audit_log (staff_id, username, action, detail) VALUES (?, ?, ?, ?)')
        .run(who.id ?? null, who.username || 'he-thong', action, text);
}

function recent(limit = 50) {
    return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit);
}

/** Xóa nhật ký cũ hơn `days` ngày. Trả về số dòng đã xóa. */
function prune(days = 180) {
    return db.prepare('DELETE FROM audit_log WHERE at < datetime(\'now\', ?)').run(`-${Math.max(1, Math.floor(days))} days`).changes;
}

module.exports = { log, recent, prune };
