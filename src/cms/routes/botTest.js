const crypto = require('crypto');
const db = require('../../database');
const config = require('../../config');
const i18n = require('../../i18n');
const messages = require('../../utils/messages');
const products = require('../../services/productService');
const support = require('../../services/supportService');
const { wrap, requireRole } = require('../middleware');

function recipients() {
    const rows = [{ key: 'owner', name: 'Chủ shop', id: config.ADMIN_ID }];
    for (const staff of require('../../services/staffService').list().filter(person => person.active && person.telegram_id)) {
        if (Number(staff.telegram_id) === Number(config.ADMIN_ID)) continue;
        rows.push({ key: 'staff:' + staff.id, name: staff.name || staff.username, id: staff.telegram_id });
    }
    for (const person of support.managementList().filter(person => person.active && person.telegram)) {
        const username = person.telegram.replace(/^@/, '');
        const user = db.prepare('SELECT telegram_id FROM users WHERE lower(ltrim(username, \'@\')) = lower(?)').get(username);
        rows.push({ key: 'support:' + person.id, name: person.name, id: user?.telegram_id, username });
    }
    return rows;
}

function failureText(error) {
    const code = error.response?.error_code || error.code;
    if (code === 403) return 'Người nhận đã chặn bot hoặc chưa cho phép bot nhắn tin. Hãy mở bot và bấm Start.';
    if (code === 400) return 'Telegram từ chối tin thử. Kiểm tra Telegram ID, yêu cầu người nhận bấm Start bot và kiểm tra ảnh sản phẩm nếu có.';
    if (code === 429) return 'Telegram đang giới hạn gửi tin. Vui lòng thử lại sau.';
    return 'Chưa xác nhận được kết quả gửi. Kiểm tra Telegram trước khi gửi lại.';
}

async function sendPreview(bot, recipient, kind, lang, product, reportText) {
    if (kind === 'report') return bot.telegram.sendMessage(recipient.id, reportText, {parse_mode:'HTML'});
    const prefix = lang === 'zh' ? '🧪 测试消息（KIỂM THỬ）\n\n' : '🧪 KIỂM THỬ BOT\n\n';
    const inert = { inline_keyboard: [[{ text: lang === 'zh' ? '测试按钮' : 'Nút kiểm thử', callback_data: 'testpreview_' + lang }]] };
    if (kind === 'menu') {
        const text = prefix + messages.welcome(lang === 'zh' ? '测试用户' : 'Khách kiểm thử', lang) + '\n\n' +
            i18n.t(lang, 'home_balance', { bal: '0đ' }) + '\n' + i18n.t(lang, 'home_choose');
        return bot.telegram.sendMessage(recipient.id, text, {
            parse_mode: 'HTML', disable_web_page_preview: true,
            reply_markup: require('../../commands/home').previewKeyboard(require('../../commands/home').homeKeyboard(lang), lang).reply_markup,
        });
    }
    if (kind === 'product') {
        const text = prefix + require('../../services/restockNotify').textFor(product, 1, lang);
        inert.inline_keyboard[0][0].text = i18n.t(lang, 'btn_buy_now');
        const photo = product.id && require('../../services/productImage').photoInput(product.id);
        const extra = { parse_mode: 'HTML', reply_markup: inert };
        if (photo && text.replace(/<[^>]+>/g, '').length <= 1024) return bot.telegram.sendPhoto(recipient.id, photo, { ...extra, caption: text });
        return bot.telegram.sendMessage(recipient.id, text, extra);
    }
    const text = prefix + (lang === 'zh'
        ? '正在测试客服收信功能。\n这是一条测试消息，没有客户请求需要处理。'
        : 'Kiểm tra nhận tin hỗ trợ.\nĐây là tin thử, không có yêu cầu khách hàng cần xử lý.');
    return bot.telegram.sendMessage(recipient.id, text, { reply_markup: inert });
}

module.exports = function registerBotTest(app, { bot } = {}) {
    const ownerOnly = requireRole('owner');
    const attempts = new Map();
    const render = (req, res, extra = {}, status = 200) => {
        for (const [key, attempt] of attempts) if (attempt.expires < Date.now()) attempts.delete(key);
        const formToken = crypto.randomBytes(24).toString('hex');
        attempts.set(formToken, { session: req.sessionToken, expires: Date.now() + 10 * 60000, state: 'ready' });
        return res.status(status).render('bot-test', {
            title: 'Kiểm thử bot', recipients: recipients(), products: products.getAll(),
            formToken, reportFields: require('../../services/reportService').previewFields, form: {}, result: null, error: null, ...extra,
        });
    };

    app.get('/bot-test', ownerOnly, wrap(async (req, res) => {
        const attempt = attempts.get(req.query.result);
        const result = attempt?.session === req.sessionToken ? attempt.result : null;
        return render(req, res, { result, form: req.query.kind === 'report' ? {kind:'report'} : {} });
    }));

    app.post('/bot-test/send', ownerOnly, wrap(async (req, res) => {
        const input = req.body;
        const attempt = attempts.get(input.form_token);
        if (!attempt || attempt.session !== req.sessionToken || attempt.expires < Date.now()) {
            return render(req, res, { error: 'Phiếu kiểm thử đã hết hạn. Vui lòng gửi từ biểu mẫu mới.', form: input }, 400);
        }
        // Đánh dấu trước khi gọi Telegram để hai lần bấm chỉ gửi một tin.
        if (attempt.state !== 'ready') return res.redirect(303, '/bot-test?result=' + input.form_token);
        let recipient, product, reportText;
        try {
            if (!['menu', 'product', 'support', 'report'].includes(input.kind)) throw new Error('Chọn chức năng cần kiểm thử.');
            if (!['vi', 'zh'].includes(input.lang)) throw new Error('Chọn tiếng Việt hoặc tiếng Trung.');
            recipient = input.recipient === 'custom'
                ? { name: 'Telegram ID nhập tay', id: String(input.telegram_id || '').trim() }
                : recipients().find(person => person.key === input.recipient);
            if (!recipient || !/^[1-9]\d*$/.test(String(recipient.id || '')) || !Number.isSafeInteger(Number(recipient.id))) {
                throw new Error('Người nhận cần Telegram ID hợp lệ. Liên hệ chỉ có @username cần bấm Start bot để xác định ID.');
            }
            recipient.id = Number(recipient.id);
            product = input.product_id ? products.getById(Number(input.product_id)) : {
                name: 'Sản phẩm mẫu', name_zh: '示例商品', price: 30000, price_usdt_zh: 150, stock_count: 5, type: 'Account',
            };
            if (input.kind === 'product' && (!product || !/^\d*$/.test(input.product_id || ''))) throw new Error('Chọn sản phẩm hợp lệ.');
            if (input.kind === 'report') reportText = require('../../services/reportService').buildPreview(input, input.lang);
        } catch (error) {
            return render(req, res, { error: error.message, form: input }, 400);
        }
        attempt.state = 'sending';
        const result = { ok: false, kind: input.kind, lang: input.lang, recipient: recipient.name, id: recipient.id };
        try {
            const sender = bot || req.app.locals.bot;
            if (recipient.username) {
                const chat = await sender.telegram.getChat(recipient.id);
                if (chat.type !== 'private' || String(chat.username || '').toLowerCase() !== recipient.username.toLowerCase()) {
                    throw Object.assign(new Error('Liên hệ đã thay đổi'), { userMessage: 'Liên hệ Telegram đã thay đổi. Hãy nhập đúng Telegram ID nhận thử.' });
                }
            }
            const sent = await sendPreview(sender, recipient, input.kind, input.lang, product, reportText);
            result.ok = true;
            result.message = 'Telegram đã chấp nhận gửi tin kiểm thử.';
            result.messageId = sent?.message_id;
        } catch (error) {
            result.message = error.userMessage || failureText(error);
        }
        attempt.state = 'done';
        attempt.result = result;
        require('../../services/auditService').log(req.user, 'kiem-thu-bot', { loai: input.kind, nguoi_nhan: recipient.id, ngon_ngu: input.lang, thanh_cong: result.ok });
        return res.redirect(303, '/bot-test?result=' + input.form_token);
    }));
};
