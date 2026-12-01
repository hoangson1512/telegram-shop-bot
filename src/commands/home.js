/**
 * MENU CHÍNH của bot (thay cho danh sách lệnh):
 *  - Lời chào (chủ shop tự viết trên trang quản lý) + số dư ví của khách.
 *  - Nút bấm: Mua hàng, Ví, Nạp tiền, Đơn hàng, Bảo hành, các nút tùy chỉnh của chủ shop, Hỗ trợ, Ngôn ngữ, Làm mới.
 *  - Menu nhanh luôn nằm ở thanh dưới cùng (bàn phím trả lời).
 * Các lệnh cũ (/product, /nap, /donhang…) vẫn dùng được như trước.
 */
const { Markup } = require('telegraf');
const userService = require('../services/userService');
const wallet = require('../services/walletService');
const menuService = require('../services/menuService');
const messages = require('../utils/messages');
const { formatPrice } = require('../utils/keyboard');
const i18n = require('../i18n');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nameOf = (ctx, user) => (user && user.full_name) || (ctx.from && ctx.from.first_name) || '';
const backRow = (lang) => [Markup.button.callback(i18n.t(lang, 'btn_back_home'), 'home')];

/** Menu nhanh ở thanh dưới cùng. */
function replyKeyboard(lang) {
    return {
        reply_markup: {
            keyboard: [
                [i18n.t(lang, 'kb_buy'), i18n.t(lang, 'kb_wallet')],
                [i18n.t(lang, 'kb_orders'), i18n.t(lang, 'kb_topup')],
                [i18n.t(lang, 'kb_menu'), i18n.t(lang, 'kb_support')],
            ],
            resize_keyboard: true,
            is_persistent: true,
        },
    };
}

/** Nút của menu chính (có nút tùy chỉnh của chủ shop ở giữa). */
function homeKeyboard(lang) {
    const rows = [
        [Markup.button.callback(i18n.t(lang, 'btn_home_buy'), 'buy_again')],
        [Markup.button.callback(i18n.t(lang, 'btn_home_wallet'), 'home_wallet'), Markup.button.callback(i18n.t(lang, 'btn_home_topup'), 'home_topup')],
        [Markup.button.callback(i18n.t(lang, 'btn_home_orders'), 'myorders_0'), Markup.button.callback(i18n.t(lang, 'btn_home_warranty'), 'home_warranty')],
    ];
    rows.push([Markup.button.callback(lang === 'zh' ? '🤝 代理批发价' : '🤝 Giá sỉ cho đại lý', 'home_wholesale')]);
    for (const b of menuService.list({ activeOnly: true })) {
        if (menuService.isWholesaleButton(b)) continue;
        const label = menuService.labelOf(b, lang);
        rows.push([b.kind === 'link' ? Markup.button.url(label, b.url) : Markup.button.callback(label, `mb_${b.id}`)]);
    }
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_home_support'), 'home_support'), Markup.button.callback(i18n.t(lang, 'btn_home_lang'), 'lang_menu')]);
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_home_refresh'), 'home')]);
    return Markup.inlineKeyboard(rows);
}

function previewKeyboard(keyboard, lang) {
    return Markup.inlineKeyboard(keyboard.reply_markup.inline_keyboard.map(row => row.map(button => {
        const action = button.callback_data;
        const details = { home_support: '_support', home_wholesale: '_wholesale' };
        const detail = details[action] || (/^mb_\d+$/.test(action || '') ? '_info' + action.slice(3) : '');
        return Markup.button.callback(button.text, 'testpreview_' + lang + detail);
    })));
}

/** Lời chào + số dư + menu nút bấm. */
function sendHome(ctx, user = null) {
    const lang = i18n.langOf(ctx);
    const u = user || userService.findOrCreate(ctx.from);
    const text = messages.welcome(nameOf(ctx, u), lang) + '\n\n' +
        i18n.t(lang, 'home_balance', { bal: formatPrice(wallet.getBalance(ctx.from.id)) }) + '\n' +
        i18n.t(lang, 'home_choose');
    return ctx.replyWithHTML(text, { disable_web_page_preview: true, ...homeKeyboard(lang) });
}

/** Mở bot / chọn ngôn ngữ: gắn menu nhanh ở thanh dưới, rồi hiện menu chính. */
async function sendStart(ctx, user, lang) {
    try {
        await ctx.replyWithHTML(i18n.t(lang, 'home_kb_hint', { name: esc(nameOf(ctx, user)) }), replyKeyboard(lang));
    } catch (e) { /* không gắn được bàn phím: vẫn hiện menu */ }
    return sendHome(ctx, user);
}

function sendWallet(ctx) {
    const lang = i18n.langOf(ctx);
    const user = userService.findOrCreate(ctx.from);
    return ctx.replyWithHTML(messages.accountInfo(user, lang), Markup.inlineKeyboard([
        [Markup.button.callback(i18n.t(lang, 'btn_home_topup'), 'home_topup')],
        backRow(lang),
    ]));
}

/** Chọn nhanh số tiền nạp (từ mức tối thiểu). */
function sendTopup(ctx) {
    const lang = i18n.langOf(ctx);
    const min = wallet.minTopup();
    const amounts = [...new Set([min, 100000, 200000, 500000, 1000000].filter((a) => a >= min && a <= wallet.MAX_TOPUP))].sort((a, b) => a - b).slice(0, 4);
    const label = (a) => (lang === 'zh' ? i18n.moneyZh(formatPrice(a), true) : formatPrice(a));
    const rows = [];
    for (let i = 0; i < amounts.length; i += 2) rows.push(amounts.slice(i, i + 2).map((a) => Markup.button.callback(label(a), `nap_${a}`)));
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_topup_custom'), 'home_topup_custom')]);
    rows.push(backRow(lang));
    return ctx.replyWithHTML(i18n.t(lang, 'home_topup', { min: formatPrice(min) }), Markup.inlineKeyboard(rows));
}

const range = () => ({ min: formatPrice(wallet.minTopup()), max: formatPrice(wallet.MAX_TOPUP) });
const cancelKb = (lang) => Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_cancel_action'), 'home_topup_cancel')]]);

/** "✍️ Nhập số tiền khác": bot chờ khách gõ số tiền (tin nhắn kế tiếp). */
function askTopupAmount(ctx) {
    const lang = i18n.langOf(ctx);
    ctx.session = ctx.session || {};
    ctx.session.awaitTopup = true;
    return ctx.replyWithHTML(i18n.t(lang, 'topup_ask', range()), cancelKb(lang));
}

/** Đọc số tiền khách gõ: "150000", "150.000", "150,000", "150k", "1tr", "1.5tr". NaN nếu không đọc được. */
function parseAmount(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '').replace(/(đ|vnd|vnđ|d)$/, '');
    let m = s.match(/^(\d+(?:[.,]\d+)?)(k|nghìn|ngàn)$/);
    if (m) return Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
    m = s.match(/^(\d+(?:[.,]\d+)?)(tr|triệu|m)$/);
    if (m) return Math.round(parseFloat(m[1].replace(',', '.')) * 1000000);
    if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return parseInt(s.replace(/[.,]/g, ''), 10);
    if (/^\d{1,12}$/.test(s)) return parseInt(s, 10);
    return NaN;
}

/** Khách đang được hỏi số tiền nạp: xử lý tin nhắn. true = đã xử lý. */
async function handleTopupAmount(ctx, text) {
    if (!ctx.session || !ctx.session.awaitTopup) return false;
    if (text.startsWith('/')) { ctx.session.awaitTopup = false; return false; } // gõ lệnh khác: bỏ chờ
    const lang = i18n.langOf(ctx);
    const amount = parseAmount(text);
    if (!(Number.isSafeInteger(amount) && amount >= wallet.minTopup() && amount <= wallet.MAX_TOPUP)) {
        await ctx.replyWithHTML(i18n.t(lang, 'topup_ask_again', range()), cancelKb(lang));
        return true;
    }
    ctx.session.awaitTopup = false;
    await require('./nap').sendTopup(ctx, amount); // QR đúng số tiền + nội dung NAPxxxxxx
    return true;
}

function sendSupport(ctx, lang = i18n.langOf(ctx), preview = false) {
    const { supportButtons } = require('./support');
    const kb = supportButtons(lang);
    const rows = kb.reply_markup ? kb.reply_markup.inline_keyboard.slice() : [];
    rows.push(backRow(lang));
    const keyboard = Markup.inlineKeyboard(rows);
    return ctx.replyWithHTML((preview ? '🧪 KIỂM THỬ\n\n' : '') + messages.supportFor(lang), { disable_web_page_preview: true, ...(preview ? previewKeyboard(keyboard, lang) : keyboard) });
}

function sendWholesale(ctx, lang = i18n.langOf(ctx), preview = false) {
    const info = menuService.wholesale();
    const rows = [];
    if (info.telegram) rows.push([Markup.button.url('Telegram', 'https://t.me/' + info.telegram.replace(/^@/, ''))]);
    if (info.zalo) rows.push([Markup.button.url('Zalo', info.zalo)]);
    if (!info.telegram && !info.zalo && !info.wechat) rows.push(...require('../services/supportService').buttonRows(lang));
    rows.push(backRow(lang));
    const text = esc(info.content) + (info.wechat ? '\n\nWeChat ID · <code>' + esc(info.wechat) + '</code>' : '');
    const keyboard = Markup.inlineKeyboard(rows);
    return ctx.replyWithHTML((preview ? '🧪 KIỂM THỬ\n\n' : '') + text, { disable_web_page_preview: true, ...(preview ? previewKeyboard(keyboard, lang) : keyboard) });
}

/** Nút thông tin của chủ shop: hiện nội dung. */
function sendInfo(ctx, id, lang = i18n.langOf(ctx), preview = false) {
    const b = menuService.get(id);
    if (!b || !b.active || b.kind !== 'info') return ctx.reply(i18n.t(lang, 'error'));
    return ctx.replyWithHTML(`${preview ? '🧪 KIỂM THỬ\n\n' : ''}<b>${esc(menuService.labelOf(b, lang))}</b>\n\n${esc(menuService.contentOf(b, lang))}`,
        { disable_web_page_preview: true, ...(preview ? previewKeyboard(Markup.inlineKeyboard([backRow(lang)]), lang) : Markup.inlineKeyboard([backRow(lang)])) });
}

/** Các nút ở thanh dưới cùng (cả 2 ngôn ngữ) → việc cần làm. */
function quickAction(text) {
    for (const lang of ['vi', 'zh']) {
        const map = {
            [i18n.t(lang, 'kb_buy')]: 'buy', [i18n.t(lang, 'kb_wallet')]: 'wallet', [i18n.t(lang, 'kb_orders')]: 'orders',
            [i18n.t(lang, 'kb_topup')]: 'topup', [i18n.t(lang, 'kb_menu')]: 'home', [i18n.t(lang, 'kb_support')]: 'support',
        };
        if (map[text]) return map[text];
    }
    return null;
}

async function runQuick(ctx, what) {
    if (what === 'buy') return require('./product').sendProductList(ctx);
    if (what === 'wallet') return sendWallet(ctx);
    if (what === 'orders') return require('./donhang').showList(ctx, 0);
    if (what === 'topup') return sendTopup(ctx);
    if (what === 'support') return sendSupport(ctx);
    return sendHome(ctx);
}

const answer = async (ctx) => { try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ } };

module.exports = (bot) => {
    // Nút ở thanh dưới cùng (đăng ký trước các bộ xử lý tin nhắn khác)
    bot.on('text', async (ctx, next) => {
        const text = String((ctx.message && ctx.message.text) || '').trim();
        const what = quickAction(text);
        if (what) {
            if (ctx.session) { ctx.session.warrantyNote = null; ctx.session.awaitTopup = false; ctx.session.orderHashId = null; }
            return runQuick(ctx, what);
        }
        if (await handleTopupAmount(ctx, text)) return;
        return next();
    });

    bot.action(/^testpreview_(vi|zh)(?:_(support|wholesale|info\d+))?$/, async (ctx) => {
        const lang = ctx.match[1];
        await ctx.answerCbQuery(lang === 'zh' ? '这是测试按钮，不会创建订单。' : 'Đây là nút kiểm thử, không tạo đơn hàng.', { show_alert: !ctx.match[2] });
        if (ctx.match[2] === 'support') return sendSupport(ctx, lang, true);
        if (ctx.match[2] === 'wholesale') return sendWholesale(ctx, lang, true);
        if (ctx.match[2]?.startsWith('info')) return sendInfo(ctx, Number(ctx.match[2].slice(4)), lang, true);
    });

    bot.action('home_topup_custom', async (ctx) => { await answer(ctx); return askTopupAmount(ctx); });
    bot.action('home_topup_cancel', async (ctx) => {
        await answer(ctx);
        if (ctx.session) ctx.session.awaitTopup = false;
        try { await ctx.editMessageReplyMarkup(undefined); } catch (e) { /* bỏ qua */ }
        return ctx.reply(i18n.t(i18n.langOf(ctx), 'action_cancelled'), Markup.inlineKeyboard([backRow(i18n.langOf(ctx))]));
    });

    bot.action('home', async (ctx) => { await answer(ctx); return sendHome(ctx); });
    bot.action('home_wallet', async (ctx) => { await answer(ctx); return sendWallet(ctx); });
    bot.action('home_topup', async (ctx) => { await answer(ctx); return sendTopup(ctx); });
    bot.action('home_wholesale', async (ctx) => { await answer(ctx); return sendWholesale(ctx); });
    bot.action('home_support', async (ctx) => { await answer(ctx); return sendSupport(ctx); });
    bot.action('home_warranty', async (ctx) => { await answer(ctx); return require('../handlers/warranty').showWarranty(ctx); });
    bot.action(/^mb_(\d+)$/, async (ctx) => { await answer(ctx); return sendInfo(ctx, parseInt(ctx.match[1], 10)); });
};

module.exports.sendHome = sendHome;
module.exports.sendStart = sendStart;
module.exports.homeKeyboard = homeKeyboard;
module.exports.replyKeyboard = replyKeyboard;
module.exports.quickAction = quickAction;
module.exports.parseAmount = parseAmount;

module.exports.previewKeyboard = previewKeyboard;
