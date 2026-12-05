/**
 * Báo cáo bán hàng qua Telegram cho CHỦ SHOP (ID admin + tài khoản chủ shop có ID Telegram).
 * Nhân viên không nhận vì có doanh thu (giống trang quản lý: nhân viên không xem doanh thu).
 *
 * - Gửi tự động vào các giờ đặt trong CMS (mặc định 21h; ví dụ "12,21" = trưa và tối).
 *   Mỗi báo cáo tính từ lần gửi trước tới lúc gửi (lần đầu trong ngày: từ 0h).
 * - Lệnh /baocao (chủ shop): xem báo cáo từ 0h hôm nay tới giờ.
 * Cài đặt: daily_report ('1' bật, mặc định bật), daily_report_hours, report_last_at, report_last_slot.
 */
const db = require('../database');
const config = require('../config');
const settings = require('./settingsService');

const DEFAULT_HOURS = '21';
const MAX_DETAIL = 25;
const pad = (x) => String(x).padStart(2, '0');
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toUtc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const fromUtc = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
const show = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/** "8, 21" → [8, 21]. Ném lỗi tiếng Việt nếu sai. */
function parseHours(raw) {
    const parts = String(raw || '').split(/[,\s]+/).filter(Boolean);
    if (!parts.length || parts.length > 4) throw new Error('Giờ gửi báo cáo: nhập 1 đến 4 giờ, cách nhau dấu phẩy (ví dụ 21 hoặc 12,21).');
    const hours = parts.map((p) => (/^\d{1,2}$/.test(p) ? parseInt(p, 10) : NaN));
    if (hours.some((h) => !(h >= 0 && h <= 23))) throw new Error('Giờ gửi báo cáo phải từ 0 đến 23 (ví dụ 21 hoặc 12,21).');
    return [...new Set(hours)].sort((a, b) => a - b);
}

function hours() {
    try { return parseHours(settings.get('daily_report_hours', DEFAULT_HOURS)); } catch (e) { return [21]; }
}

const enabled = () => settings.get('daily_report', '1') !== '0';

/** ID Telegram của chủ shop: ID admin + các tài khoản chủ shop đang hoạt động có ID Telegram. */
function ownerIds() {
    const owners = db.prepare("SELECT telegram_id FROM staff WHERE role = 'owner' AND active = 1 AND telegram_id IS NOT NULL").all()
        .map((r) => Number(r.telegram_id));
    return [...new Set([Number(config.ADMIN_ID), ...owners])].filter((id) => Number.isSafeInteger(id) && id > 0);
}

/** Dòng lợi nhuận (lãi = doanh thu − giá vốn − đổi bảo hành), nhắc nếu có đơn chưa nhập giá vốn. */
function profitLine(since, until) {
    const p = require('./profitService').summary(since, until);
    let line = `📈 Lợi nhuận: <b>${vnd(p.profit)}</b> (giá vốn ${vnd(p.cost)}${p.warrantyCost ? `, đổi bảo hành ${vnd(p.warrantyCost)}` : ''})\n`;
    if (p.missingCost) line += `   ⚠️ ${p.missingCost} đơn chưa nhập giá vốn nên chưa tính lãi\n`;
    return line;
}

/** Nội dung báo cáo cho khoảng [since, until) (giờ máy). */
function build(since, until) {
    const a = toUtc(since), b = toUtc(until);
    const orders = db.prepare(`
        SELECT o.id, o.user_id, o.quantity, o.total_price, o.delivered_at, o.product_id,
          COALESCE(p.name, 'SP #' || o.product_id) AS product_name, u.full_name, u.username
        FROM orders o LEFT JOIN products p ON p.id = o.product_id LEFT JOIN users u ON u.telegram_id = o.user_id
        WHERE o.status = 'delivered' AND o.delivered_at >= ? AND o.delivered_at < ?
        ORDER BY o.delivered_at, o.id
    `).all(a, b);
    const revenue = orders.reduce((s, o) => s + o.total_price, 0);
    const buyers = new Set(orders.map((o) => o.user_id)).size;
    const topup = db.prepare(`
        SELECT COUNT(*) AS c, COALESCE(SUM(amount), 0) AS total FROM wallet_transactions
        WHERE type = 'topup' AND created_at >= ? AND created_at < ?
    `).get(a, b);
    const pending = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status = 'pending'").get().c;
    const activity = require('./statsService').startSummary(since, until);

    const byProduct = new Map();
    for (const o of orders) {
        const x = byProduct.get(o.product_id) || { name: o.product_name, qty: 0, revenue: 0 };
        x.qty += o.quantity; x.revenue += o.total_price;
        byProduct.set(o.product_id, x);
    }
    const top = [...byProduct.values()].sort((x, y) => y.revenue - x.revenue).slice(0, 5);

    let text =
        `📊 <b>BÁO CÁO BÁN HÀNG</b> — ${esc(config.SHOP_NAME || 'Shop')}\n` +
        `🕐 Từ ${show(since)} đến ${show(until)}\n\n` +
        `✅ Đơn đã giao: <b>${orders.length}</b>\n` +
        `💰 Doanh thu: <b>${vnd(revenue)}</b>\n` +
        profitLine(since, until) +
        `👥 Khách mua: ${buyers}\n` +
        `💳 Nạp ví: ${topup.c} lần · ${vnd(topup.total)}\n` +
        `⏳ Đơn đang chờ thanh toán: ${pending}\n` +
        `\n🚀 <b>Hoạt động bot</b> (cùng khoảng thời gian báo cáo)\n` +
        `• Lượt Start: <b>${activity.starts}</b>\n` +
        `• Khách Start duy nhất: <b>${activity.uniqueUsers}</b>\n` +
        `• Khách mới: <b>${activity.newUsers}</b>\n`;

    if (!orders.length) {
        text += `\nChưa có đơn nào trong khoảng này.\n`;
    } else {
        text += `\n🏆 <b>Bán chạy</b>\n` + top.map((p) => `• ${esc(p.name)} × ${p.qty} — ${vnd(p.revenue)}`).join('\n') + '\n';
        text += `\n🧾 <b>Chi tiết đơn</b> (ID khách để tra trên trang quản lý)\n`;
        for (const o of orders.slice(0, MAX_DETAIL)) {
            const t = fromUtc(o.delivered_at);
            const who = o.username ? '@' + esc(o.username) : esc(o.full_name || 'Khách');
            text += `#${o.id} · ${pad(t.getHours())}:${pad(t.getMinutes())} · <code>${o.user_id}</code> ${who} · ${esc(o.product_name)} × ${o.quantity} — ${vnd(o.total_price)}\n`;
        }
        if (orders.length > MAX_DETAIL) text += `… và ${orders.length - MAX_DETAIL} đơn khác (xem trang quản lý → Đơn hàng)\n`;
    }

    const low = require('./statsService').today(until).lowStock;
    if (low.length) {
        text += `\n⚠️ <b>Sắp hết hàng</b> (còn ≤ ${require('./stockAlert').threshold()})\n` +
            low.map((p) => `• ${esc(p.name)}: còn ${p.available}`).join('\n') + '\n';
    }
    return text.length > 4000 ? text.slice(0, 3990) + '\n…' : text;
}

async function sendTo(bot, ids, text) {
    for (const id of ids) {
        try {
            await bot.telegram.sendMessage(id, text, { parse_mode: 'HTML' });
        } catch (err) {
            console.error(`Không gửi được báo cáo cho ${id}:`, err.message);
        }
    }
}

/** Báo cáo từ 0h hôm nay tới giờ, gửi cho chủ shop (nút "Gửi thử" trên CMS). Không đổi mốc lần gửi trước. */
async function sendNow(bot, now = new Date()) {
    await sendTo(bot, ownerIds(), build(dayStart(now), now));
}

/**
 * Chạy mỗi phút: tới giờ đặt sẵn mà giờ đó chưa gửi thì gửi. Trả về true nếu vừa gửi.
 * Bot tắt đúng giờ gửi thì bỏ qua giờ đó; báo cáo sau vẫn tính từ lần gửi trước (tối đa 36 tiếng).
 */
async function tick(bot, now = new Date()) {
    if (!enabled() || !hours().includes(now.getHours())) return false;
    const slot = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}`;
    if (settings.get('report_last_slot', '') === slot) return false;

    const lastRaw = settings.get('report_last_at', '');
    const last = lastRaw ? fromUtc(lastRaw) : null;
    const since = last && now - last > 0 && now - last < 36 * 3600 * 1000 ? last : dayStart(now);
    // Ghi mốc TRƯỚC khi gửi để không gửi lặp nếu có lỗi giữa chừng
    settings.set('report_last_slot', slot);
    settings.set('report_last_at', toUtc(now));
    await sendTo(bot, ownerIds(), build(since, now));
    return true;
}

/** Lệnh /baocao cho chủ shop. */
function register(bot) {
    bot.command('baocao', async (ctx) => {
        if (!ctx.from || !ownerIds().includes(ctx.from.id)) return ctx.reply('⛔ Bạn không có quyền sử dụng lệnh này.');
        const now = new Date();
        return ctx.replyWithHTML(build(dayStart(now), now));
    });
}

function start(bot) {
    const run = () => tick(bot).catch((err) => console.error('📊 Lỗi gửi báo cáo:', err.message));
    setInterval(run, 60 * 1000);
    console.log(`📊 Báo cáo bán hàng qua Telegram: ${enabled() ? 'bật, lúc ' + hours().map((h) => h + 'h').join(', ') : 'tắt'}.`);
}

const previewFields = [
    ['orders','Đơn đã giao',3], ['revenue','Doanh thu (đ)',240000], ['cost','Giá vốn (đ)',180000],
    ['buyers','Khách mua',2], ['topups','Số lần nạp ví',1], ['topupAmount','Tổng nạp ví (đ)',50000],
    ['pending','Đơn chờ thanh toán',1], ['starts','Lượt Start',12], ['uniqueUsers','Khách Start duy nhất',8], ['newUsers','Khách mới',3],
];

/** Chỉ dựng nội dung từ số tự nhập, không tạo đơn hay ghi bất kỳ dữ liệu kinh doanh nào. */
function buildPreview(input = {}, lang = 'vi', now = new Date()) {
    const data = {};
    for (const [key, label, fallback] of previewFields) {
        const raw = String(input['report_' + key] ?? fallback).trim();
        const limit = ['revenue','cost','topupAmount'].includes(key) ? 1000000000000 : 1000000;
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > limit) throw new Error(label + ': nhập số nguyên không âm, tối đa ' + limit + '.');
        data[key] = Number(raw);
    }
    if (data.uniqueUsers > data.starts) throw new Error('Khách Start duy nhất không được lớn hơn lượt Start.');
    if (data.buyers > data.orders) throw new Error('Khách mua không được lớn hơn số đơn đã giao.');
    const date = now.toLocaleDateString('vi-VN', {timeZone:'Asia/Ho_Chi_Minh'});
    if (lang === 'zh') return `📊 <b>销售报告</b> — ${esc(config.SHOP_NAME || 'Shop')}\n日期：${date}（越南时间）\n\n` +
        `✅ 已交付订单：<b>${data.orders}</b>\n💰 营业额：<b>${vnd(data.revenue)}</b>\n📈 利润：<b>${vnd(data.revenue-data.cost)}</b>（成本 ${vnd(data.cost)}）\n` +
        `👥 买家：${data.buyers}\n💳 钱包充值：${data.topups} 次 · ${vnd(data.topupAmount)}\n⏳ 待付款订单：${data.pending}\n\n🚀 <b>机器人活动</b>\n` +
        `• Start 次数：<b>${data.starts}</b>\n• Start 独立用户：<b>${data.uniqueUsers}</b>\n• 新客户：<b>${data.newUsers}</b>`;
    return `📊 <b>BÁO CÁO BÁN HÀNG</b> — ${esc(config.SHOP_NAME || 'Shop')}\nNgày: ${date} (giờ Việt Nam)\n\n` +
        `✅ Đơn đã giao: <b>${data.orders}</b>\n💰 Doanh thu: <b>${vnd(data.revenue)}</b>\n📈 Lợi nhuận: <b>${vnd(data.revenue-data.cost)}</b> (giá vốn ${vnd(data.cost)})\n` +
        `👥 Khách mua: ${data.buyers}\n💳 Nạp ví: ${data.topups} lần · ${vnd(data.topupAmount)}\n⏳ Đơn đang chờ thanh toán: ${data.pending}\n\n🚀 <b>Hoạt động bot</b>\n` +
        `• Lượt Start: <b>${data.starts}</b>\n• Khách Start duy nhất: <b>${data.uniqueUsers}</b>\n• Khách mới: <b>${data.newUsers}</b>`;
}

module.exports = { build, buildPreview, previewFields, tick, sendNow, register, start, parseHours, hours, enabled, ownerIds, DEFAULT_HOURS };
