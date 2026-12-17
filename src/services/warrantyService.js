/**
 * Bảo hành BÁN TỰ ĐỘNG: khách gửi yêu cầu qua bot, NGƯỜI trong shop (chủ shop/nhân viên) duyệt trên CMS.
 * Bot không bao giờ tự đổi tài khoản.
 *
 * Điều kiện gửi yêu cầu: đơn đã giao, của chính khách, sản phẩm có bảo hành (warranty_days > 0),
 * còn trong hạn, không có yêu cầu đang chờ, còn lượt đổi (số lượng × warranty_max − đã đổi).
 */
const db = require('../database');
const audit = require('./auditService');
const i18n = require('../i18n');

/** Kết quả "không được" kèm mã lỗi để bot dịch sang ngôn ngữ của khách (i18n: wr_err_<code>). */
const no = (code, vars = {}) => ({ ok: false, code, vars, error: i18n.t('vi', 'wr_err_' + code, vars) });
function fail(code, vars = {}) {
    const err = new Error(i18n.t('vi', 'wr_err_' + code, vars));
    err.code = code;
    err.vars = vars;
    return err;
}

const REASONS = {
    login: 'Không đăng nhập được',
    password: 'Sai mật khẩu',
    expired: 'Bị khóa hoặc hết hạn sớm',
    other: 'Khác',
};
const MAX_OPEN_PER_USER = 3;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Nút liên hệ người hỗ trợ (mỗi người một hàng). */
function supportKeyboard(lang = 'vi') {
    const { Markup } = require('telegraf');
    const rows = require('./supportService').buttonRows(lang);
    return rows.length ? Markup.inlineKeyboard(rows) : {};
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
    const counts = db.prepare("SELECT COALESCE(SUM(CASE WHEN status='replaced' THEN replaced_count ELSE 0 END),0) AS exchanged, COALESCE(SUM(CASE WHEN status='refunded' THEN replaced_count ELSE 0 END),0) AS refunded FROM warranty_claims WHERE order_id=?").get(order.id);
    return Math.max(0, (order.quantity - counts.refunded) * Math.max(1, product.warranty_max || 1) - counts.exchanged);
}

/** Kiểm tra khách có gửi yêu cầu bảo hành cho đơn này được không. */
function eligibility(orderId, userId, now = Date.now()) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return no('not_found');
    if (order.user_id !== Number(userId)) return no('not_yours');
    if (order.status !== 'delivered' || !order.delivered_at) return no('not_delivered');
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(order.product_id);
    if (!product || !(product.warranty_days > 0)) return no('no_warranty');
    const deliveredMs = new Date(String(order.delivered_at).replace(' ', 'T') + 'Z').getTime();
    const endMs = deliveredMs + product.warranty_days * 24 * 3600 * 1000;
    if (now > endMs) return no('expired', { days: product.warranty_days });
    if (db.prepare("SELECT 1 FROM warranty_claims WHERE order_id = ? AND status = 'open'").get(order.id)) {
        return no('open');
    }
    const remaining = remainingFor(order, product);
    if (remaining <= 0) return no('used_up');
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
    if (!e.ok) throw fail(e.code, e.vars);
    const open = db.prepare("SELECT COUNT(*) AS c FROM warranty_claims WHERE user_id = ? AND status = 'open'").get(userId).c;
    if (open >= MAX_OPEN_PER_USER) throw fail('too_many');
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

function claimOpen(id, actor) {
    return db.transaction(() => {
        const won = db.prepare("UPDATE warranty_claims SET staff_id=? WHERE id=? AND status='open' AND staff_id IS NULL")
            .run(actor.id,id).changes;
        if (won) audit.log(actor, 'nhan-xu-ly-bao-hanh', { claim_id:id });
        return !!won;
    })();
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
        const refunded = db.prepare("SELECT COALESCE(SUM(replaced_count),0) AS n FROM warranty_claims WHERE order_id=? AND status='refunded'").get(c.order_id).n;
        c.refund_remaining = order ? Math.min(c.remaining,Math.max(0,order.quantity-refunded)) : 0;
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
    if (claim.staff_id && claim.staff_id !== actor?.id && actor?.role !== 'owner')
        throw new Error('Yêu cầu đã có người khác phụ trách.');
    if (claim.status !== 'open') throw new Error('Yêu cầu này đã được xử lý.');
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(claim.order_id);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(claim.product_id);
    const remaining = remainingFor(order, product);
    const n = Number(count);
    if (!Number.isSafeInteger(n) || !(n >= 1 && n <= remaining)) throw new Error(`Số tài khoản đổi phải từ 1 đến tối đa ${remaining}.`);

    let accounts;
    db.transaction(() => {
        const fresh = db.prepare("SELECT status FROM warranty_claims WHERE id = ?").get(claimId);
        if (fresh.status !== 'open') throw new Error('Yêu cầu này đã được xử lý.');
        const stock = db.prepare('SELECT id, data, cost FROM stock WHERE product_id = ? AND is_sold = 0 ORDER BY id LIMIT ?').all(claim.product_id, n);
        if (stock.length < n) throw new Error(`Không đủ hàng trong kho (còn ${stock.length}). Hãy nhập thêm hàng rồi duyệt lại.`);
        const mark = db.prepare('UPDATE stock SET is_sold = 1, sold_to = ?, sold_at = CURRENT_TIMESTAMP, claim_id = ? WHERE id = ?');
        for (const s of stock) mark.run(claim.user_id, claimId, s.id);
        // Chi phí bảo hành = giá nhập của đúng lô các tài khoản đem đổi
        db.prepare(`UPDATE warranty_claims SET status = 'replaced', replaced_count = ?, staff_id = ?, resolved_at = CURRENT_TIMESTAMP,
            unit_cost = ? WHERE id = ?`)
            .run(n, actor && actor.id ? actor.id : null, require('./productService').unitCostOf(stock, claim.product_id), claimId);
        accounts = stock.map((s) => s.data);
    })();
    audit.log(actor, 'duyet-bao-hanh', { claim_id: claimId, order_id: claim.order_id, so_tai_khoan: n });
    await require('./stockAlert').check(bot, claim.product_id); // đổi bảo hành cũng lấy hàng trong kho

    const lang = i18n.langOf(claim.user_id);
    let text = i18n.t(lang, 'wr_replaced_head', { id: claim.order_id, name: esc(i18n.productName(product, lang)) });
    text += require('../utils/messages').itemsBlock(accounts, product, lang, { title: false });
    const guide = i18n.productGuide(product, lang);
    if (guide) text += `\n${i18n.t(lang, 'guide_title')}\n${esc(guide)}`;
    try {
        await bot.telegram.sendMessage(claim.user_id, text, { parse_mode: 'HTML', ...supportKeyboard(lang) });
        return { sent: true };
    } catch (err) {
        return { sent: false, error: err.description || err.message };
    }
}

/**
 * Chủ shop HOÀN TIỀN vào ví thay vì đổi tài khoản (vd. hết hàng để đổi).
 * Số tiền = giá 1 tài khoản của đơn × số tài khoản hoàn (không quá số còn được đổi). Chỉ một lần mỗi yêu cầu.
 */
async function refund(bot, claimId, count, actor) {
    const wallet = require('./walletService');
    const claim = get(claimId);
    if (!claim) throw new Error('Không tìm thấy yêu cầu.');
    if (claim.staff_id && claim.staff_id !== actor?.id && actor?.role !== 'owner')
        throw new Error('Yêu cầu đã có người khác phụ trách.');
    if (claim.status !== 'open') throw new Error('Yêu cầu này đã được xử lý.');
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(claim.order_id);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(claim.product_id) || { warranty_max: 1 };
    const refunded = db.prepare("SELECT COALESCE(SUM(replaced_count),0) AS quantity, COALESCE(SUM(refund_amount),0) AS amount FROM warranty_claims WHERE order_id=? AND status='refunded'").get(order.id);
    const remaining = Math.min(remainingFor(order, product), Math.max(0,order.quantity-refunded.quantity));
    const n = Number(count);
    if (!Number.isSafeInteger(n) || !(n >= 1 && n <= remaining)) throw new Error(`Số tài khoản hoàn tiền phải từ 1 đến tối đa ${remaining}.`);
    const amount = Math.min(order.total_price-refunded.amount, Math.round(order.total_price*(refunded.quantity+n)/order.quantity)-refunded.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Đơn không còn số tiền có thể hoàn.');

    db.transaction(() => {
        const changed = db.prepare(`UPDATE warranty_claims SET status = 'refunded', replaced_count = ?, refund_amount = ?, staff_id = ?,
            resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'`).run(n, amount, actor && actor.id ? actor.id : null, claimId).changes;
        if (!changed) throw new Error('Yêu cầu này đã được xử lý.');
        wallet.credit(claim.user_id, amount, 'refund', { ref: 'warranty:' + claimId, orderId: claim.order_id, note: `Bảo hành #${claimId} (đơn #${claim.order_id})`, actor });
    })();
    audit.log(actor, 'hoan-tien-bao-hanh', { claim_id: claimId, order_id: claim.order_id, so_tien: amount });

    const lang = i18n.langOf(claim.user_id);
    try {
        await bot.telegram.sendMessage(claim.user_id, i18n.t(lang, 'wr_refunded', {
            id: claim.order_id, amount: wallet.vnd(amount), bal: wallet.vnd(wallet.getBalance(claim.user_id)),
        }), { parse_mode: 'HTML', ...supportKeyboard(lang) });
    } catch (e) { /* khách có thể đã chặn bot */ }
    return { amount };
}

/** Người trong shop TỪ CHỐI kèm lý do; khách nhận lý do và nút liên hệ admin. */
async function reject(bot, claimId, response, actor) {
    const claim = get(claimId);
    if (!claim) throw new Error('Không tìm thấy yêu cầu.');
    if (claim.staff_id && claim.staff_id !== actor?.id && actor?.role !== 'owner')
        throw new Error('Yêu cầu đã có người khác phụ trách.');
    if (claim.status !== 'open') throw new Error('Yêu cầu này đã được xử lý.');
    const why = String(response || '').trim().slice(0, 500);
    if (!why) throw new Error('Hãy ghi lý do từ chối để khách hiểu.');
    db.prepare("UPDATE warranty_claims SET status = 'rejected', response = ?, staff_id = ?, resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'")
        .run(why, actor && actor.id ? actor.id : null, claimId);
    audit.log(actor, 'tu-choi-bao-hanh', { claim_id: claimId, order_id: claim.order_id });
    try {
        const lang = i18n.langOf(claim.user_id);
        const whyText = await require('./translateService').forLang(why, lang);
        await bot.telegram.sendMessage(claim.user_id, i18n.t(lang, 'wr_rejected', { id: claim.order_id, why: whyText }), supportKeyboard(lang));
    } catch (e) { /* khách có thể đã chặn bot */ }
}

module.exports = { claimOpen, REASONS, eligibility, eligibleOrders, createClaim, list, get, countOpen, replace, reject, refund, supportKeyboard };
