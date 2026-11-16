const userService = require('../services/userService');
const messages = require('../utils/messages');

module.exports = (bot) => {
    bot.start(async (ctx) => {
        const user = userService.findOrCreate(ctx.from);

        // Link "Mua ngay" từ kênh: t.me/<bot>?start=buy_<id> → mở thẳng sản phẩm
        const payload = ctx.startPayload || String((ctx.message && ctx.message.text) || '').split(/\s+/)[1] || '';
        const m = /^buy_(\d+)$/.exec(payload);
        if (m) {
            const shown = await require('../handlers/productSelect').showProduct(ctx, parseInt(m[1], 10));
            if (shown) return;
        }

        ctx.replyWithHTML(messages.welcome(user.full_name));
    });
};
