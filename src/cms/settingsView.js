/**
 * Dữ liệu dựng trang Cài đặt (dùng chung cho routes/settings.js và routes/paymentConfig.js).
 */
const config = require('../config');
const settings = require('../services/settingsService');
const audit = require('../services/auditService');
const { BANKS } = require('../utils/banks');

const MESSAGES = {
    saved: { type: 'ok', text: 'Đã lưu cài đặt. Bot dùng ngay, không cần khởi động lại.' },
    maint_on: { type: 'warn', text: 'Đã TẠM DỪNG bán. Khách mua mới sẽ thấy lời nhắn bảo trì; đơn đã chuyển khoản vẫn được giao.' },
    maint_off: { type: 'ok', text: 'Đã mở bán lại.' },
    backup_ok: { type: 'ok', text: 'Đã sao lưu (mã hoá) và gửi file vào chat sao lưu.' },
    backup_local: { type: 'warn', text: 'Đã sao lưu trên máy nhưng chưa gửi ra ngoài được. Xem tin báo trong Telegram.' },
    backup_fail: { type: 'bad', text: 'Sao lưu thất bại. Xem tin báo trong Telegram.' },
    backup_nopass: { type: 'bad', text: 'Chưa đặt BACKUP_PASSPHRASE trong .env nên chưa sao lưu được.' },
    started: { type: 'ok', text: 'Đang gửi thông báo. Kết quả sẽ được báo cho chủ shop trong Telegram.' },
    payment_saved: { type: 'ok', text: 'Đã lưu ngân hàng. Bot dùng ngay cho mã QR mới và đã báo chủ shop qua Telegram. Hãy quét QR thử để kiểm tra.' },
    vietqr_notes_saved: { type: 'ok', text: 'Đã lưu hướng dẫn VietQR. Nội dung được dùng khi bot gửi QR tiếp theo.' },
    payment_warn: { type: 'warn', text: 'Đã lưu ngân hàng MỚI nhưng "email ngân hàng gửi thông báo" vẫn là của ngân hàng cũ. Tự xác nhận thanh toán sẽ không chạy cho tới khi bạn sửa email ngân hàng cho đúng.' },
    gmail_saved: { type: 'ok', text: 'Đã lưu Gmail tự xác nhận. Bot dùng ngay, không cần khởi động lại.' },
    options_saved: { type: 'ok', text: 'Đã lưu tùy chọn bot. Có hiệu lực ngay.' },
    report_test_ok: { type: 'ok', text: 'Đã gửi báo cáo hôm nay qua Telegram cho chủ shop. Không thấy tin thì kiểm tra ID admin và ID Telegram của tài khoản chủ shop.' },
    channel_saved: { type: 'ok', text: 'Đã lưu kênh/nhóm. Nhớ thêm bot làm QUẢN TRỊ VIÊN của kênh/nhóm, rồi bấm "Gửi tin thử".' },
    channel_test_ok: { type: 'ok', text: 'Đã gửi tin thử vào kênh/nhóm.' },
    channel_test_fail: { type: 'bad', text: 'Không gửi được vào kênh/nhóm. Kiểm tra bot đã là quản trị viên và @tên/ID kênh đúng chưa.' },
    channel_missing: { type: 'warn', text: 'Chưa khai báo kênh/nhóm.' },
    admin_saved: { type: 'ok', text: 'Đã đổi ID Telegram admin. Thông báo và lệnh admin trong Telegram chuyển sang ID mới.' },
    usdt_saved: { type: 'ok', text: 'Đã lưu ví USDT. Khách chọn 中文 sẽ được trả bằng USDT (TRC20). Hãy thử 1 đơn nhỏ trước khi bán.' },
    format_saved: { type: 'ok', text: 'Đã lưu cách đọc số tiền trong email ngân hàng. Hãy dán một email thật vào ô "Thử đọc email" để kiểm tra.' },
};

function build(req, { error = null, values = null, emailTest = null } = {}) {
    return {
        title: 'Cài đặt',
        values: values || {
            shop_name: config.SHOP_NAME,
            support_contact: config.SUPPORT_CONTACT,
            zalo_url: config.ZALO_URL,
            order_expire_minutes: config.ORDER_EXPIRE_MINUTES,
        },
        maintenance: settings.isMaintenance(),
        backupEnabled: !!config.BACKUP.PASSPHRASE,
        release: require('../services/releaseService').status(),
        aieraUpdate: require('../services/aieraUpdate').status(),
        cfg: {
            botName: settings.get('bot_name', ''),
            botUsername: settings.get('bot_username', ''),
            bank1: config.BANK,
            bank2: config.BANK2,
            vietqrNotes: Object.fromEntries(['order_note', 'order_note_zh', 'topup_note', 'topup_note_zh'].map(key => [key, settings.get('vietqr_' + key, '')])),
            emailFrom: (config.EMAIL.FROM || []).join(', '),
            gmailUser: config.EMAIL.USER,
            gmailPassSet: !!config.EMAIL.APP_PASSWORD,
            adminId: config.ADMIN_ID,
            hideOutOfStock: settings.get('hide_out_of_stock', '0') === '1',
            preorderEnabled: require('../services/preorderService').enabled(),
            minTopup: require('../services/walletService').minTopup(),
            notifyNewOrder: settings.get('notify_new_order', '1') !== '0',
            notifyLowStock: require('../services/stockAlert').enabled(),
            lowStockThreshold: require('../services/stockAlert').threshold(),
            dailyReport: require('../services/reportService').enabled(),
            autoTranslate: require('../services/translateService').enabled(),
            usdRate: require('../i18n').usdRate(),
            usdtEnabled: settings.get('usdt_enabled', '0') === '1',
            usdtAddress: settings.get('usdt_address', ''),
            trongridKeySet: !!settings.get('trongrid_key', ''),
            reportHours: require('../services/reportService').hours().join(','),
            emailPoll: config.EMAIL.INTERVAL,
            amountPhrase: settings.get('email_amount_phrase', ''),
            channel: {
                chat: settings.get('channel_chat', ''),
                link: settings.get('channel_link', ''),
                topic: settings.get('channel_topic_id', ''),
                forceJoin: settings.get('force_join', '0') === '1',
                notifyRestock: settings.get('notify_restock', '0') === '1',
                broadcastToChannel: settings.get('broadcast_to_channel', '0') === '1',
            },
        },
        banks: BANKS,
        logs: audit.recent(30),
        emailTest,
        error,
        flash: MESSAGES[req.query.msg] || null,
    };
}

function render(req, res, status = 200, opts = {}) {
    res.status(status).render('settings', build(req, opts));
}

module.exports = { MESSAGES, build, render };
