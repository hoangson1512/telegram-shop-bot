/**
 * Trang "Ví USDT" (chỉ chủ shop): đối soát riêng tiền USDT (TRC20), không lẫn với chuyển khoản ngân hàng.
 * - Tình trạng bot đọc ví (lần đọc gần nhất, lỗi nếu có), nút "Đọc ví ngay".
 * - Tổng USDT nhận hôm nay / trong kỳ, số khoản không khớp đơn.
 * - Từng giao dịch: thời gian, số USDT, ví gửi, đơn đã khớp (hoặc "Không khớp" + cộng vào ví khách), link TronScan.
 * - Đơn đang chờ USDT (để đối chiếu tay khi khách báo đã chuyển).
 */
const usdt = require('../../services/usdtPayment');
const transactionService = require('../../services/transactionService');
const { wrap, requireRole } = require('../middleware');

module.exports = function registerUsdt(app, { bot } = {}) {
    const ownerOnly = requireRole('owner');
    const getBot = (req) => bot || req.app.locals.bot;

    const render = (req, res, extra = {}, status = 200) => {
        const filter = ['all', 'matched', 'unmatched'].includes(req.query.filter) ? req.query.filter : 'all';
        const data = usdt.ledger({ filter, days: req.query.days });
        const flash = req.query.ok === 'credit' ? { type: 'ok', text: 'Đã cộng vào ví khách và báo cho khách.' }
            : req.query.ok === 'poll' ? { type: 'ok', text: `Đã đọc ví: ${parseInt(req.query.d, 10) || 0} đơn vừa được giao, ${parseInt(req.query.u, 10) || 0} khoản không khớp.` }
            : req.query.err ? { type: 'bad', text: String(req.query.err).slice(0, 200) } : null;
        return res.status(status).render('usdt', { title: 'Ví USDT', ...data, fmt: usdt.format, topup: usdt.topupSettings(), orderNotes: usdt.orderNotes(),
            deposits: require('../../database').prepare('SELECT * FROM usdt_topups ORDER BY id DESC LIMIT 50').all(), flash, ...extra });
    };

    app.post('/usdt/topup-settings', ownerOnly, wrap(async (req,res) => {
        const minutes = Number(req.body.minutes), note = String(req.body.note || '').trim();
        const noteZh = req.body.note_zh === undefined ? usdt.topupSettings().noteZh : String(req.body.note_zh || '').trim();
        let error = null;
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) error = 'Thời hạn phải từ 1 đến 1440 phút.';
        else if (note.length > 1200) error = 'Hướng dẫn nạp ví tối đa 1200 ký tự.';
        else if (noteZh.length > 1200) error = 'Hướng dẫn nạp ví tiếng Trung tối đa 1200 ký tự.';
        if (error) return render(req, res, {
            topup: { minutes: req.body.minutes, note: String(req.body.note || ''), noteZh: req.body.note_zh === undefined ? noteZh : String(req.body.note_zh || '') }, flash: { type: 'bad', text: error },
        }, 400);
        const settings = require('../../services/settingsService');
        require('../../database').transaction(() => {
            settings.set('usdt_topup_minutes',String(minutes));
            settings.set('usdt_topup_note',note);
            settings.set('usdt_topup_note_zh',noteZh);
        })();
        res.redirect('/usdt');
    }));
    app.post('/usdt/order-settings', ownerOnly, wrap(async (req, res) => {
        try { usdt.saveOrderNotes({ vi: req.body.note, zh: req.body.note_zh }, req.user); }
        catch (error) { return res.status(400).send(error.message); }
        res.redirect(302, '/usdt');
    }));
    app.get('/usdt', ownerOnly, wrap(async (req, res) => {
        return render(req, res);
    }));

    app.post('/usdt/poll', ownerOnly, wrap(async (req, res) => {
        if (!usdt.enabled()) return res.redirect(302, '/usdt?err=' + encodeURIComponent('Chưa bật nhận USDT (Cài đặt → 💵 Nhận USDT).'));
        try {
            const r = await usdt.poll(getBot(req));
            res.redirect(302, `/usdt?ok=poll&d=${r.delivered}&u=${r.unmatched}`);
        } catch (e) {
            res.redirect(302, '/usdt?err=' + encodeURIComponent('Không đọc được ví: ' + e.message));
        }
    }));

    // Tiền USDT không khớp đơn → cộng vào ví khách (quy ra đồng theo tỷ giá lúc nhận), mỗi khoản 1 lần
    app.post('/usdt/credit/:id', ownerOnly, wrap(async (req, res) => {
        let r;
        try {
            r = transactionService.creditToWallet(parseInt(req.params.id, 10), req.body.telegram_id, req.user, 'usdt');
        } catch (err) {
            return res.redirect(302, '/usdt?filter=unmatched&err=' + encodeURIComponent(err.message));
        }
        const i18n = require('../../i18n');
        const wallet = require('../../services/walletService');
        try {
            await getBot(req).telegram.sendMessage(r.userId,
                i18n.t(i18n.langOf(r.userId), 'topup_done', { amount: wallet.vnd(r.amount), bal: wallet.vnd(wallet.getBalance(r.userId)) }),
                { parse_mode: 'HTML' });
        } catch (e) { /* khách có thể đã chặn bot */ }
        res.redirect(302, '/usdt?ok=credit');
    }));
};
