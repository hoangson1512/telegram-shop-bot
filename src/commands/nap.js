const paymentService = require('../services/paymentService');
const wallet = require('../services/walletService');
const { formatPrice } = require('../utils/keyboard');

const HELP =
    '💰 <b>NẠP TIỀN VÀO VÍ</b>\n\n' +
    'Cách dùng: /nap [số tiền]\n' +
    'Ví dụ: /nap 50000\n\n' +
    `💡 Nạp từ ${formatPrice(wallet.MIN_TOPUP)} đến ${formatPrice(wallet.MAX_TOPUP)}.\n` +
    'Tiền vào ví dùng để mua hàng, bấm "💰 Trả bằng số dư" là nhận hàng ngay.\n' +
    'Xem số dư: /menu';

module.exports = (bot) => {
    bot.command('nap', async (ctx) => {
        const raw = String((ctx.message && ctx.message.text) || '').split(/\s+/)[1] || '';
        const amount = /^\d{1,12}$/.test(raw.replace(/[.,]/g, '')) ? parseInt(raw.replace(/[.,]/g, ''), 10) : NaN;
        if (!Number.isSafeInteger(amount)) return ctx.replyWithHTML(HELP);
        if (amount < wallet.MIN_TOPUP || amount > wallet.MAX_TOPUP) {
            return ctx.replyWithHTML(`❌ Số tiền nạp phải từ ${formatPrice(wallet.MIN_TOPUP)} đến ${formatPrice(wallet.MAX_TOPUP)}.\n\n` + HELP);
        }

        const topup = wallet.createTopup(ctx.from.id, amount);
        const payment = paymentService.generatePayment(amount, 0, topup.code);
        const qrImage = await paymentService.generateQRImage(amount, topup.code, payment.bank);
        await ctx.replyWithPhoto({ source: qrImage }, {
            caption:
                `💰 <b>NẠP TIỀN VÀO VÍ</b>\n\n` +
                `Quét mã QR phía trên để nạp <b>${formatPrice(amount)}</b>.\n\n` +
                `🏦 Thông tin chuyển khoản\n` +
                `├ Số tiền: <b>${formatPrice(amount)}</b>\n` +
                `└ Nội dung CK: <code>${topup.code}</code>\n\n` +
                `🚫 <b>KHÔNG</b> thay đổi nội dung chuyển khoản\n` +
                `✅ Tiền vào ví <b>tự động</b> sau khoảng 1 phút (cộng đúng số tiền bạn chuyển).\n` +
                `Số dư hiện tại: ${formatPrice(wallet.getBalance(ctx.from.id))}`,
            parse_mode: 'HTML',
        });
    });
};
