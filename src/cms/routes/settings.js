const crypto = require('crypto');
const config = require('../../config');
const settings = require('../../services/settingsService');
const audit = require('../../services/auditService');
const broadcastService = require('../../services/broadcastService');
const { wrap, requireRole } = require('../middleware');
const view = require('../settingsView');

const MESSAGES = view.MESSAGES;

/** Kiểm tra form cài đặt; trả về giá trị chuẩn hóa hoặc ném lỗi tiếng Việt. */
function validate(body) {
    const shopName = String(body.shop_name || '').trim();
    if (!shopName || shopName.length > 60) throw new Error('Tên shop 1–60 ký tự.');
    const support = String(body.support_contact || '').trim();
    if (support && !/^@[A-Za-z0-9_]{5,32}$/.test(support)) throw new Error('Liên hệ Telegram phải dạng @username (5–32 ký tự).');
    const zalo = String(body.zalo_url || '').trim();
    if (zalo && (!/^https:\/\/[^\s<>"']+$/.test(zalo) || zalo.length > 200)) throw new Error('Link Zalo phải bắt đầu bằng https:// (ví dụ https://zalo.me/0912345678).');
    const expire = String(body.order_expire_minutes || '').trim();
    const minutes = /^\d+$/.test(expire) ? parseInt(expire, 10) : NaN;
    if (!(minutes >= 5 && minutes <= 1440)) throw new Error('Thời hạn đơn phải từ 5 đến 1440 phút.');
    return { shopName, support, zalo, minutes };
}

// Gửi hàng loạt: token xác nhận dùng một lần, hết hạn sau 10 phút
const pendingBroadcasts = new Map();
let broadcastRunning = false; // chỉ một lượt gửi hàng loạt tại một thời điểm
const TOKEN_TTL = 10 * 60 * 1000;

module.exports = function registerSettings(app, { bot } = {}) {
    const ownerOnly = requireRole('owner');
    const getBot = (req) => bot || req.app.locals.bot;

    const renderSettings = (req, res, status = 200, error = null, values = null) => view.render(req, res, status, { error, values });

    app.post('/settings/vietqr-notes', ownerOnly, wrap(async (req, res) => {
        const notes = {};
        for (const key of ['order_note', 'order_note_zh', 'topup_note', 'topup_note_zh']) {
            const value = String(req.body[key] || '').trim();
            if (value.length > 1200) return renderSettings(req, res, 400, 'Mỗi hướng dẫn VietQR tối đa 1200 ký tự.');
            const unknown = value.match(/\{([A-Za-z_]+)\}/g)?.find(token => !['{amount}', '{code}', '{minutes}'].includes(token));
            if (unknown) return renderSettings(req, res, 400, 'Chỉ dùng các biến {amount}, {code}, {minutes}.');
            notes[key] = value;
        }
        require('../../database').transaction(() => {
            for (const [key, value] of Object.entries(notes)) settings.set('vietqr_' + key, value);
            audit.log(req.user, 'doi-huong-dan-vietqr');
        })();
        res.redirect(302, '/settings?msg=vietqr_notes_saved#ngan-hang');
    }));

    app.get('/settings', ownerOnly, wrap(async (req, res) => renderSettings(req, res)));

    app.post('/settings', ownerOnly, wrap(async (req, res) => {
        let v;
        try {
            v = validate(req.body);
        } catch (err) {
            return renderSettings(req, res, 400, err.message, req.body);
        }
        settings.set('shop_name', v.shopName, req.user);
        if (req.body.support_contact !== undefined) settings.set('support_contact', v.support, req.user);
        if (req.body.zalo_url !== undefined) settings.set('zalo_url', v.zalo, req.user);
        settings.set('order_expire_minutes', String(v.minutes), req.user);
        settings.applyToConfig();
        res.redirect(302, '/settings?msg=saved');
    }));

    app.post('/settings/maintenance', ownerOnly, wrap(async (req, res) => {
        const on = req.body.on === '1';
        settings.set('maintenance', on ? '1' : '0', req.user);
        res.redirect(302, '/settings?msg=' + (on ? 'maint_on' : 'maint_off'));
    }));

    app.post('/settings/backup', ownerOnly, wrap(async (req, res) => {
        if (!config.BACKUP.PASSPHRASE) return res.redirect(302, '/settings?msg=backup_nopass');
        const { runBackup } = require('../../services/backupService');
        const r = await runBackup(getBot(req), 'trang quản lý');
        audit.log(req.user, 'sao-luu', { ok: r.ok, sent: r.sent });
        res.redirect(302, '/settings?msg=' + (!r.ok ? 'backup_fail' : r.sent ? 'backup_ok' : 'backup_local'));
    }));

    // ── Gửi thông báo hàng loạt ──
    const renderBroadcast = (req, res, status = 200, extra = {}) => {
        res.status(status).render('broadcast', {
            title: 'Gửi thông báo',
            count: broadcastService.allCustomers().length,
            preview: null,
            text: '',
            error: null,
            flash: MESSAGES[req.query.msg] || null,
            ...extra,
        });
    };

    app.get('/broadcast', ownerOnly, wrap(async (req, res) => renderBroadcast(req, res)));

    const BUSY = 'Shop đang gửi một lượt thông báo khác. Hãy đợi lượt đó xong (có tin báo trong Telegram) rồi gửi tiếp.';

    app.post('/broadcast/preview', ownerOnly, wrap(async (req, res) => {
        if (broadcastRunning) return renderBroadcast(req, res, 409, { error: BUSY, text: String(req.body.text || '') });
        const text = String(req.body.text || '').trim();
        if (!text || text.length > 4000) {
            return renderBroadcast(req, res, 400, { error: 'Nội dung không được để trống và tối đa 4.000 ký tự.', text });
        }
        const now = Date.now();
        for (const [k, v] of pendingBroadcasts) if (v.expires < now) pendingBroadcasts.delete(k);
        const token = crypto.randomBytes(16).toString('hex');
        pendingBroadcasts.set(token, { text, staffId: req.user.id, expires: now + TOKEN_TTL });
        renderBroadcast(req, res, 200, { preview: { text, token } });
    }));

    app.post('/broadcast/send', ownerOnly, wrap(async (req, res) => {
        if (broadcastRunning) return renderBroadcast(req, res, 409, { error: BUSY });
        const token = String(req.body.token || '');
        const job = pendingBroadcasts.get(token);
        pendingBroadcasts.delete(token);
        if (!job || job.expires < Date.now() || job.staffId !== req.user.id) {
            return renderBroadcast(req, res, 400, { error: 'Yêu cầu gửi đã hết hạn hoặc đã được dùng. Hãy soạn và xem trước lại.' });
        }
        const actor = req.user;
        const b = getBot(req);
        audit.log(actor, 'bat-dau-gui-hang-loat', { length: job.text.length });
        // Gửi chạy nền để trang không phải chờ; kết quả báo cho chủ shop qua Telegram
        if (settings.get('broadcast_to_channel', '0') === '1') {
            require('../../services/channelService').post(b, job.text).catch(() => {});
        }
        broadcastRunning = true;
        broadcastService.send(b, job.text)
            .then(async (r) => {
                broadcastRunning = false;
                audit.log(actor, 'gui-hang-loat', r);
                try {
                    // Báo cho chính người đã bấm gửi (nếu có ID Telegram), không thì báo chủ shop
                    await b.telegram.sendMessage(actor.telegram_id || config.ADMIN_ID, `📣 Đã gửi xong thông báo hàng loạt: ${r.sent} thành công, ${r.failed} không gửi được.`);
                } catch (e) { /* bỏ qua */ }
            })
            .catch((err) => { broadcastRunning = false; console.error('Gửi hàng loạt lỗi:', err.message); });
        res.redirect(302, '/broadcast?msg=started');
    }));
};
