const config = require('../config');
const { formatPrice } = require('./keyboard');

// Tên shop đọc lúc gọi (đổi từ CMS có hiệu lực ngay, không cần khởi động lại)
const shop = () => config.SHOP_NAME;

/** Escape ký tự đặc biệt để Telegram (parse_mode HTML) không báo lỗi khi mật khẩu/hướng dẫn có < > & */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const messages = {
    welcome: (name) =>
        `👋 Chào mừng <b>${esc(name)}</b> đến với <b>${esc(shop())}</b>!\n\n` +
        `🛒 Chuyên cung cấp tài khoản Premium giá rẻ\n\n` +
        `📋 <b>Danh sách lệnh:</b>\n` +
        `/start — 🔄 Bắt đầu / Khởi động lại\n` +
        `/menu — 👤 Thông tin tài khoản\n` +
        `/product — 📦 Danh sách sản phẩm\n` +
        `/nap — 💰 Nạp số dư\n` +
        `/checkpay — 🔍 Kiểm tra thanh toán\n` +
        `/support — 🆘 Hỗ trợ\n` +
        `/myid — 🆔 Lấy ID của bạn`,

    accountInfo: (user) =>
        `👤 <b>Thông tin tài khoản</b>\n\n` +
        `🆔 ID: <code>${user.telegram_id}</code>\n` +
        `👤 Tên: ${user.full_name}\n` +
        `💰 Số dư: <b>${formatPrice(user.balance)}</b>\n` +
        `📅 Tham gia: ${user.created_at}\n\n` +
        `💡 Nạp tiền vào ví: /nap [số tiền], ví dụ /nap 50000`,

    productHeader:
        '👇 👇 👇  Chọn sản phẩm bạn muốn mua bên dưới:',

    selectQuantity: (product) =>
        `📦 <b>${product.name}</b>\n` +
        `💰 Giá: ${formatPrice(product.price)}/cái\n` +
        `📊 Còn lại: ${product.display_stock || product.stock_count} sản phẩm\n\n` +
        `Chọn số lượng muốn mua:`,

    contactOnly: (product) =>
        `📦 <b>${product.name}</b>\n\n` +
        `💰 Giá: ${formatPrice(product.price)}\n` +
        (product.promotion ? `📋 ${product.promotion}\n` : '') +
        `Liên hệ mua ở phía dưới để mình nâng nha các tình yêu\n\n` +
        `💬 Sản phẩm này cần liên hệ trực tiếp để mua.\n` +
        `Bấm nút bên dưới để xem thông tin liên hệ.`,

    paymentQR: (order, product, paymentCode) =>
        `⏳ <b>Đang chờ thanh toán ${formatPrice(order.total_price)}...</b>\n\n` +
        `Quét mã QR phía trên để chuyển khoản.\n\n` +
        `💰 <b>THANH TOÁN ĐƠN HÀNG</b>\n\n` +
        `📦 Sản phẩm: ${product.name}\n` +
        `📊 Số lượng: ${order.quantity}\n` +
        `💵 Tổng tiền: <b>${formatPrice(order.total_price)}</b>\n\n` +
        `━━━━━━━━━━━━━━━━━\n\n` +
        `🏦 Quét mã QR để chuyển khoản\n` +
        `├ Số tiền: <b>${formatPrice(order.total_price)}</b>\n` +
        `└ Nội dung CK: <code>${paymentCode}</code>`,

    orderSuccess: (product, quantity, accounts) => {
        let msg =
            `✅ <b>ĐƠN HÀNG THÀNH CÔNG!</b>\n\n` +
            `📦 ${product.name} × ${quantity}\n\n` +
            `🔑 <b>Thông tin tài khoản:</b>\n`;

        accounts.forEach((acc, i) => {
            msg += `${i + 1})\n<code>${esc(acc)}</code>\n`;
        });

        // Hướng dẫn riêng của từng sản phẩm (admin sửa bằng /setguide)
        if (product.guide && product.guide.trim()) {
            msg += `\n📖 <b>Hướng dẫn sử dụng:</b>\n${esc(product.guide.trim())}`;
        }

        return msg;
    },

    orderSuccessNotify: (quantity) =>
        `✅ Đã mua thành công ${quantity} tài khoản! Kiểm tra tin nhắn bên dưới.`,

    noStock:
        '❌ Rất tiếc, sản phẩm đã hết hàng. Vui lòng thử lại sau.',

    invalidQuantity: (available) =>
        `❌ Không đủ hàng. Hiện chỉ còn ${available} sản phẩm.`,

    napInfo: (amount, paymentCode) =>
        `💰 <b>NẠP SỐ DƯ</b>\n\n` +
        `Quét mã QR để nạp ${formatPrice(amount)} vào tài khoản.\n\n` +
        `🏦 Quét mã QR để chuyển khoản\n` +
        `├ Số tiền: <b>${formatPrice(amount)}</b>\n` +
        `└ Nội dung CK: <code>${paymentCode}</code>`,

    checkPayStatus: (order) => {
        const statusMap = {
            pending: '⏳ Đang chờ thanh toán',
            paid: '💵 Đã thanh toán',
            delivered: '✅ Đã giao hàng',
            expired: '⌛ Hết hạn thanh toán (nếu bạn đã chuyển khoản, hàng vẫn được giao tự động)',
            cancelled: '❌ Đã hủy',
        };
        return (
            `🔍 <b>Trạng thái đơn hàng #${order.id}</b>\n\n` +
            `📦 Sản phẩm: ${order.product_name}\n` +
            `📊 Số lượng: ${order.quantity}\n` +
            `💵 Tổng tiền: ${formatPrice(order.total_price)}\n` +
            `📋 Trạng thái: ${statusMap[order.status] || order.status}\n` +
            `📅 Ngày tạo: ${order.created_at}`
        );
    },

    // getter: luôn đọc cấu hình mới nhất (kể cả sau khi admin đổi bằng /setshop)
    // Liên hệ hỗ trợ chỉ hiện bằng NÚT BẤM (không in số điện thoại / link ra chữ)
    supportLinks() {
        const tg = String(config.SUPPORT_CONTACT || '').trim();
        return {
            telegram: /^@[A-Za-z0-9_]{5,}$/.test(tg) ? `https://t.me/${tg.slice(1)}` : null,
            zalo: /^https:\/\/\S+$/.test(config.ZALO_URL || '') ? config.ZALO_URL : null,
        };
    },

    get supportInfo() {
        const links = this.supportLinks();
        let msg = `🆘 <b>HỖ TRỢ</b>\n\nNếu bạn gặp vấn đề, bấm nút bên dưới để liên hệ:`;
        // Dự phòng: không có nút nào hợp lệ thì mới in tên liên hệ Telegram ra chữ
        if (!links.telegram && !links.zalo && config.SUPPORT_CONTACT) {
            msg = `🆘 <b>HỖ TRỢ</b>\n\nNếu bạn gặp vấn đề, liên hệ:\n👉 ${esc(config.SUPPORT_CONTACT)}`;
        }
        return msg + `\n\n⏰ Hỗ trợ 24/7`;
    },

    myId: (id) =>
        `🆔 <b>Telegram ID của bạn:</b>\n<code>${id}</code>`,

    adminOnly: '⛔ Bạn không có quyền sử dụng lệnh này.',

    orderCancelled: '❌ Đơn hàng đã bị hủy.',

    paymentPending:
        '⏳ Chưa nhận được thanh toán. Vui lòng chờ hoặc liên hệ hỗ trợ.',
};

messages.esc = esc;

module.exports = messages;
