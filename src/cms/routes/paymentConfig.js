/**
 * Cấu hình NHẠY CẢM trên trang Cài đặt (chỉ chủ shop, phải nhập lại mật khẩu, báo Telegram mỗi lần đổi):
 *  - Ngân hàng nhận tiền (đổi là đổi nơi nhận TIỀN)
 *  - Gmail tự xác nhận thanh toán (ai đổi Gmail có thể giả xác nhận)
 *  - ID Telegram admin
 * Giữ trong .env (không sửa trên web): BOT_TOKEN, BACKUP_PASSPHRASE, CMS_HOST/PORT/BASE_URL.
 */
const config = require('../../config');
const settings = require('../../services/settingsService');
const audit = require('../../services/auditService');
const staffService = require('../../services/staffService');
const paymentService = require('../../services/paymentService');
const { nameOf } = require('../../utils/banks');
const auth = require('../auth');
const view = require('../settingsView');
const { wrap, requireRole, loginLimiter } = require('../middleware');

const mask = (acc) => (acc ? '••' + String(acc).slice(-4) : '—');
const ACCOUNT_RE = /^[A-Za-z0-9]{4,24}$/;
const BIN_RE = /^\d{6}$/;

/** Đọc một ngân hàng từ form (prefix: bank | bank2). Trả về null nếu bỏ trống (chỉ ngân hàng 2). */
function parseBank(body, p, required) {
    const account = String(body[p + '_account'] || '').trim().replace(/\s+/g, '');
    if (!account) {
        if (required) throw new Error('Nhập số tài khoản ngân hàng nhận tiền.');
        return null;
    }
    if (!ACCOUNT_RE.test(account)) throw new Error('Số tài khoản chỉ gồm chữ và số, 4–24 ký tự.');
    let bin = String(body[p + '_bin'] || '').trim();
    if (bin === 'khac') bin = String(body[p + '_bin_custom'] || '').trim();
    if (!BIN_RE.test(bin)) throw new Error('Mã BIN ngân hàng phải gồm đúng 6 chữ số (chọn trong danh sách hoặc tra tại vietqr.io).');
    const accountName = String(body[p + '_account_name'] || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (!/^[\p{L} .'-]{2,60}$/u.test(accountName)) throw new Error('Tên chủ tài khoản 2–60 chữ cái (giống trên app ngân hàng).');
    const name = nameOf(bin) || String(body[p + '_name'] || '').trim().slice(0, 40) || 'Ngân hàng';
    return { BIN: bin, ACCOUNT: account, ACCOUNT_NAME: accountName, NAME: name };
}

function parseEmailFrom(body) {
    const parts = String(body.bank_email_from || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    for (const part of parts) {
        if (!/^([^\s@]+@)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(part)) {
            throw new Error('Email ngân hàng gửi thông báo phải là tên miền hoặc địa chỉ email (ví dụ timo.vn hoặc support@timo.vn).');
        }
    }
    return parts.join(',');
}

module.exports = function registerPaymentConfig(app, { bot } = {}) {
    const ownerOnly = requireRole('owner');
    const getBot = (req) => bot || req.app.locals.bot;
    const fail = (req, res, error) => view.render(req, res, 400, { error });

    /** Xác nhận lại cho thay đổi nhạy cảm: mã Telegram hoặc mật khẩu; có giới hạn số lần sai. */
    const { confirmIdentity, WRONG } = require('../confirmIdentity');
    const checkPassword = (req) => confirmIdentity(req);
    const WRONG_PASS = WRONG;

    /** Báo qua bot cho ID admin + mọi chủ shop có ID Telegram (+ extraIds). */
    const alertOwners = async (req, text, extraIds = []) => {
        const owners = staffService.list().filter((s) => s.role === 'owner' && s.active && s.telegram_id).map((s) => Number(s.telegram_id));
        const ids = [...new Set([Number(config.ADMIN_ID), ...owners, ...extraIds])].filter((id) => Number.isSafeInteger(id) && id > 0);
        for (const id of ids) {
            try { await getBot(req).telegram.sendMessage(id, text); } catch (e) { /* khách/admin có thể chặn bot */ }
        }
    };
    const stamp = () => new Date().toLocaleString('vi-VN');

    // ── Ngân hàng nhận tiền ──
    app.post('/settings/payment', ownerOnly, wrap(async (req, res) => {
        if (!(await checkPassword(req))) return fail(req, res, WRONG_PASS);
        let b1, b2, from;
        try {
            b1 = parseBank(req.body, 'bank', true);
            b2 = parseBank(req.body, 'bank2', false);
            from = parseEmailFrom(req.body);
        } catch (err) {
            return fail(req, res, err.message);
        }
        const oldBin = config.BANK && config.BANK.BIN;
        const oldFrom = (config.EMAIL.FROM || []).join(',');
        for (const [p, b] of [['bank1', b1], ['bank2', b2]]) {
            settings.set(p + '_account', b ? b.ACCOUNT : '');
            settings.set(p + '_bin', b ? b.BIN : '');
            settings.set(p + '_account_name', b ? b.ACCOUNT_NAME : '');
            settings.set(p + '_name', b ? b.NAME : '');
        }
        settings.set('bank_email_from', from);
        settings.applyToConfig();
        audit.log(req.user, 'doi-ngan-hang', {
            bank1: `${b1.NAME} ${mask(b1.ACCOUNT)}`, bank2: b2 ? `${b2.NAME} ${mask(b2.ACCOUNT)}` : 'tắt', email_from: from,
        });
        await alertOwners(req,
            '⚠️ Thông tin ngân hàng nhận tiền của shop vừa được đổi trên trang quản lý\n' +
            `Người đổi: ${req.user.username} · ${stamp()}\n` +
            `Ngân hàng 1: ${b1.NAME} ${mask(b1.ACCOUNT)} (${b1.ACCOUNT_NAME})\n` +
            (b2 ? `Ngân hàng 2: ${b2.NAME} ${mask(b2.ACCOUNT)}\n` : '') +
            'Nếu không phải bạn, hãy đổi mật khẩu trang quản lý và kiểm tra lại ngay.');
        const warn = b1.BIN !== oldBin && !!from && from === oldFrom;
        res.redirect(302, '/settings?msg=' + (warn ? 'payment_warn' : 'payment_saved'));
    }));

    // QR thử để quét bằng app ngân hàng TRƯỚC khi lưu (2.000đ, nội dung TRANOTEST1 — không cần chuyển)
    app.get('/settings/bank-qr.png', ownerOnly, wrap(async (req, res) => {
        const bin = String(req.query.bin || ''), account = String(req.query.account || '');
        if (!BIN_RE.test(bin) || !ACCOUNT_RE.test(account)) return res.status(400).type('text').send('Mã BIN hoặc số tài khoản không hợp lệ');
        const png = await paymentService.generateQRImage(2000, 'TRANOTEST1', { BIN: bin, ACCOUNT: account });
        res.setHeader('Cache-Control', 'no-store');
        res.type('png').send(png);
    }));

    // ── Gmail tự xác nhận thanh toán ──
    app.post('/settings/gmail', ownerOnly, wrap(async (req, res) => {
        if (!(await checkPassword(req))) return fail(req, res, WRONG_PASS);
        const user = String(req.body.gmail_user || '').trim();
        const pass = String(req.body.gmail_app_password || '').replace(/\s+/g, '');
        if (user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) return fail(req, res, 'Địa chỉ Gmail không hợp lệ.');
        if (pass && !/^[A-Za-z0-9]{8,64}$/.test(pass)) return fail(req, res, 'Mật khẩu ứng dụng Gmail gồm 16 chữ cái (dán nguyên từ Google, có khoảng trắng cũng được).');
        settings.set('gmail_user', user);
        if (pass) settings.set('gmail_app_password', pass); // để trống = giữ mật khẩu cũ
        settings.applyToConfig();
        audit.log(req.user, 'doi-gmail', { gmail_user: user, doi_mat_khau_ung_dung: !!pass });
        await alertOwners(req, `⚠️ Gmail tự xác nhận thanh toán vừa được đổi thành ${user || '(tắt)'} bởi ${req.user.username} · ${stamp()}.\nNếu không phải bạn, hãy đổi mật khẩu trang quản lý ngay.`);
        res.redirect(302, '/settings?msg=gmail_saved');
    }));

    // ── Cách đọc email ngân hàng ──
    // Thử đọc một email mẫu (không lưu gì): xem bot có nhận ra mã đơn và số tiền không
    app.post('/settings/email-test', ownerOnly, wrap(async (req, res) => {
        const sample = String(req.body.sample || '').slice(0, 5000);
        const r = require('../../services/emailPayment').analyze(sample);
        view.render(req, res, 200, { emailTest: { sample, ...r } });
    }));

    // Chữ đứng trước số tiền: ảnh hưởng tới việc bot tự giao hàng → phải xác nhận (mã Telegram / mật khẩu)
    app.post('/settings/email-format', ownerOnly, wrap(async (req, res) => {
        if (!(await checkPassword(req))) return fail(req, res, WRONG_PASS);
        const phrase = String(req.body.email_amount_phrase || '').trim();
        if (phrase.length > 40) return fail(req, res, 'Chữ đứng trước số tiền tối đa 40 ký tự.');
        if (/số dư|so du|balance/i.test(phrase)) return fail(req, res, 'Không dùng chữ "Số dư": bot sẽ đọc nhầm số dư tài khoản thành số tiền khách chuyển.');
        settings.set('email_amount_phrase', phrase);
        if (!phrase) config.EMAIL.AMOUNT_REGEX = process.env.EMAIL_AMOUNT_REGEX || '';
        settings.applyToConfig();
        audit.log(req.user, 'doi-cach-doc-email', { chu_truoc_so_tien: phrase || '(mặc định)' });
        await alertOwners(req, `⚠️ Cách đọc số tiền trong email ngân hàng vừa đổi thành "${phrase || 'mặc định'}" bởi ${req.user.username} · ${stamp()}.`);
        res.redirect(302, '/settings?msg=format_saved');
    }));

    // ── Nhận USDT (TRC20) cho khách 中文 ── đổi ví nhận = đổi nơi nhận TIỀN → xác nhận + báo chủ shop
    app.post('/settings/usdt', ownerOnly, wrap(async (req, res) => {
        if (!(await checkPassword(req))) return fail(req, res, WRONG_PASS);
        const usdt = require('../../services/usdtPayment');
        const on = req.body.usdt_enabled === '1';
        const addr = String(req.body.usdt_address || '').trim();
        const key = String(req.body.trongrid_key || '').trim();
        if ((on || addr) && !usdt.validAddress(addr)) {
            return fail(req, res, 'Địa chỉ ví USDT TRC20 không đúng (phải bắt đầu bằng chữ T, 34 ký tự). Hãy CHÉP lại từ ví/sàn, đừng gõ tay — sai 1 ký tự là mất tiền.');
        }
        if (key && !/^[A-Za-z0-9-]{20,80}$/.test(key)) return fail(req, res, 'Khóa TronGrid không đúng dạng.');
        const oldAddr = settings.get('usdt_address', '');
        const wasOn = settings.get('usdt_enabled', '0') === '1';
        // Bật mới / đổi ví: chỉ xét tiền vào từ bây giờ (không báo nhầm tiền nhận trước đó là "tiền lạ")
        if (on && (!wasOn || addr !== oldAddr)) settings.set('usdt_since', String(Date.now() - 60 * 1000));
        settings.set('usdt_enabled', on ? '1' : '0');
        settings.set('usdt_address', addr);
        if (key) settings.set('trongrid_key', key);
        audit.log(req.user, 'doi-vi-usdt', { bat: on, dia_chi: addr ? addr.slice(0, 6) + '…' + addr.slice(-4) : '(trống)', doi_khoa_trongrid: !!key });
        if (addr !== oldAddr || on) {
            await alertOwners(req,
                `⚠️ Ví nhận USDT (TRC20) của shop vừa được ${on ? 'BẬT' : 'tắt'}: ${addr || '(trống)'}\n` +
                `Người đổi: ${req.user.username} · ${stamp()}\nNếu không phải bạn, hãy đổi mật khẩu trang quản lý và kiểm tra ngay.`);
        }
        res.redirect(302, '/settings?msg=usdt_saved');
    }));

    // ── ID Telegram admin ──
    app.post('/settings/admin', ownerOnly, wrap(async (req, res) => {
        if (!(await checkPassword(req))) return fail(req, res, WRONG_PASS);
        const raw = String(req.body.admin_id || '').trim();
        if (!/^\d{1,15}$/.test(raw) || Number(raw) <= 0) return fail(req, res, 'ID Telegram admin phải là số (lấy bằng lệnh /myid trong bot).');
        const oldId = Number(config.ADMIN_ID);
        settings.set('admin_telegram_id', raw);
        settings.applyToConfig();
        audit.log(req.user, 'doi-id-admin', { tu: oldId, thanh: Number(raw) });
        await alertOwners(req, `⚠️ ID Telegram admin của bot vừa đổi từ ${oldId} sang ${raw} bởi ${req.user.username} · ${stamp()}.`, [oldId, Number(raw)]);
        res.redirect(302, '/settings?msg=admin_saved');
    }));
};
