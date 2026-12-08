const paymentService = require('../services/paymentService');
const wallet = require('../services/walletService');
const { formatPrice } = require('../utils/keyboard');
const i18n = require('../i18n');
const { Markup } = require('telegraf');

const usdt = require('../services/usdtPayment');
const range = () => ({ min: formatPrice(wallet.MIN_TOPUP), max: formatPrice(wallet.MAX_TOPUP) });

/** Gửi QR nạp ví cho một số tiền (đã kiểm tra trong khoảng cho phép). */
async function sendTopup(ctx, amount) {
    const lang = i18n.langOf(ctx);
    if (!Number.isSafeInteger(amount)) {
        const keyboard = usdt.enabled() ? Markup.inlineKeyboard([[Markup.button.callback(
            (lang === 'zh' ? 'USDT 充值 · ' : 'Nạp USDT · ') + formatPrice(wallet.MIN_TOPUP), 'napusdt_'+wallet.MIN_TOPUP)]]) : {};
        return ctx.replyWithHTML(i18n.t(lang, 'nap_help', range()),keyboard);
    }
    if (amount < wallet.MIN_TOPUP || amount > wallet.MAX_TOPUP) {
        return ctx.replyWithHTML(i18n.t(lang, 'nap_range', range()) + i18n.t(lang, 'nap_help', range()));
    }
    const topup = wallet.createTopup(ctx.from.id, amount);
    const payment = paymentService.generatePayment(amount, 0, topup.code);
    const qrImage = await paymentService.generateQRImage(amount, topup.code, payment.bank);
    await paymentService.sendQRWithInstructions(ctx, { source: qrImage }, {
        caption: i18n.t(lang, 'nap_caption', {
            amount: formatPrice(amount), code: topup.code, bal: formatPrice(wallet.getBalance(ctx.from.id)),
        }),
        parse_mode: 'HTML',
        // Chuyển xong bấm để xem tiền đã vào ví chưa
        ...Markup.inlineKeyboard([
            ...(usdt.enabled() ? [[Markup.button.callback(lang === 'zh' ? 'USDT 充值' : 'Nạp bằng USDT', 'napusdt_'+amount)]] : []),
            [Markup.button.callback(i18n.t(lang, 'btn_check_balance'), 'home_wallet')],
        ]),
    }, 'topup', { amount: formatPrice(amount), code: topup.code }, lang);
}

module.exports = (bot) => {
    bot.action(/^napusdt_(\d+)$/, async ctx => {
        await ctx.answerCbQuery();
        const d = usdt.createDeposit(ctx.from.id, Number(ctx.match[1]));
        const zh = i18n.langOf(ctx) === 'zh';
        if (!d) return ctx.reply(zh ? '无法创建充值单。' : 'Không thể tạo lệnh nạp USDT.');
        const deadline = new Date(d.expires).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
        const amount = usdt.format(d.micro)+' USDT';
        const copyAmount = `<code>${usdt.format(d.micro)}</code> USDT`;
        const copyAddress = `<code>${d.address}</code>`;
        const caption = zh
            ? `💵 充值 ${copyAmount}（钱包入账 ${formatPrice(d.vnd)}）\n充值编号：NAP-USDT-${d.id}\n截止时间（越南）：${deadline}\n\nTRON (TRC20) 收款地址（点击复制）：\n${copyAddress}\n实际到账：${copyAmount}\n扫码获取地址，手续费另付。转账后请提交 TX hash。`
            : `💵 Nạp ${copyAmount} · Cộng ví ${formatPrice(d.vnd)}\nMã nạp: NAP-USDT-${d.id}\nHạn thanh toán (giờ Việt Nam): ${deadline}\n\n📥 Ví nhận TRON (TRC20) (bấm sao chép):\n${copyAddress}\nSố tiền shop cần nhận: ${copyAmount}\nQuét QR lấy địa chỉ, nhập đúng số tiền và trả phí riêng. Chuyển xong, bấm Gửi TX hash.`;
        const note = usdt.topupInstructions(d, zh ? 'zh' : 'vi');
        const keyboard = Markup.inlineKeyboard([[Markup.button.callback(zh?'提交 TX hash':'Gửi TX hash','naphash_'+d.id)]]);
        const fullCaption = [caption, require('../utils/messages').esc(note)].filter(Boolean).join('\n\n');
        if (fullCaption.length <= 1024) {
            return ctx.replyWithPhoto({source:await usdt.qrImage()}, {caption:fullCaption, parse_mode:'HTML', ...keyboard});
        }
        await ctx.replyWithPhoto({source:await usdt.qrImage()}, {caption, parse_mode:'HTML'});
        return ctx.reply(note, keyboard);
    });
    bot.action(/^naphash_(\d+)$/, async ctx => {
        await ctx.answerCbQuery();
        ctx.session ??= {};
        ctx.session.orderHashId = null;
        ctx.session.depositId = Number(ctx.match[1]);
        return ctx.reply(i18n.langOf(ctx)==='zh'?'请粘贴 64 位交易哈希。':'Dán TX hash gồm 64 ký tự của giao dịch nạp.');
    });
    bot.on('text', async (ctx,next) => {
        if (!ctx.session?.depositId || ctx.message.text.startsWith('/')) return next();
        const r = usdt.submitHash(ctx.from.id,ctx.session.depositId,ctx.message.text.trim());
        if (r !== 'invalid') delete ctx.session.depositId;
        const zh = i18n.langOf(ctx)==='zh';
        return ctx.reply(r==='paid' ? (zh?'已入账。':'Lệnh nạp đã được cộng ví.') : r==='invalid' ? (zh?'哈希无效。':'TX hash không hợp lệ.')
            : (zh?'已收到，请等待核对。':'Đã nhận TX hash. Bot chờ giao dịch xác nhận. Khoản không khớp cần shop đối soát.'));
    });
    bot.command('nap', async (ctx) => {
        const raw = String((ctx.message && ctx.message.text) || '').split(/\s+/)[1] || '';
        const amount = /^\d{1,12}$/.test(raw.replace(/[.,]/g, '')) ? parseInt(raw.replace(/[.,]/g, ''), 10) : NaN;
        return sendTopup(ctx, amount);
    });

    // Nút "Nạp X" (ví dụ khi ví chưa đủ để đặt trước)
    bot.action(/^nap_(\d{1,9})$/, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        return sendTopup(ctx, parseInt(ctx.match[1], 10));
    });
};

module.exports.sendTopup = sendTopup;
