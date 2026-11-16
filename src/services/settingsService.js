/**
 * Cài đặt lưu trong database (sửa được từ CMS, bot dùng ngay không cần khởi động lại).
 * Khóa chưa đặt thì bot dùng giá trị trong .env.
 *
 * Shop:       shop_name, support_contact, zalo_url, order_expire_minutes, maintenance
 * Ngân hàng:  bank1_bin, bank1_account, bank1_account_name, bank1_name, bank2_* (giống), bank_email_from
 * Gmail:      gmail_user, gmail_app_password (bí mật: không hiện lại, không ghi nhật ký)
 * Admin:      admin_telegram_id
 *
 * KHÔNG lưu ở đây (giữ trong .env): BOT_TOKEN, BACKUP_PASSPHRASE, CMS_HOST/PORT/BASE_URL.
 */
const db = require('../database');
const config = require('../config');
const audit = require('./auditService');

const SECRET_KEY = /pass|secret|token/i;

function get(key, fallback) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : fallback;
}

function set(key, value, actor) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, String(value));
    if (actor) {
        const shown = SECRET_KEY.test(key) ? '(ẩn)' : String(value).slice(0, 200);
        audit.log(actor, 'cai-dat', { key, value: shown });
    }
}

const isSet = (key) => get(key) !== undefined;

function bankFrom(prefix) {
    return {
        BIN: get(`${prefix}_bin`),
        ACCOUNT: get(`${prefix}_account`),
        ACCOUNT_NAME: get(`${prefix}_account_name`),
        NAME: get(`${prefix}_name`),
    };
}

/** Đưa các cài đặt đã lưu vào `config` (gọi khi khởi động và sau mỗi lần sửa). */
function applyToConfig() {
    // Tên shop: trang quản lý → .env cũ → tên bot Telegram (tự lấy khi bot khởi động) → "Shop"
    config.SHOP_NAME = get('shop_name') || process.env.SHOP_NAME || get('bot_name') || 'Shop';
    const support = get('support_contact');
    if (support !== undefined) config.SUPPORT_CONTACT = support;
    const zalo = get('zalo_url');
    if (zalo !== undefined) config.ZALO_URL = zalo;
    const expire = parseInt(get('order_expire_minutes'), 10);
    if (Number.isFinite(expire) && expire >= 1) config.ORDER_EXPIRE_MINUTES = expire;

    const poll = parseInt(get('email_poll_seconds'), 10);
    if (Number.isFinite(poll) && poll >= 10) config.EMAIL.INTERVAL = poll;

    // Ngân hàng nhận tiền
    if (get('bank1_account')) config.BANK = bankFrom('bank1');
    if (isSet('bank2_account')) config.BANK2 = get('bank2_account') ? bankFrom('bank2') : null;
    // Chữ đứng trước số tiền trong email ngân hàng (chủ shop tự gõ trên trang Cài đặt) → mẫu đọc số tiền
    const phrase = get('email_amount_phrase');
    if (phrase) config.EMAIL.AMOUNT_REGEX = require('./emailPayment').phraseToRegex(phrase);
    const from = get('bank_email_from');
    if (from !== undefined) config.EMAIL.FROM = from.split(',').map((s) => s.trim()).filter(Boolean);

    // Gmail tự xác nhận
    if (isSet('gmail_user')) config.EMAIL.USER = get('gmail_user');
    if (isSet('gmail_app_password')) config.EMAIL.APP_PASSWORD = get('gmail_app_password').replace(/\s+/g, '');

    // ID Telegram admin (chủ shop nhận thông báo, dùng lệnh admin)
    const adminId = parseInt(get('admin_telegram_id'), 10);
    if (Number.isSafeInteger(adminId) && adminId > 0) {
        config.ADMIN_ID = adminId;
        if (!process.env.BACKUP_CHAT_ID) config.BACKUP.CHAT_ID = adminId; // sao lưu gửi theo admin mới
    }
}

function isMaintenance() {
    return get('maintenance', '0') === '1';
}

module.exports = { get, set, applyToConfig, isMaintenance };
