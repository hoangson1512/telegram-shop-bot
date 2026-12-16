/**
 * Gửi tin "HÀNG MỚI VỀ" vào chat riêng của MỌI khách đã dùng bot (không cần bật/tắt, khách không tắt được).
 * - Đúng ngôn ngữ khách chọn (vi / 中文), kèm ảnh sản phẩm nếu có, nút "Mua ngay" mở thẳng sản phẩm.
 * - Chạy nền theo hàng đợi (nhiều lần hàng về không gửi chồng nhau), giãn tốc độ dưới giới hạn Telegram.
 * - Khách chặn bot / lỗi lẻ: bỏ qua; Telegram báo chậm lại (429) thì đợi rồi thử lại một lần.
 * - Chủ shop cũng nhận; nhân viên không nằm trong danh sách gửi hàng về.
 */
const { Markup } = require('telegraf');
const db = require('../database');
const i18n = require('../i18n');

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const formatPrice = (n) => new Intl.NumberFormat('vi-VN').format(n) + 'đ';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const UNIT = { Account: 'tài khoản', Key: 'mã', Link: 'link' };

let queue = Promise.resolve();
let opts = { ratePerSec: 20, sleep: realSleep };
/** Cho test: đổi tốc độ / hàm chờ. */
function configure(o = {}) { opts = { ...opts, ...o }; }

function recipients() {
    const team = new Set(require('./notifyService').recipients().map(Number));
    const owners = [Number(require('../config').ADMIN_ID),
        ...db.prepare("SELECT telegram_id FROM staff WHERE role = 'owner' AND active = 1 AND telegram_id IS NOT NULL").all().map(r => Number(r.telegram_id))];
    const customers = db.prepare('SELECT telegram_id FROM users ORDER BY telegram_id').all()
        .map(r => Number(r.telegram_id)).filter(id => !team.has(id));
    return [...new Set([...owners, ...customers])].filter(id => Number.isSafeInteger(id) && id > 0);
}

function textFor(product, added, lang) {
    const stock = product.supplier_id ? (product.supplier_stock || 0) : (product.stock_count || product.display_stock || 0);
    return i18n.t(lang, 'restock_dm', {
        name: esc(i18n.productName(product, lang)), desc: i18n.productDescription(product, lang),
        added, unit: UNIT[product.type] || 'sản phẩm', price: require('./productService').priceText(product, lang), stock,
    });
}

/** Gửi cho mọi khách. Trả về { sent, failed }. */
async function toCustomers(bot, productId, added) {
    const product = require('./productService').getById(productId);
    if (!bot || !product || !product.is_active || !added) return { sent: 0, failed: 0 };
    const productImage = require('./productImage');
    const ids = recipients();
    const gap = Math.ceil(1000 / Math.max(1, opts.ratePerSec));
    const texts = {};
    let sent = 0, failed = 0;

    const sendOne = async (id) => {
        const lang = i18n.langOf(id);
        const text = texts[lang] || (texts[lang] = textFor(product, added, lang));
        const kb = Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_buy_now'), `product_${product.id}`)]]);
        const photo = productImage.photoInput(product.id);
        if (photo && text.replace(/<[^>]+>/g, '').length <= productImage.CAPTION_MAX) {
            const msg = await bot.telegram.sendPhoto(id, photo, { caption: text, parse_mode: 'HTML', ...kb });
            productImage.remember(product.id, msg); // lần sau gửi bằng mã ảnh, không tải lên lại
        } else {
            await bot.telegram.sendMessage(id, text, { parse_mode: 'HTML', ...kb });
        }
    };

    for (let i = 0; i < ids.length; i++) {
        if (i > 0) await opts.sleep(gap);
        try {
            await sendOne(ids[i]);
            sent++;
        } catch (err) {
            const retryAfter = err && err.parameters && err.parameters.retry_after;
            if (retryAfter) {
                await opts.sleep(retryAfter * 1000);
                try { await sendOne(ids[i]); sent++; continue; } catch (e) { /* bỏ qua */ }
            }
            failed++;
        }
    }
    if (ids.length) console.log(`🔔 Hàng về "${product.name}": đã báo ${sent} khách${failed ? `, ${failed} khách không nhận được (chặn bot…)` : ''}.`);
    return { sent, failed };
}

/** Xếp hàng gửi nền (không làm chậm trang quản lý / bot). */
function enqueue(bot, productId, added) {
    queue = queue.then(() => toCustomers(bot, productId, added)).catch((e) => console.error('🔔 Lỗi báo hàng về cho khách:', e.message));
    return queue;
}

/** Đợi hàng đợi gửi xong (dùng cho test). */
const idle = () => queue;

module.exports = { toCustomers, enqueue, idle, configure, recipients, textFor };
