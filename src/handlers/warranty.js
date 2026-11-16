/**
 * Bảo hành trên Telegram (phía khách): nút "Báo lỗi / Bảo hành" trong tin giao hàng, lệnh /baohanh,
 * chọn lý do (Khác → gõ mô tả). Luôn có nút liên hệ admin. Shop DUYỆT trên trang quản lý.
 */
const { Markup } = require('telegraf');
const warranty = require('../services/warrantyService');

const contactRow = () => {
    const kb = warranty.supportKeyboard();
    return kb.reply_markup ? kb.reply_markup.inline_keyboard[0] : [];
};

const withContact = (rows) => {
    const c = contactRow();
    return Markup.inlineKeyboard(c.length ? [...rows, c] : rows);
};

async function askReason(ctx, orderId) {
    const e = warranty.eligibility(orderId, ctx.from.id);
    if (!e.ok) return ctx.reply('⚠️ ' + e.error, withContact([]));
    const rows = Object.entries(warranty.REASONS).map(([key, label]) => [Markup.button.callback(label, `wrr_${orderId}_${key}`)]);
    return ctx.reply(
        `🛠 Bảo hành đơn #${orderId} · ${e.product.name}\n` +
        `Còn ${e.daysLeft} ngày bảo hành. Bạn gặp lỗi gì?\n\n` +
        'Shop sẽ kiểm tra và phản hồi. Cần gấp thì bấm liên hệ admin bên dưới.',
        withContact(rows)
    );
}

async function submit(ctx, orderId, reason, note) {
    try {
        const c = await warranty.createClaim(ctx.telegram ? { telegram: ctx.telegram } : ctx, { orderId, userId: ctx.from.id, reason, note });
        await ctx.reply(
            `✅ Đã gửi yêu cầu bảo hành #${c.id} cho đơn #${orderId}.\nShop sẽ kiểm tra và gửi tài khoản mới hoặc phản hồi cho bạn sớm nhất.`,
            withContact([])
        );
    } catch (err) {
        await ctx.reply('⚠️ ' + err.message, withContact([]));
    }
}

module.exports = (bot) => {
    bot.command('baohanh', async (ctx) => {
        const list = warranty.eligibleOrders(ctx.from.id);
        if (!list.length) {
            return ctx.reply('Bạn chưa có đơn nào còn hạn bảo hành. Cần hỗ trợ thì liên hệ admin nhé.', withContact([]));
        }
        const rows = list.map((e) => [Markup.button.callback(`🛠 Đơn #${e.order.id} · ${e.product.name} (còn ${e.daysLeft} ngày)`, `wr_${e.order.id}`)]);
        return ctx.reply('Chọn đơn cần bảo hành:', withContact(rows));
    });

    bot.action(/^wr_(\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        await askReason(ctx, parseInt(ctx.match[1], 10));
    });

    bot.action(/^wrr_(\d+)_([a-z]+)$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        const orderId = parseInt(ctx.match[1], 10);
        const reason = ctx.match[2];
        if (reason === 'other') {
            const e = warranty.eligibility(orderId, ctx.from.id);
            if (!e.ok) return ctx.reply('⚠️ ' + e.error, withContact([]));
            ctx.session = ctx.session || {};
            ctx.session.warrantyNote = { orderId };
            return ctx.reply('✍️ Hãy gõ mô tả lỗi trong MỘT tin nhắn (ví dụ: báo sai mật khẩu, bị đăng xuất...).');
        }
        await submit(ctx, orderId, reason, '');
    });

    // Tin nhắn mô tả cho lý do "Khác"
    bot.on('text', async (ctx, next) => {
        const pending = ctx.session && ctx.session.warrantyNote;
        if (!pending) return next();
        const text = String((ctx.message && ctx.message.text) || '');
        if (text.startsWith('/')) { ctx.session.warrantyNote = null; return next(); } // khách gõ lệnh khác: bỏ qua
        ctx.session.warrantyNote = null;
        await submit(ctx, pending.orderId, 'other', text);
    });
};
