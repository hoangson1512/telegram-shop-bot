/**
 * Bảo hành BÁN TỰ ĐỘNG: khách gửi yêu cầu qua bot, NGƯỜI trong shop (chủ shop/nhân viên) duyệt trên CMS.
 * Bot không bao giờ tự đổi tài khoản.
 *
 * Điều kiện gửi yêu cầu: đơn đã giao, của chính khách, sản phẩm có bảo hành (warranty_days > 0),
 * còn trong hạn, không có yêu cầu đang chờ, còn lượt đổi (số lượng × warranty_max − đã đổi).
 */
const db = require('../database');
const audit = require('./auditService');

const REASONS = {
    login: 'Không đăng nhập được',
    password: 'Sai mật khẩu',
    expired: 'Bị khóa hoặc hết hạn sớm',
    other: 'Khác',
};
const MAX_OPEN_PER_USER = 3;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function supportKeyboard() {
    const { Markup } = require('telegraf');
    const links = require('../utils/messages').supportLinks();
    const row = [];
    if (links.telegram) row.push(Markup.button.url('💬 Liên hệ admin', links.telegram));
    if (links.zalo) row.push(Markup.button.url('💬 Zalo', links.zalo));
    return row.length ? Markup.inlineKeyboard([row]) : {};
}

function get(id) {
    return db.prepare(`
        SELECT c.*, COALESCE(p.name, 'SP #' || c.product_id) AS product_name, o.quantity, o.delivered_at,
          u.full_name AS customer_name, u.username AS customer_username, COALESCE(s.name, s.username) AS staff_name,
          COALESCE(p.warranty_max, 1) AS warranty_max
        FROM warranty_claims c
        LEFT JOIN products p ON p.id = c.product_id
        LEFT JOIN orders o ON o.id = c.order_id
        LEFT JOIN users u ON u.telegram_id = c.user_id
        LEFT JOIN staff s ON s.id = c.staff_id
        WHERE c.id = ?
    `).get(id);
}

/** Số tài khoản còn được đổi của một đơn. */
function remainingFor(order, product) {
    const used = db.prepare('SELECT COALESCE(SUM(replaced_count), 0) AS n FROM warranty_claims WHERE order_id = ?').get(order.id).n;
    return Math.max(0, order.quantity * Math.max(1, product.warranty_max || 1) - used);
}

/** Kiểm tra khách có gửi yêu cầu bảo hành cho đơn này được không. */
function eligibility(orderId, userId, now = Date.now()) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return { ok: false, error: 'Không tìm thấy đơn hàng.' };
    if (order.user_id !== Number(userId)) return { ok: false, error: 'Đây không phải đơn của bạn.' };
    if (order.status !== 'delivered' || !order.delivered_at) return { ok: false, error: 'Đơn này chưa được giao nên chưa bảo hành được.' };
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(order.product_id);
    if (!product || !(product.warranty_days > 0)) return { ok: false, error: 'Sản phẩm này không có bảo hành.' };
    const deliveredMs = new Date(String(order.delivered_at).replace(' ', 'T') + 'Z').getTime();
    const endMs = deliveredMs + product.warranty_days * 24 * 3600 * 1000;
    if (now > endMs) return { ok: false, error: `Đơn đã hết hạn bảo hành (${product.warranty_days} ngày kể từ lúc giao).` };
    if (db.prepare("SELECT 1 FROM warranty_claims WHERE order_id = ? AND status = 'open'").get(order.id)) {
        return { ok: false, error: 'Đơn này đã có yêu cầu bảo hành đang chờ xử lý. Shop sẽ phản hồi sớm.' };
    }
    const remaining = remainingFor(order, product);
    if (remaining <= 0) return { ok: false, error: 'Đơn này đã hết lượt đổi bảo hành.' };
    return { ok: true, order, product, remaining, daysLeft: Math.ceil((endMs - now) / (24 * 3600 * 1000)) };
}

/** Các đơn còn bảo hành được của khách (cho lệnh /baohanh). */
function eligibleOrders(userId, now = Date.now()) {
    const rows = db.prepare(`
        SELECT o.id FROM orders o JOIN products p ON p.id = o.product_id
        WHERE o.user_id = ? AND o.status = 'delivered' AND COALESCE(p.warranty_days, 0) > 0
        ORDER BY o.id DESC LIMIT 30
    `).all(userId);
    return rows.map((r) => eligibility(r.id, userId, now)).filter((e) => e.ok).slice(0, 10);
}

/** Khách tạo yêu cầu. Bot KHÔNG đổi hàng; chỉ báo cho chủ shop và nhân viên. */
async function createClaim(bot, { orderId, userId, reason, note = '' }) {
    if (!REASONS[reason]) throw new Error('Lý do không hợp lệ.');
    const e = eligibility(orderId, userId);
    if (!e.ok) throw new Error(e.error);
    const open = db.prepare("SELECT COUNT(*) AS c FROM warranty_claims WHERE user_id = ? AND status = 'open'").get(userId).c;
    if (open >= MAX_OPEN_PER_USER) throw new Error('Bạn đang có nhiều yêu cầu bảo hành chờ xử lý. Vui lòng đợi shop phản hồi.');
    const text = String(note || '').trim().slice(0, 500) || null;
    const id = db.prepare('INSERT INTO warranty_claims (order_id, user_id, product_id, reason, note) VALUES (?, ?, ?, ?, ?)')
        .run(e.order.id, userId, e.product.id, reason, text).lastInsertRowid;
    audit.log({ id: null, username: 'khach:' + userId }, 'yeu-cau-bao-hanh', { claim_id: id, order_id: e.order.id, reason });

    const user = db.prepare('SELECT full_name, username FROM users WHERE telegram_id = ?').get(userId) || {};
    await require('./notifyService').notifyTeam(bot,
        `🛠 <b>YÊU CẦU BẢO HÀNH #${id}</b>\n` +
        `📦 Đơn #${e.order.id} · ${esc(e.product.name)} × ${e.order.quantity}\n` +
        `👤 ${esc(user.full_name || 'Khách')} (<code>${userId}</code>)${user.username ? ' @' + esc(user.username) : ''}\n` +
        `❓ Lý do: ${esc(REASONS[reason])}${text ? '\n📝 ' + esc(text) : ''}\n\n` +
        `➡️ Duyệt trên trang quản lý → Bảo hành`,
        { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
    return get(id);
}

function list({ status = 'open', page = 1, pageSize = 25 } = {}) {
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 200);
    const pg = Math.max(parseInt(page, 10) || 1, 1);
    const where = status && status !== 'all' ? 'WHERE c.status = ?' : '';
    const params = where ? [status] : [];
    const total = db.prepare(`SELECT COUNT(*) AS c FROM warranty_claims c ${where}`).get(...params).c;
    const ids = db.prepare(`SELECT c.id FROM warranty_claims c ${where} ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(...params, size, (pg - 1) * size);
    const rows = ids.map((r) => {
        const c = get(r.id);
        const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(c.order_id);
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(c.product_id) || { warranty_max: 1 };
        c.remaining = order ? remainingFor(order, product) : 0;
        c.stock_available = db.prepare('SELECT COUNT(*) AS n FROM stock WHERE product_id = ? AND is_sold = 0').get(c.product_id).n;
        return c;
    });
    return { rows, total, page: pg, pageSize: size };
}

const countOpen = () => db.prepare("SELECT COUNT(*) AS c FROM warranty_claims WHERE status = 'open'").get().c;

/**
 * Người trong shop DUYỆT đổi `count` tài khoản mới từ kho cùng sản phẩm và gửi cho khách.
 * Trả về { sent } ; ném lỗi tiếng Việt nếu không đổi được (yêu cầu vẫn giữ trạng thái chờ).
 */
async function replace(bot, claimId, count, actor) {
    const claim = get(claimId);
    if (!claim) throw new Error('Không tìm thấy yêu cầu.');
    if (claim.status !== 'open') throw new Error('Yêu cầu này đã được xử lý.');
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(claim.order_id);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(claim.product_id);
    const remaining = remainingFor(order, product);
    const n = parseInt(count, 10);
    if (!(n >= 1 && n <= remaining)) throw new Error(`Số tài khoản đổi phải từ 1 đến tối đa ${remaining}.`);

    let accounts;
    db.transaction(() => {
        const fresh = db.prepare("SELECT status FROM warranty_claims WHERE id = ?").get(claimId);
        if (fresh.status !== 'open') throw new Error('Yêu cầu này đã được xử lý.');
        const stock = db.prepare('SELECT id, data FROM stock WHERE product_id = ? AND is_sold = 0 ORDER BY id LIMIT ?').all(claim.product_id, n);
        if (stock.length < n) throw new Error(`Không đủ hàng trong kho (còn ${stock.length}). Hãy nhập thêm hàng rồi duyệt lại.`);
        const mark = db.prepare('UPDATE stock SET is_sold = 1, sold_to = ?, sold_at = CURRENT_TIMESTAMP, claim_id = ? WHERE id = ?');
        for (const s of stock) mark.run(claim.user_id, claimId, s.id);
        db.prepare("UPDATE warranty_claims SET status = 'replaced', replaced_count = ?, staff_id = ?, resolved_at = CURRENT_TIMESTAMP WHERE id = ?")
            .run(n, actor && actor.id ? actor.id : null, claimId);
        accounts = stock.map((s) => s.data);
    })();
    audit.log(actor, 'duyet-bao-hanh', { claim_id: claimId, order_id: claim.order_id, so_tai_khoan: n });

    let text = `🛠 <b>Bảo hành đơn #${claim.order_id} đã được duyệt</b>\n📦 ${esc(product.name)}\n\n🔑 <b>Tài khoản mới:</b>\n`;
    accounts.forEach((a, i) => { text += `${i + 1})\n<code>${esc(a)}</code>\n`; });
    if (product.guide) text += `\n📖 <b>Hướng dẫn sử dụng:</b>\n${esc(product.guide)}`;
    try {
        await bot.telegram.sendMessage(claim.user_id, text, { parse_mode: 'HTML', ...supportKeyboard() });
        return { sent: true };
    } catch (err) {
        return { sent: false, error: err.description || err.message };
    }
}

/** Người trong shop TỪ CHỐI kèm lý do; khách nhận lý do và nút liên hệ admin. */
async function reject(bot, claimId, response, actor) {
    const claim = get(claimId);
    if (!claim) throw new Error('Không tìm thấy yêu cầu.');
    if (claim.status !== 'open') throw new Error('Yêu cầu này đã được xử lý.');
    const why = String(response || '').trim().slice(0, 500);
    if (!why) throw new Error('Hãy ghi lý do từ chối để khách hiểu.');
    db.prepare("UPDATE warranty_claims SET status = 'rejected', response = ?, staff_id = ?, resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'")
        .run(why, actor && actor.id ? actor.id : null, claimId);
    audit.log(actor, 'tu-choi-bao-hanh', { claim_id: claimId, order_id: claim.order_id });
    try {
        await bot.telegram.sendMessage(claim.user_id,
            `❌ Yêu cầu bảo hành đơn #${claim.order_id} chưa được chấp nhận.\nLý do: ${why}\n\nNếu cần trao đổi thêm, bạn liên hệ admin nhé.`,
            supportKeyboard());
    } catch (e) { /* khách có thể đã chặn bot */ }
}

module.exports = { REASONS, eligibility, eligibleOrders, createClaim, list, get, countOpen, replace, reject, supportKeyboard };
