/**
 * Mã nội dung chuyển khoản: TRANO + 6 ký tự (vd TRANO7K2QXM) — dùng CHUNG cho mua hàng và nạp ví,
 * để nội dung chuyển khoản trông bình thường (không có chữ "NAP"/"PAY" dễ bị ngân hàng coi là giao dịch đáng ngờ).
 * Bot phân biệt mua hàng / nạp ví bằng cách tra mã trong database (mỗi mã chỉ thuộc 1 đơn hoặc 1 lệnh nạp).
 * Mã kiểu cũ (PAYxxxxxx = đơn, NAPxxxxxx = nạp) vẫn được nhận cho các đơn tạo trước khi đổi.
 */
const { customAlphabet } = require('nanoid');

const PREFIX = 'TRANO';
// Bỏ chữ dễ nhầm (O/0, I/1) để khách gõ tay ít sai
const gen = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6);

// Ngân hàng có thể chèn 1 dấu cách / gạch / chấm / gạch dưới sau tiền tố ("TRANO ABC123", "TRANO-ABC123")
const CODE_REGEX = /\b(TRANO|PAY|NAP)[\s._-]?([A-Z0-9]{6})\b/;

/** Mã mới, không trùng với đơn hay lệnh nạp nào. */
function newCode() {
    const db = require('../database');
    for (let i = 0; i < 20; i++) {
        const code = PREFIX + gen();
        const used = db.prepare('SELECT 1 FROM orders WHERE payment_code = ? UNION ALL SELECT 1 FROM topups WHERE code = ? LIMIT 1').get(code, code);
        if (!used) return code;
    }
    throw new Error('Không tạo được mã chuyển khoản, hãy thử lại.');
}

/** Tìm mã trong nội dung email/chuyển khoản. */
function extract(text) {
    const m = String(text || '').toUpperCase().match(CODE_REGEX);
    return m ? m[1] + m[2] : null;
}

/** Mã này là lệnh NẠP VÍ? (NAP… kiểu cũ, hoặc TRANO… có trong bảng lệnh nạp) */
function isTopup(code) {
    if (!code) return false;
    if (code.startsWith('NAP')) return true;
    if (!code.startsWith(PREFIX)) return false;
    return !!require('../database').prepare('SELECT 1 FROM topups WHERE code = ?').get(code);
}

module.exports = { PREFIX, CODE_REGEX, newCode, extract, isTopup };
