const { Markup } = require('telegraf');

// Nạp chậm để tránh vòng lặp require (i18n → database)
const t = (lang, key, vars) => require('../i18n').t(lang, key, vars);
const pName = (p, lang) => require('../i18n').productName(p, lang);

/**
 * Build product list keyboard
 */
function productListKeyboard(products, lang = 'vi') {
    const buttons = products.map((p) => {
        const stock = p.display_stock ?? p.stock_count ?? 0;
        const soldOut = stock <= 0 && !p.contact_only;
        let label = `${soldOut ? t(lang, 'label_sold_out') : ''}${p.emoji} ${pName(p, lang)} - ${require('../services/productService').priceText(p, lang)}`;

        if (p.contact_only && stock === 0) {
            label += t(lang, 'label_contact');
        } else if (stock <= 0 && require('../services/preorderService').canPreorder(p)) {
            label += t(lang, 'label_preorder');
        } else {
            label += t(lang, 'label_stock', { n: stock });
        }

        const promo = require('../i18n').productPromotion(p, lang);
        if (promo) {
            label += ` ${promo}`;
        }

        const button = Markup.button.callback(label, `product_${p.id}`);
        if (soldOut) button.style = 'danger';
        return [button];
    });

    buttons.push([Markup.button.callback(t(lang, 'btn_refresh'), 'refresh_products')]);

    return Markup.inlineKeyboard(buttons);
}

/**
 * Build quantity selection keyboard
 */
function quantityKeyboard(productId, maxQty = 10, lang = 'vi') {
    const max = Math.min(maxQty, 10);
    const rows = [];
    let row = [];

    for (let i = 1; i <= max; i++) {
        row.push(Markup.button.callback(`${i}`, `qty_${productId}_${i}`));
        if (row.length === 5) {
            rows.push(row);
            row = [];
        }
    }
    if (row.length > 0) rows.push(row);
    rows.push([Markup.button.callback(t(lang, 'btn_custom_quantity'), `buyamount_${productId}`)]);

    rows.push([Markup.button.callback(t(lang, 'btn_cancel'), 'cancel_order')]);

    return Markup.inlineKeyboard(rows);
}

/**
 * Build order confirmation keyboard
 */
function orderConfirmKeyboard(orderId) {
    return Markup.inlineKeyboard([
        [Markup.button.callback('✅ Đã thanh toán', `check_paid_${orderId}`)],
        [Markup.button.callback('❌ Hủy đơn', `cancel_order_${orderId}`)],
    ]);
}

/**
 * Build post-delivery keyboard
 */
function postDeliveryKeyboard(orderId = null, hasWarranty = false, lang = 'vi') {
    const rows = [
        [
            Markup.button.callback(t(lang, 'btn_bought'), 'myorders_0'),
            Markup.button.callback(t(lang, 'btn_buy_again'), 'buy_again'),
        ],
        [Markup.button.callback(t(lang, 'btn_back_list'), 'refresh_products')],
    ];
    // Sản phẩm có bảo hành: khách bấm để gửi yêu cầu (shop duyệt trên trang quản lý)
    if (orderId) rows.unshift([Markup.button.callback((lang==='zh'?'订单状态 / 支持 #':'Trạng thái / hỗ trợ đơn #')+orderId,'orderstatus_'+orderId)]);
    if (orderId && hasWarranty) rows.unshift([Markup.button.callback(t(lang, 'btn_warranty'), `wr_${orderId}`)]);
    return Markup.inlineKeyboard(rows);
}

/**
 * Format price in VND
 */
function formatPrice(amount) {
    return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
}

/**
 * Main menu keyboard (reply keyboard)
 */
function mainMenuKeyboard() {
    return Markup.keyboard([
        ['📦 Sản phẩm', '💰 Nạp tiền'],
        ['🔍 Kiểm tra thanh toán', '👤 Tài khoản'],
        ['🆘 Hỗ trợ'],
    ]).resize();
}

module.exports = {
    productListKeyboard,
    quantityKeyboard,
    orderConfirmKeyboard,
    postDeliveryKeyboard,
    formatPrice,
    mainMenuKeyboard,
};
