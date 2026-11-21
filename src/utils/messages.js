const config = require('../config');
const { formatPrice } = require('./keyboard');
const i18n = require('../i18n');

// Tên shop đọc lúc gọi (đổi từ CMS có hiệu lực ngay, không cần khởi động lại)
const shop = () => config.SHOP_NAME;

/** Escape ký tự đặc biệt để Telegram (parse_mode HTML) không báo lỗi khi mật khẩu/hướng dẫn có < > & */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Danh sách hàng giao cho khách. Mọi loại (Tài khoản, Mã kích hoạt, Link nâng cấp) đều bọc <code>
 * để khách chạm là chép; chỉ tiêu đề đổi theo loại sản phẩm.
 */
function itemsBlock(items, product, lang = 'vi', { title = true } = {}) {
    const type = ['Account', 'Key', 'Link'].includes(product && product.type) ? product.type : 'Account';
    let out = title ? i18n.t(lang, 'items_' + type) : '';
    items.forEach((it, i) => {
        out += `${i + 1})\n<code>${esc(it)}</code>\n`;
    });
    return out;
}

/**
 * Tin nhắn gửi KHÁCH. Tham số cuối `lang` ('vi' | 'zh', mặc định 'vi'); câu chữ nằm trong src/i18n.js.
 */
const messages = {
    // Lời chào chủ shop tự viết (trang quản lý → Menu bot); chưa viết thì dùng lời chào mặc định
    welcome: (name, lang = 'vi') => require('../services/menuService').welcomeText(lang, { name, shop: shop() })
        || i18n.t(lang, 'welcome', { name: esc(name), shop: esc(shop()) }),

    accountInfo: (user, lang = 'vi') => i18n.t(lang, 'account_info', {
        id: user.telegram_id, name: user.full_name, balance: formatPrice(user.balance || 0), created: user.created_at,
    }),

    productHeader: i18n.t('vi', 'product_header'),

    selectQuantity: (product, lang = 'vi') => i18n.t(lang, 'select_quantity', {
        name: i18n.productName(product, lang), price: formatPrice(product.price), stock: product.display_stock || product.stock_count,
        desc: i18n.productDescription(product, lang),
    }),

    contactOnly: (product, lang = 'vi') => i18n.t(lang, 'contact_only', {
        name: i18n.productName(product, lang), price: formatPrice(product.price), promo: i18n.productPromotion(product, lang),
        desc: i18n.productDescription(product, lang),
    }),

    orderSuccess: (product, quantity, accounts, lang = 'vi') => {
        let msg = i18n.t(lang, 'delivered_head', { name: i18n.productName(product, lang), qty: quantity });
        msg += itemsBlock(accounts, product, lang);
        // Hướng dẫn riêng của từng sản phẩm (sửa trên CMS hoặc /setguide); có bản tiếng Trung thì gửi bản đó
        const guide = i18n.productGuide(product, lang).trim();
        if (guide) msg += `\n${i18n.t(lang, 'guide_title')}\n${esc(guide)}`;
        return msg;
    },

    orderSuccessNotify: (quantity, lang = 'vi') => i18n.t(lang, 'delivered_notify', { n: quantity }),

    noStock: i18n.t('vi', 'no_stock'),

    invalidQuantity: (available) =>
        `❌ Không đủ hàng. Hiện chỉ còn ${available} sản phẩm.`,

    checkPayStatus: (order, lang = 'vi') => i18n.t(lang, 'checkpay_item', {
        id: order.id,
        name: lang === 'zh' && order.product_name_zh ? order.product_name_zh : order.product_name,
        qty: order.quantity,
        total: formatPrice(order.total_price),
        status: i18n.statusText(lang, order.status),
        created: order.created_at,
    }),

    // getter: luôn đọc cấu hình mới nhất (kể cả sau khi admin đổi bằng /setshop)
    // Liên hệ hỗ trợ chỉ hiện bằng NÚT BẤM (không in số điện thoại / link ra chữ)
    supportLinks() {
        const tg = String(config.SUPPORT_CONTACT || '').trim();
        return {
            telegram: /^@[A-Za-z0-9_]{5,}$/.test(tg) ? `https://t.me/${tg.slice(1)}` : null,
            zalo: /^https:\/\/\S+$/.test(config.ZALO_URL || '') ? config.ZALO_URL : null,
        };
    },

    supportFor(lang = 'vi') {
        const links = this.supportLinks();
        let msg = i18n.t(lang, 'support_buttons');
        // Dự phòng: không có nút nào hợp lệ thì mới in tên liên hệ Telegram ra chữ
        if (!links.telegram && !links.zalo && config.SUPPORT_CONTACT) {
            msg = i18n.t(lang, 'support_text', { contact: esc(config.SUPPORT_CONTACT) });
        }
        return msg + i18n.t(lang, 'support_247');
    },

    get supportInfo() {
        return this.supportFor('vi');
    },

    myId: (id, lang = 'vi') => i18n.t(lang, 'my_id', { id }),

    adminOnly: '⛔ Bạn không có quyền sử dụng lệnh này.',

    orderCancelled: i18n.t('vi', 'order_cancelled'),

    paymentPending: i18n.t('vi', 'payment_pending'),
};

messages.esc = esc;
messages.itemsBlock = itemsBlock;

module.exports = messages;
