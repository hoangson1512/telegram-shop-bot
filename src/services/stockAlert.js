/**
 * Báo qua Telegram cho chủ shop và nhân viên khi một sản phẩm SẮP HẾT HÀNG (còn ≤ ngưỡng) hoặc HẾT HÀNG.
 * Mỗi lần chạm mức chỉ báo MỘT lần (nhớ ở products.stock_alert_level: 0 = bình thường, 1 = đã báo sắp hết,
 * 2 = đã báo hết). Nhập thêm hàng lên trên ngưỡng thì trở về 0 để lần sau báo lại.
 * Bật/tắt và ngưỡng: CMS → Cài đặt → Tùy chọn bot (notify_low_stock, low_stock_threshold).
 */
const db = require('../database');
const settings = require('./settingsService');

const DEFAULT_THRESHOLD = 3;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function threshold() {
    const n = parseInt(settings.get('low_stock_threshold', String(DEFAULT_THRESHOLD)), 10);
    return Number.isSafeInteger(n) && n >= 0 ? n : DEFAULT_THRESHOLD;
}

const enabled = () => settings.get('notify_low_stock', '1') !== '0';

/**
 * Xem lại kho của một sản phẩm và báo nếu vừa chạm mức. Gọi sau mỗi lần bán / đổi bảo hành / nhập hàng.
 * Không bao giờ ném lỗi (báo kho hỏng không được làm hỏng việc giao hàng).
 */
async function check(bot, productId) {
    try {
        const p = db.prepare(`
            SELECT p.id, p.name, p.is_active, COALESCE(p.contact_only, 0) AS contact_only, COALESCE(p.stock_alert_level, 0) AS level, p.supplier_id,
              (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) AS available
            FROM products p WHERE p.id = ?
        `).get(productId);
        if (!p || p.supplier_id) return null; // hàng nguồn sỉ: kho nằm bên nguồn
        const limit = threshold();
        const level = p.available === 0 ? 2 : p.available <= limit ? 1 : 0;

        // Ghi mức mới TRƯỚC khi gửi tin, để hai lần bán cùng lúc không báo trùng
        if (level !== p.level) db.prepare('UPDATE products SET stock_alert_level = ? WHERE id = ?').run(level, p.id);
        if (level <= p.level || !enabled() || !p.is_active || p.contact_only || !bot) return null;

        const name = `${esc(p.name)} (#${p.id})`;
        const text = level === 2
            ? `❗ <b>HẾT HÀNG</b>\n📦 ${name}\nKho đã hết, khách sẽ thấy "hết hàng" cho tới khi bạn nhập thêm.\n➡️ Nhập hàng: trang quản lý → Sản phẩm → Kho`
            : `⚠️ <b>SẮP HẾT HÀNG</b>\n📦 ${name}\nChỉ còn <b>${p.available}</b> trong kho (báo khi còn từ ${limit} trở xuống).\n➡️ Nhập hàng: trang quản lý → Sản phẩm → Kho`;
        await require('./notifyService').notifyTeam(bot, text, { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
        return level === 2 ? 'out' : 'low';
    } catch (err) {
        console.error('Không kiểm tra được kho sắp hết:', err.message);
        return null;
    }
}

module.exports = { check, threshold, enabled, DEFAULT_THRESHOLD };
