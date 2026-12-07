/**
 * Tùy chọn bot và Kênh/Nhóm của shop (chỉ chủ shop). Thay đổi có hiệu lực ngay.
 */
const settings = require('../../services/settingsService');
const audit = require('../../services/auditService');
const channelService = require('../../services/channelService');
const report = require('../../services/reportService');
const view = require('../settingsView');
const { wrap, requireRole } = require('../middleware');

const flag = (v) => (v === '1' ? '1' : '0');

module.exports = function registerBotOptions(app, { bot } = {}) {
    const ownerOnly = requireRole('owner');
    const getBot = (req) => bot || req.app.locals.bot;
    const fail = (req, res, error) => view.render(req, res, 400, { error });

    app.post('/settings/aiera-update', ownerOnly, wrap(async (req,res) => {
        const {confirmIdentity, WRONG} = require('../confirmIdentity');
        if (!(await confirmIdentity(req))) return fail(req,res,WRONG);
        try { await require('../../services/aieraUpdate').request(); }
        catch(error) { return fail(req,res,error.message); }
        audit.log(req.user,'yeu-cau-cap-nhat-aiera',{});
        return res.redirect(303,'/settings#phien-ban');
    }));

    app.post('/settings/bot-options', ownerOnly, wrap(async (req, res) => {
        const poll = String(req.body.email_poll_seconds || '').trim();
        const seconds = /^\d+$/.test(poll) ? parseInt(poll, 10) : NaN;
        if (!(seconds >= 10 && seconds <= 300)) return fail(req, res, 'Tốc độ đọc Gmail phải từ 10 đến 300 giây.');
        // Ngưỡng báo sắp hết hàng (không gửi lên thì giữ như cũ)
        const rawLow = req.body.low_stock_threshold === undefined ? null : String(req.body.low_stock_threshold).trim();
        if (rawLow !== null && !(/^\d{1,4}$/.test(rawLow) && parseInt(rawLow, 10) <= 1000)) {
            return fail(req, res, 'Ngưỡng báo sắp hết hàng phải là số từ 0 đến 1000.');
        }
        // Giờ gửi báo cáo bán hàng (không gửi lên thì giữ như cũ)
        let reportHours = null;
        if (req.body.daily_report_hours !== undefined) {
            try {
                reportHours = report.parseHours(req.body.daily_report_hours).join(',');
            } catch (err) {
                return fail(req, res, err.message);
            }
        }
        // Đặt trước + mức nạp ví tối thiểu (không gửi lên thì giữ như cũ)
        let minTopup = null;
        if (req.body.min_topup !== undefined) {
            const raw = String(req.body.min_topup).trim().replace(/[.,\s]/g, '');
            const v = /^\d{1,9}$/.test(raw) ? parseInt(raw, 10) : NaN;
            if (!(v >= 1000 && v <= 10000000)) return fail(req, res, 'Mức nạp ví tối thiểu phải từ 1.000đ đến 10.000.000đ, ví dụ 50000.');
            minTopup = v;
        }
        if (req.body.preorder_present === '1') settings.set('preorder_enabled', flag(req.body.preorder_enabled));
        if (minTopup !== null) settings.set('min_topup', String(minTopup));
        settings.set('hide_out_of_stock', flag(req.body.hide_out_of_stock));
        settings.set('notify_new_order', flag(req.body.notify_new_order));
        settings.set('notify_low_stock', flag(req.body.notify_low_stock));
        settings.set('daily_report', flag(req.body.daily_report));
        // Tỷ giá USD cho khách chọn 中文 (không gửi lên thì giữ như cũ)
        if (req.body.usd_rate !== undefined) {
            const rawRate = String(req.body.usd_rate).trim().replace(/[.,\s]/g, '');
            if (!/^\d{4,7}$/.test(rawRate) || parseInt(rawRate, 10) < 1000 || parseInt(rawRate, 10) > 1000000) {
                return fail(req, res, 'Tỷ giá USD phải là số đồng cho 1 USD, ví dụ 27000.');
            }
            settings.set('usd_rate', String(parseInt(rawRate, 10)));
        }
        if (req.body.auto_translate_present === '1') {
            settings.set('auto_translate', flag(req.body.auto_translate));
            if (flag(req.body.auto_translate) === '1') require('../../services/translateService').soon();
        }
        if (reportHours !== null) settings.set('daily_report_hours', reportHours);
        if (rawLow !== null) settings.set('low_stock_threshold', String(parseInt(rawLow, 10)));
        settings.set('email_poll_seconds', String(seconds));
        settings.applyToConfig();
        audit.log(req.user, 'tuy-chon-bot', {
            an_het_hang: flag(req.body.hide_out_of_stock), bao_don_moi: flag(req.body.notify_new_order), doc_gmail_giay: seconds,
            bao_sap_het: flag(req.body.notify_low_stock), nguong_sap_het: rawLow === null ? '(giữ)' : rawLow,
            bao_cao: flag(req.body.daily_report), gio_bao_cao: reportHours === null ? '(giữ)' : reportHours,
            dat_truoc: req.body.preorder_present === '1' ? flag(req.body.preorder_enabled) : '(giữ)', nap_toi_thieu: minTopup === null ? '(giữ)' : minTopup,
        });
        res.redirect(302, '/settings?msg=options_saved');
    }));

    app.post('/settings/releases/check', ownerOnly, wrap(async (req, res) => {
        await require('../../services/releaseService').check(getBot(req), { force: true });
        res.redirect(303, '/settings#phien-ban');
    }));

    // Gửi thử báo cáo bán hàng (từ 0h hôm nay tới giờ) cho chủ shop qua Telegram
    app.post('/settings/report/test', ownerOnly, wrap(async (req, res) => {
        await report.sendNow(getBot(req));
        audit.log(req.user, 'gui-thu-bao-cao', {});
        res.redirect(302, '/settings?msg=report_test_ok');
    }));

    app.post('/settings/channel', ownerOnly, wrap(async (req, res) => {
        const chat = String(req.body.channel_chat || '').trim();
        const link = String(req.body.channel_link || '').trim();
        const topic = String(req.body.channel_topic_id || '').trim();
        if (chat && !/^@[A-Za-z0-9_]{5,32}$/.test(chat) && !/^-\d{5,16}$/.test(chat)) {
            return fail(req, res, 'Kênh/Nhóm phải dạng @ten_kenh (kênh công khai) hoặc ID số âm như -1001234567890 (nhóm/kênh riêng tư).');
        }
        if (link && !/^https:\/\/t\.me\/[A-Za-z0-9_+\-/]+$/.test(link)) return fail(req, res, 'Link mời phải dạng https://t.me/...');
        if (topic && !/^\d{1,10}$/.test(topic)) return fail(req, res, 'ID chủ đề (topic) phải là số.');
        settings.set('channel_chat', chat);
        settings.set('channel_link', link);
        settings.set('channel_topic_id', topic);
        settings.set('force_join', chat ? flag(req.body.force_join) : '0');
        settings.set('notify_restock', flag(req.body.notify_restock));
        settings.set('broadcast_to_channel', flag(req.body.broadcast_to_channel));
        audit.log(req.user, 'cau-hinh-kenh', {
            kenh: chat || '(tắt)', bat_buoc_tham_gia: flag(req.body.force_join), hang_ve: flag(req.body.notify_restock), gui_kem_thong_bao: flag(req.body.broadcast_to_channel),
        });
        res.redirect(302, '/settings?msg=channel_saved');
    }));

    app.post('/settings/channel/test', ownerOnly, wrap(async (req, res) => {
        if (!channelService.target()) return res.redirect(302, '/settings?msg=channel_missing');
        const ok = await channelService.post(getBot(req), '✅ Tin thử từ bot: kết nối kênh/nhóm thành công.');
        res.redirect(302, '/settings?msg=' + (ok ? 'channel_test_ok' : 'channel_test_fail'));
    }));
};
