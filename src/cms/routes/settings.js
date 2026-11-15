const crypto = require('crypto');
const config = require('../../config');
const settings = require('../../services/settingsService');
const audit = require('../../services/auditService');
const broadcastService = require('../../services/broadcastService');
const { wrap, requireRole } = require('../middleware');

const MESSAGES = {
    saved: { type: 'ok', text: 'Đã lưu cài đặt. Bot dùng ngay, không cần khởi động lại.' },
    maint_on: { type: 'warn', text: 'Đã TẠM DỪNG bán. Khách mua mới sẽ thấy lời nhắn bảo trì; đơn đã chuyển khoản vẫn được giao.' },
    maint_off: { type: 'ok', text: 'Đã mở bán lại.' },
    backup_ok: { type: 'ok', text: 'Đã sao lưu (mã hoá) và gửi file vào chat sao lưu.' },
    backup_local: { type: 'warn', text: 'Đã sao lưu trên máy nhưng chưa gửi ra ngoài được. Xem tin báo trong Telegram.' },
    backup_fail: { type: 'bad', text: 'Sao lưu thất bại. Xem tin báo trong Telegram.' },
    backup_nopass: { type: 'bad', text: 'Chưa đặt BACKUP_PASSPHRASE trong .env nên chưa sao lưu được.' },
    started: { type: 'ok', text: 'Đang gửi thông báo. Kết quả sẽ được báo cho chủ shop trong Telegram.' },
};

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

    const renderSettings = (req, res, status = 200, error = null, values = null) => {
        res.status(status).render('settings', {
            title: 'Cài đặt',
            values: values || {
                shop_name: config.SHOP_NAME,
                support_contact: config.SUPPORT_CONTACT,
                zalo_url: config.ZALO_URL,
                order_expire_minutes: config.ORDER_EXPIRE_MINUTES,
            },
            maintenance: settings.isMaintenance(),
            backupEnabled: !!config.BACKUP.PASSPHRASE,
            logs: audit.recent(30),
            error,
            flash: MESSAGES[req.query.msg] || null,
        });
    };

    app.get('/settings', ownerOnly, wrap(async (req, res) => renderSettings(req, res)));

    app.post('/settings', ownerOnly, wrap(async (req, res) => {
        let v;
        try {
            v = validate(req.body);
        } catch (err) {
            return renderSettings(req, res, 400, err.message, req.body);
        }
        settings.set('shop_name', v.shopName, req.user);
        settings.set('support_contact', v.support, req.user);
        settings.set('zalo_url', v.zalo, req.user);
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
