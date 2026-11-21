/**
 * Kênh/Nhóm Telegram của shop:
 *  - đăng tin vào kênh (đúng topic nếu có): tin thử, "hàng về" kèm nút Mua ngay, thông báo hàng loạt
 *  - bắt buộc khách tham gia kênh mới dùng được bot
 * Bot phải là QUẢN TRỊ VIÊN của kênh/nhóm để đăng tin và kiểm tra thành viên.
 *
 * Cài đặt (bảng settings): channel_chat (@ten hoặc -100...), channel_link (link mời), channel_topic_id,
 * force_join, notify_restock, broadcast_to_channel ('1' = bật).
 */
const { Markup } = require('telegraf');
const settings = require('./settingsService');
const i18n = require('../i18n');

const on = (key) => settings.get(key, '0') === '1';
const formatPrice = (n) => new Intl.NumberFormat('vi-VN').format(n) + 'đ';

/** Nơi đăng tin: { chatId, extra } hoặc null nếu chưa khai báo kênh. */
function target() {
    const chat = String(settings.get('channel_chat', '') || '').trim();
    if (!chat) return null;
    const chatId = /^-?\d+$/.test(chat) ? Number(chat) : chat;
    const topic = parseInt(settings.get('channel_topic_id', ''), 10);
    return { chatId, extra: Number.isSafeInteger(topic) && topic > 0 ? { message_thread_id: topic } : {} };
}

/** Link để khách bấm tham gia kênh. */
function joinLink() {
    const link = String(settings.get('channel_link', '') || '').trim();
    if (link) return link;
    const chat = String(settings.get('channel_chat', '') || '').trim();
    return chat.startsWith('@') ? `https://t.me/${chat.slice(1)}` : null;
}

/** Đăng một tin (chữ thường) vào kênh. Lỗi không làm hỏng việc khác; trả về true/false. */
async function post(bot, text, extra = {}) {
    const t = target();
    if (!t) return false;
    try {
        await bot.telegram.sendMessage(t.chatId, text, { ...t.extra, ...extra });
        return true;
    } catch (err) {
        console.error('📣 Không đăng được vào kênh:', err.message);
        return false;
    }
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const UNIT = { Account: 'tài khoản', Key: 'mã', Link: 'link' };

/** Nội dung tin "hàng về": tên, mô tả, giá, số VỪA THÊM, số còn. */
function restockText(product, added) {
    const desc = i18n.productDescription(product, 'vi');
    const stock = product.supplier_id ? (product.supplier_stock || 0) : (product.stock_count || product.display_stock || 0);
    const unit = UNIT[product.type] || 'sản phẩm';
    return `🛍 ✨ <b>${esc(product.name)}</b>\n` +
        (desc ? `📝 ${desc}\n` : '') +
        `💰 Giá: <b>${formatPrice(product.price)}</b>\n` +
        `✅ Vừa thêm: <b>${added}</b> ${unit}\n` +
        `📦 Còn: ${stock}\n\n` +
        `👇 Bấm nút dưới đây để mua ngay.`;
}

/**
 * Hàng về: LUÔN nhắn riêng cho mọi khách đã dùng bot (chạy nền), và đăng lên kênh nếu bật trong Cài đặt.
 * Trả về true nếu đã báo (khách hoặc kênh).
 */
async function notifyRestock(bot, productId, added) {
    if (!added) return false;
    const product = require('./productService').getById(productId);
    if (!product || !product.is_active) return false;
    require('./restockNotify').enqueue(bot, productId, added);
    if (!on('notify_restock')) return true;
    const t = target();
    if (!t) return true; // chưa khai báo kênh: khách vẫn được báo riêng
    const username = bot.botInfo && bot.botInfo.username;
    const kb = username
        ? Markup.inlineKeyboard([[Markup.button.url('🛒 Mua ngay', `https://t.me/${username}?start=buy_${product.id}`)]])
        : {};
    const text = restockText(product, added);
    try {
        const sentPhoto = await require('./productImage').sendWith(product.id,
            (photo) => bot.telegram.sendPhoto(t.chatId, photo, { ...t.extra, caption: text, parse_mode: 'HTML', ...kb }));
        if (sentPhoto) return true;
    } catch (err) {
        console.error('📣 Không đăng được ảnh hàng về, đăng chữ:', err.message);
    }
    await post(bot, text, { parse_mode: 'HTML', ...kb });
    return true;
}

const MEMBER = ['creator', 'administrator', 'member'];

/**
 * Middleware bắt buộc tham gia kênh (chỉ chat riêng với bot). Chủ shop/nhân viên được miễn.
 * Nếu bot không kiểm tra được (chưa là admin kênh, kênh sai) thì VẪN CHO DÙNG để không chặn nhầm khách.
 */
function forceJoinMiddleware(bot = null) {
    const cache = new Map(); // userId -> hết hạn (chỉ lưu kết quả "đã tham gia")
    let warned = false;
    return async (ctx, next) => {
        if (!on('force_join')) return next();
        const t = target();
        if (!t || !ctx.from || (ctx.chat && ctx.chat.type !== 'private')) return next();
        const uid = ctx.from.id;
        if (require('./notifyService').recipients().includes(uid)) return next();

        // Cho khách chọn ngôn ngữ trước, để lời nhắc tham gia kênh hiện đúng tiếng
        if (ctx.callbackQuery && /^lang_(vi|zh|menu)$/.test(String(ctx.callbackQuery.data))) return next();
        const lang = i18n.langOf(ctx);
        const isCheck = !!(ctx.callbackQuery && ctx.callbackQuery.data === 'check_join');
        if (!isCheck && (cache.get(uid) || 0) > Date.now()) return next();

        let member;
        try {
            const tg = ctx.telegram || (bot && bot.telegram);
            const m = await tg.getChatMember(t.chatId, uid);
            member = MEMBER.includes(m.status) || (m.status === 'restricted' && m.is_member);
        } catch (err) {
            if (!warned) { console.error('📣 Không kiểm tra được thành viên kênh (bot đã là admin kênh chưa?):', err.message); warned = true; }
            if (isCheck) { try { await ctx.answerCbQuery(i18n.t(lang, 'join_ok')); } catch (e) { /* bỏ qua */ } return; }
            return next();
        }

        if (member) {
            cache.set(uid, Date.now() + 5 * 60 * 1000);
            if (isCheck) { try { await ctx.answerCbQuery(i18n.t(lang, 'join_thanks')); } catch (e) { /* bỏ qua */ } return; }
            return next();
        }

        try {
            if (isCheck) return await ctx.answerCbQuery(i18n.t(lang, 'join_not_yet'), { show_alert: true });
            if (ctx.callbackQuery) await ctx.answerCbQuery();
            const rows = [];
            const link = joinLink();
            if (link) rows.push([Markup.button.url(i18n.t(lang, 'btn_join'), link)]);
            rows.push([Markup.button.callback(i18n.t(lang, 'btn_joined'), 'check_join')]);
            await ctx.reply(i18n.t(lang, 'join_text'), Markup.inlineKeyboard(rows));
        } catch (e) { /* khách có thể đã chặn bot */ }
    };
}

module.exports = { target, joinLink, post, notifyRestock, restockText, forceJoinMiddleware };
