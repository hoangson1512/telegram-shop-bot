/**
 * Trang "Menu bot" (chỉ chủ shop): lời chào khi khách mở bot + nút tùy chỉnh trên menu
 * (nút thông tin: "Cách đăng nhập nick", "Lưu ý trước khi mua"…; nút link: video, nhóm, chat hỗ trợ).
 */
const menuService = require('../../services/menuService');
const settings = require('../../services/settingsService');
const config = require('../../config');
const { wrap, requireRole } = require('../middleware');

const MESSAGES = {
    welcome_saved: 'Đã lưu lời chào. Khách bấm /start hoặc "🔄 Làm mới menu" là thấy ngay.',
    wholesale_saved: 'Đã lưu nội dung và liên hệ giá sỉ.',
    added: 'Đã thêm nút. Khách bấm "🔄 Làm mới menu" là thấy.',
    saved: 'Đã lưu nút.',
    deleted: 'Đã xóa nút.',
    support_added: 'Đã thêm người hỗ trợ. Khách bấm "💬 Hỗ trợ" là thấy.',
    support_saved: 'Đã lưu người hỗ trợ.',
    support_deleted: 'Đã xóa người hỗ trợ.',
};
const supportService = require('../../services/supportService');

function menuOverview() {
    const targets = {
        buy_again: '/products', home_wallet: '/customers', home_topup: '/settings',
        myorders_0: '/orders', home_warranty: '/warranty', home_wholesale: '#gia-si',
        home_support: '#ho-tro', lang_menu: '/settings', home: '#loi-chao',
    };
    const builtIns = require('../../commands/home').homeKeyboard('vi').reply_markup.inline_keyboard.flat()
        .filter(button => Object.hasOwn(targets, button.callback_data))
        .map(button => ({ label: button.text, kind: 'Có sẵn', status: 'Đang hiện', target: targets[button.callback_data] }));
    const custom = menuService.list();
    return builtIns.concat(custom.map(button => ({
        label: button.label, kind: button.kind === 'link' ? 'Mở liên kết' : 'Hiện nội dung',
        status: menuService.isWholesaleButton(button) ? 'Trùng nút giá sỉ · đã ẩn' : (button.active ? 'Đang hiện' : 'Đã tắt'),
        target: '#menu-button-' + button.id,
    })));
}

module.exports = function registerBotMenu(app) {
    const ownerOnly = requireRole('owner');

    const render = (req, res, status = 200, extra = {}) => res.status(status).render('bot-menu', {
        title: 'Menu bot',
        menuItems: menuOverview(),
        wholesale: menuService.wholesale(),
        buttons: menuService.list(),
        max: menuService.MAX_BUTTONS,
        welcome: settings.get('welcome_text', ''),
        welcomeZh: settings.get('welcome_text_zh', ''),
        welcomeZhAuto: settings.get('welcome_text_zh_auto_src', '') === settings.get('welcome_text', '') ? settings.get('welcome_text_zh_auto', '') : '',
        defaultWelcome: require('../../i18n').t('vi', 'welcome', { name: '{name}', shop: config.SHOP_NAME }).replace(/<\/?b>/g, ''),
        form: {},
        supportForm: {},
        supports: supportService.managementList(),
        supportMax: supportService.MAX,
        legacySupport: { telegram: config.SUPPORT_CONTACT, zalo: config.ZALO_URL },
        error: null,
        flash: MESSAGES[req.query.msg] ? { type: 'ok', text: MESSAGES[req.query.msg] } : null,
        ...extra,
    });

    app.get('/bot-menu', ownerOnly, wrap(async (req, res) => render(req, res)));

    app.post('/bot-menu/support-owner', ownerOnly, wrap(async (req, res) => {
        try {
            supportService.saveOwner(req.body, req.user);
            res.redirect(302, '/bot-menu?msg=support_saved#ho-tro');
        } catch (err) {
            render(req, res, 400, { error: err.message });
        }
    }));

    app.post('/bot-menu/wholesale', ownerOnly, wrap(async (req, res) => {
        try {
            menuService.saveWholesale(req.body, req.user);
            res.redirect(302, '/bot-menu?msg=wholesale_saved#gia-si');
        } catch (err) {
            render(req, res, 400, { error: err.message, wholesale: req.body });
        }
    }));

    app.post('/bot-menu/welcome', ownerOnly, wrap(async (req, res) => {
        menuService.saveWelcome({ text: req.body.welcome_text, textZh: req.body.welcome_text_zh }, req.user);
        res.redirect(302, '/bot-menu?msg=welcome_saved');
    }));

    app.post('/bot-menu/buttons', ownerOnly, wrap(async (req, res) => {
        try {
            menuService.create(req.body, req.user);
            res.redirect(302, '/bot-menu?msg=added');
        } catch (err) {
            render(req, res, 400, { error: err.message, form: req.body });
        }
    }));

    app.post('/bot-menu/buttons/:id', ownerOnly, wrap(async (req, res) => {
        try {
            menuService.update(parseInt(req.params.id, 10), req.body, req.user);
            res.redirect(302, '/bot-menu?msg=saved');
        } catch (err) {
            render(req, res, 400, { error: err.message });
        }
    }));

    app.post('/bot-menu/buttons/:id/delete', ownerOnly, wrap(async (req, res) => {
        menuService.remove(parseInt(req.params.id, 10), req.user);
        res.redirect(302, '/bot-menu?msg=deleted');
    }));

    // Người hỗ trợ (nhiều người, mỗi người Telegram và/hoặc Zalo)
    app.post('/bot-menu/support', ownerOnly, wrap(async (req, res) => {
        try {
            supportService.create(req.body, req.user);
            res.redirect(302, '/bot-menu?msg=support_added#ho-tro');
        } catch (err) {
            render(req, res, 400, { error: err.message, supportForm: req.body });
        }
    }));

    app.post('/bot-menu/support/:id', ownerOnly, wrap(async (req, res) => {
        try {
            supportService.update(parseInt(req.params.id, 10), req.body, req.user);
            res.redirect(302, '/bot-menu?msg=support_saved#ho-tro');
        } catch (err) {
            render(req, res, 400, { error: err.message });
        }
    }));

    app.post('/bot-menu/support/:id/delete', ownerOnly, wrap(async (req, res) => {
        supportService.remove(parseInt(req.params.id, 10), req.user);
        res.redirect(302, '/bot-menu?msg=support_deleted#ho-tro');
    }));
};
