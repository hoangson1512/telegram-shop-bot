/**
 * Hàm định dạng dùng trong giao diện CMS (gắn vào app.locals).
 */
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';

/** SQLite lưu giờ UTC dạng "YYYY-MM-DD HH:MM:SS" → hiển thị giờ máy "dd/mm/yyyy HH:MM". */
function dt(value) {
    if (!value) return '—';
    const d = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z'));
    if (Number.isNaN(d.getTime())) return String(value);
    const p = (x) => String(x).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const STATUS = {
    pending: { text: 'Chờ thanh toán', chip: 'chip-warn' },
    paid: { text: 'Đã trả tiền, chờ giao', chip: 'chip-info' },
    delivered: { text: 'Đã giao', chip: 'chip-ok' },
    expired: { text: 'Hết hạn', chip: 'chip-muted' },
    cancelled: { text: 'Đã hủy', chip: 'chip-bad' },
    refunded: { text: 'Đã hoàn vào ví', chip: 'chip-info' },
};
const statusOf = (s) => STATUS[s] || { text: s, chip: 'chip-muted' };

module.exports = { vnd, dt, statusOf, STATUS };
