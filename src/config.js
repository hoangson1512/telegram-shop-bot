// Thông tin bí mật cất ngoài thư mục bot (xem src/secretsFile.js), rồi .env cũ nếu còn
require('./secretsFile').load();

// Khi chọn file cấu hình riêng, mọi đường dẫn lưu dữ liệu phải tách rõ theo shop.
if (process.env.BOT_ENV_FILE) {
    const path = require('path');
    for (const key of ['DB_PATH', 'BACKUP_DIR']) {
        if (!process.env[key] || !path.isAbsolute(process.env[key])) throw new Error(`${key} phải là đường dẫn tuyệt đối trong cấu hình shop.`);
    }
    for (const key of ['CMS_PORT', 'BOT_LOCK_PORT']) {
        const value = String(process.env[key] || '');
        if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw new Error(`${key} phải được đặt riêng cho shop, từ 1 đến 65535.`);
    }
    if (Number(process.env.CMS_PORT) === Number(process.env.BOT_LOCK_PORT)) throw new Error('CMS_PORT và BOT_LOCK_PORT phải khác nhau.');
    if (process.env.BOT_LOG && !path.isAbsolute(process.env.BOT_LOG)) throw new Error('BOT_LOG phải là đường dẫn tuyệt đối.');
}

module.exports = {
    BOT_TOKEN: process.env.BOT_TOKEN,
    ADMIN_ID: parseInt(process.env.ADMIN_ID) || 0,

    // Bank config for VietQR
    BANK: {
        BIN: process.env.BANK_BIN || '970422',
        ACCOUNT: process.env.BANK_ACCOUNT || '',
        ACCOUNT_NAME: process.env.BANK_ACCOUNT_NAME || '',
        NAME: process.env.BANK_NAME || 'MB',
    },

    BANK2: process.env.BANK2_ACCOUNT ? {
        BIN: process.env.BANK2_BIN || '970436',
        ACCOUNT: process.env.BANK2_ACCOUNT,
        ACCOUNT_NAME: process.env.BANK2_ACCOUNT_NAME || '',
        NAME: process.env.BANK2_NAME || 'VCB',
    } : null,

    // Payment
    WEBHOOK_PORT: parseInt(process.env.WEBHOOK_PORT) || 3000,
    SEPAY_API_KEY: process.env.SEPAY_API_KEY || '',

    // Gmail (IMAP) - tự động xác nhận thanh toán qua email biến động số dư
    EMAIL: {
        USER: process.env.GMAIL_USER || '',
        APP_PASSWORD: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''),
        FROM: (process.env.BANK_EMAIL_FROM || '').split(',').map((s) => s.trim()).filter(Boolean),
        HOST: process.env.IMAP_HOST || 'imap.gmail.com',
        INTERVAL: Math.max(10, parseInt(process.env.EMAIL_POLL_SECONDS) || 30),
        AMOUNT_REGEX: process.env.EMAIL_AMOUNT_REGEX || '',
        MAILBOX: process.env.EMAIL_MAILBOX || '',
        SKIP_AUTH_CHECK: process.env.EMAIL_SKIP_AUTH_CHECK === '1',
    },

    // Đơn chờ thanh toán tự chuyển sang "hết hạn" sau số phút này
    ORDER_EXPIRE_MINUTES: Math.max(1, parseInt(process.env.ORDER_EXPIRE_MINUTES) || 60),

    // Chống spam đơn (rộng, vì khách hay bấm nhầm): tối đa số đơn đang chờ cùng lúc, và số đơn tạo trong 10 phút
    ORDER_MAX_PENDING_PER_USER: Math.max(1, parseInt(process.env.ORDER_MAX_PENDING_PER_USER) || 8),
    ORDER_MAX_PER_10MIN: Math.max(1, parseInt(process.env.ORDER_MAX_PER_10MIN) || 20),

    // Sao lưu database mã hoá (AES-256) rồi gửi ra ngoài máy qua Telegram
    BACKUP: {
        PASSPHRASE: process.env.BACKUP_PASSPHRASE || '',
        HOUR: Math.min(23, Math.max(0, parseInt(process.env.BACKUP_HOUR) || 3)),
        KEEP_DAYS: Math.max(1, parseInt(process.env.BACKUP_KEEP_DAYS) || 14),
        // Chat nhận file sao lưu: mặc định chat riêng của admin; có thể là nhóm/kênh riêng tư (số âm -100...)
        CHAT_ID: process.env.BACKUP_CHAT_ID
            ? (/^-?\d+$/.test(process.env.BACKUP_CHAT_ID.trim()) ? Number(process.env.BACKUP_CHAT_ID.trim()) : process.env.BACKUP_CHAT_ID.trim())
            : (parseInt(process.env.ADMIN_ID) || 0),
        DIR: process.env.BACKUP_DIR || require('path').join(__dirname, '..', 'backups'),
    },

    // CMS (trang quản lý web) — mặc định chỉ mở trên máy này
    CMS: {
        ENABLED: process.env.CMS_ENABLED !== '0',
        HOST: process.env.CMS_HOST || '127.0.0.1',
        PORT: parseInt(process.env.CMS_PORT) || 3100,
        BASE_URL: process.env.CMS_BASE_URL || '',
        TRUST_PROXY: process.env.CMS_TRUST_PROXY === '1',
    },

    // Shop
    // Tên shop: đặt trên trang quản lý → Cài đặt; chưa đặt thì dùng tên của bot Telegram (lấy khi bot khởi động)
    SHOP_NAME: process.env.SHOP_NAME || 'Shop',
    // Telegram hỗ trợ (vd. @ten_admin); để trống thì bot không hiện nút Telegram hỗ trợ. Sửa trên trang quản lý → Cài đặt
    SUPPORT_CONTACT: process.env.SUPPORT_CONTACT || '',
    // Link Zalo hỗ trợ, ví dụ https://zalo.me/0912345678 (để trống nếu không dùng)
    ZALO_URL: (process.env.ZALO_URL || '').trim(),
};
