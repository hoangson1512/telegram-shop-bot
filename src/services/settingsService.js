/**
 * Cài đặt lưu trong database (sửa được từ CMS, bot dùng ngay không cần khởi động lại).
 * Khóa: shop_name, support_contact, zalo_url, order_expire_minutes, maintenance.
 */
const db = require('../database');
const config = require('../config');
const audit = require('./auditService');

function get(key, fallback) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : fallback;
}

function set(key, value, actor) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, String(value));
    if (actor) audit.log(actor, 'cai-dat', { key, value: String(value).slice(0, 200) });
}

/** Đưa các cài đặt đã lưu vào `config` (gọi khi khởi động và sau mỗi lần sửa). */
function applyToConfig() {
    const shop = get('shop_name');
    if (shop) config.SHOP_NAME = shop;
    const support = get('support_contact');
    if (support !== undefined) config.SUPPORT_CONTACT = support;
    const zalo = get('zalo_url');
    if (zalo !== undefined) config.ZALO_URL = zalo;
    const expire = parseInt(get('order_expire_minutes'), 10);
    if (Number.isFinite(expire) && expire >= 1) config.ORDER_EXPIRE_MINUTES = expire;
}

function isMaintenance() {
    return get('maintenance', '0') === '1';
}

module.exports = { get, set, applyToConfig, isMaintenance };
