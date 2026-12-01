const transactionService = require('../../services/transactionService');
const { wrap, requireRole } = require('../middleware');

module.exports = function registerTransactions(app, { bot } = {}) {
    const getBot = (req) => bot || req.app.locals.bot;

    app.get('/transactions', requireRole('owner'), wrap(async (req, res) => {
        const result = transactionService.list({ page: req.query.page });
        const flash = req.query.ok ? { type: 'ok', text: 'Đã cộng vào ví khách và báo cho khách.' }
            : req.query.err ? { type: 'bad', text: String(req.query.err).slice(0, 200) } : null;
        res.render('transactions', {
            title: 'Giao dịch', ...result, resultOf: transactionService.resultOf, creditable: transactionService.CREDITABLE, flash,
        });
    }));

    // Khách quên / ghi sai nội dung chuyển khoản: chủ shop cộng khoản đó vào ví khách
    app.post('/transactions/:id/credit', requireRole('owner'), wrap(async (req, res) => {
        let r;
        try {
            r = transactionService.creditToWallet(parseInt(req.params.id, 10), req.body.telegram_id, req.user, 'bank');
        } catch (err) {
            return res.redirect(302, '/transactions?err=' + encodeURIComponent(err.message));
        }
        const i18n = require('../../i18n');
        const wallet = require('../../services/walletService');
        try {
            await getBot(req).telegram.sendMessage(r.userId,
                i18n.t(i18n.langOf(r.userId), 'topup_done', { amount: wallet.vnd(r.amount), bal: wallet.vnd(wallet.getBalance(r.userId)) }),
                { parse_mode: 'HTML' });
        } catch (e) { /* khách có thể đã chặn bot */ }
        res.redirect(302, '/transactions?ok=1');
    }));
};
