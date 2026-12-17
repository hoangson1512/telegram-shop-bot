const config = require('./config');
require('./logToFile').setup(); // nạp BOT_LOG theo cấu hình shop trước khi ghi nhật ký
const { Telegraf, session } = require('telegraf');

// Mã thoát: 0 = dừng bình thường / đã có bot khác đang chạy; 2 = cấu hình sai (không tự chạy lại);
// mã khác = lỗi bất thường → file "Chay bot" tự chạy lại sau 10 giây.
const EXIT_CONFIG = 2;

// Validate token
if (!config.BOT_TOKEN || config.BOT_TOKEN === 'your_bot_token_here') {
    console.error('❌ BOT_TOKEN chưa được cấu hình! Hãy cập nhật file .env');
    process.exit(EXIT_CONFIG);
}

require('./singleInstance').acquire().then((lock) => {
    if (!lock) {
        console.log('ℹ️ Bot đang chạy rồi (cổng khóa của shop đã được sử dụng). Không mở thêm.');
        process.exit(0);
    }
    main();
}).catch((error) => {
    console.error('❌ Không khởi động được bot:', error.message);
    process.exit(EXIT_CONFIG);
});

function main() {
const bot = new Telegraf(config.BOT_TOKEN);
bot.shopReady = false;
bot.use(require('./services/aieraUpdate').botMiddleware());

// Enable session for admin stock input
bot.use(session());

// Đếm Start trước các bước bảo trì / yêu cầu tham gia kênh, không ghi nội dung khác.
bot.use(require('./services/statsService').startMiddleware());

// Cài đặt sửa từ trang quản lý (lưu trong database) có hiệu lực ngay khi khởi động
require('./services/settingsService').applyToConfig();

// Tạm dừng bán (bảo trì) — bật/tắt từ trang quản lý
bot.use(require('./services/maintenance').middleware());

// Bắt buộc tham gia kênh/nhóm của shop (bật/tắt trong trang quản lý)
bot.use(require('./services/channelService').forceJoinMiddleware(bot));

// Error handler
bot.catch((err, ctx) => {
    console.error(`❌ Error for ${ctx.updateType}:`, err.message);
    try {
        const i18n = require('./i18n');
        ctx.reply(i18n.t(i18n.langOf(ctx), 'error'));
    } catch (e) {
        // ignore
    }
});

// Register commands
bot.use(require('./handlers/preorder').quantityInput);
bot.use(require('./handlers/quantitySelect').quantityInput);
require('./commands/start')(bot);
require('./commands/menu')(bot);
require('./commands/home')(bot); // menu nút bấm + menu nhanh ở thanh dưới cùng
require('./commands/product')(bot);
require('./commands/nap')(bot);
require('./commands/checkpay')(bot);
require('./commands/donhang')(bot);
require('./commands/support')(bot);
require('./commands/myid')(bot);

// Register handlers
require('./handlers/warranty')(bot); // trước các bộ xử lý tin nhắn khác (mô tả lỗi bảo hành)
require('./handlers/productSelect')(bot);
require('./handlers/quantitySelect')(bot);
require('./handlers/preorder')(bot); // đặt trước khi hết hàng
require('./handlers/paymentConfirm')(bot);
require('./handlers/adminActions')(bot);
require('./services/reportService').register(bot); // /baocao cho chủ shop

// Danh sách lệnh trong menu Telegram: mặc định tiếng Việt; máy cài tiếng Trung thấy tiếng Trung
const { COMMANDS } = require('./i18n');
bot.telegram.setMyCommands(COMMANDS.vi).catch((e) => console.error('Không đặt được menu lệnh:', e.message));
bot.telegram.setMyCommands(COMMANDS.zh, { language_code: 'zh' }).catch((e) => console.error('Không đặt được menu lệnh (zh):', e.message));

// Khởi động bot. Mạng chập chờn (mất kết nối, Telegram chậm) thì TỰ THỬ LẠI thay vì tắt hẳn;
// chỉ dừng khi token sai (Telegram trả 401/404).
let launchAttempt = 0;
function launchBot() {
    launchAttempt++;
    bot.launch(() => {
        launchAttempt = 0;
        bot.shopReady = true;
        // Nhớ tên + username của bot: tên shop mặc định (khi chủ shop chưa đặt) và hiện trên trang quản lý
        try {
            const settings = require('./services/settingsService');
            if (bot.botInfo) {
                settings.set('bot_name', bot.botInfo.first_name || bot.botInfo.username || '');
                settings.set('bot_username', bot.botInfo.username || '');
                settings.applyToConfig();
            }
        } catch (e) { /* không quan trọng */ }
        console.log(`🤖 ${config.SHOP_NAME} Bot đã khởi động! (số bản bot: 1)`);
        // Start Google Sheet auto-sync
        const { startAutoSync } = require('./services/sheetSync');
        startAutoSync();
    }).catch((err) => {
        const code = err.response && err.response.error_code;
        if (code === 401 || code === 404) {
            console.error('❌ Không thể khởi động bot:', err.message);
            console.error('💡 Kiểm tra lại BOT_TOKEN trong file .env');
            process.exit(EXIT_CONFIG);
        }
        // 409 = đang có bản bot khác chạy cùng token: đợi lâu hơn để bản kia dừng hẳn
        const wait = code === 409 ? 40 : Math.min(60, 10 * launchAttempt);
        console.error(`⚠️ Bot mất kết nối Telegram (${err.message}). Thử lại sau ${wait} giây...`);
        try { bot.stop('relaunch'); } catch (e) { /* chưa chạy thì bỏ qua */ }
        setTimeout(launchBot, wait * 1000);
    });
}
launchBot();

// Tự động chuyển đơn quá hạn sang "expired"
require('./services/orderExpiry').start(bot);

// Sao lưu database mã hoá hằng ngày
require('./services/backupService').start(bot);

// Báo cáo bán hàng cho chủ shop qua Telegram (giờ gửi đặt trong CMS)
require('./services/reportService').start(bot);

// Chỉ thông báo bản đã phát hành, không tải hay cài mã mới.
require('./services/releaseService').start(bot);

// Nguồn hàng sỉ: đồng bộ giá + kho định kỳ
require('./services/supplierService').start(bot);

// Thanh toán USDT (TRC20) cho khách 中文: đọc ví mỗi 30 giây
require('./services/usdtPayment').start(bot);

// Dịch tự động sang tiếng Trung (tên sản phẩm, danh mục, hướng dẫn...) cho khách chọn 中文
require('./services/translateService').start();

// Trang quản lý web (CMS) — lỗi ở đây không làm sập bot
try {
    require('./cms/server').start(bot);
} catch (err) {
    console.error('🖥️ Không khởi động CMS:', err.message);
}

// Tự động xác nhận thanh toán qua email biến động số dư (Gmail)
require('./services/emailPayment').start(bot);

// Graceful shutdown
process.once('SIGINT', () => { bot.stop('SIGINT'); process.exit(0); });
process.once('SIGTERM', () => { bot.stop('SIGTERM'); process.exit(0); });
}

// Prevent crash on network errors
process.on('unhandledRejection', (err) => {
    console.error('⚠️ Unhandled rejection (ignored):', err.message || err);
});
process.on('uncaughtException', (err) => {
    console.error('⚠️ Uncaught exception:', err.message || err);
    if (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT') {
        console.log('🔄 Network error, bot continues running...');
        return; // Don't crash on network errors
    }
    process.exit(1);
});

