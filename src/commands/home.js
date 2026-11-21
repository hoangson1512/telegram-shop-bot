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
    for (const b of menuService.list({ activeOnly: true })) {
        const label = menuService.labelOf(b, lang);
        rows.push([b.kind === 'link' ? Markup.button.url(label, b.url) : Markup.button.callback(label, `mb_${b.id}`)]);
    }
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_home_support'), 'home_support'), Markup.button.callback(i18n.t(lang, 'btn_home_lang'), 'lang_menu')]);
    rows.push([Markup.button.callback(i18n.t(lang, 'btn_home_refresh'), 'home')]);
    return Markup.inlineKeyboard(rows);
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
    rows.push(backRow(lang));
    return ctx.replyWithHTML(i18n.t(lang, 'home_topup', { min: formatPrice(min) }), Markup.inlineKeyboard(rows));
}

function sendSupport(ctx) {
    const lang = i18n.langOf(ctx);
    const { supportButtons } = require('./support');
    const kb = supportButtons();
    const rows = kb.reply_markup ? kb.reply_markup.inline_keyboard.slice() : [];
    rows.push(backRow(lang));
    return ctx.replyWithHTML(messages.supportFor(lang), { disable_web_page_preview: true, ...Markup.inlineKeyboard(rows) });
}

/** Nút thông tin của chủ shop: hiện nội dung. */
function sendInfo(ctx, id) {
    const lang = i18n.langOf(ctx);
    const b = menuService.get(id);
    if (!b || !b.active || b.kind !== 'info') return ctx.reply(i18n.t(lang, 'error'));
    return ctx.replyWithHTML(`<b>${esc(menuService.labelOf(b, lang))}</b>\n\n${esc(menuService.contentOf(b, lang))}`,
        { disable_web_page_preview: true, ...Markup.inlineKeyboard([backRow(lang)]) });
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
        const what = quickAction(String((ctx.message && ctx.message.text) || '').trim());
        if (!what) return next();
        if (ctx.session) ctx.session.warrantyNote = null;
        return runQuick(ctx, what);
    });

    bot.action('home', async (ctx) => { await answer(ctx); return sendHome(ctx); });
    bot.action('home_wallet', async (ctx) => { await answer(ctx); return sendWallet(ctx); });
    bot.action('home_topup', async (ctx) => { await answer(ctx); return sendTopup(ctx); });
    bot.action('home_support', async (ctx) => { await answer(ctx); return sendSupport(ctx); });
    bot.action('home_warranty', async (ctx) => { await answer(ctx); return require('../handlers/warranty').showWarranty(ctx); });
    bot.action(/^mb_(\d+)$/, async (ctx) => { await answer(ctx); return sendInfo(ctx, parseInt(ctx.match[1], 10)); });
};

module.exports.sendHome = sendHome;
module.exports.sendStart = sendStart;
module.exports.homeKeyboard = homeKeyboard;
module.exports.replyKeyboard = replyKeyboard;
module.exports.quickAction = quickAction;
