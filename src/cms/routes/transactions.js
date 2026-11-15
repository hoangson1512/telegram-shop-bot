const transactionService = require('../../services/transactionService');
const { wrap, requireRole } = require('../middleware');

module.exports = function registerTransactions(app) {
    app.get('/transactions', requireRole('owner'), wrap(async (req, res) => {
        const result = transactionService.list({ page: req.query.page });
        res.render('transactions', { title: 'Giao dịch', ...result, resultOf: transactionService.resultOf });
    }));
};
