const { randomUUID } = require('node:crypto');
const prices = require('../../services/bulkPriceService');
const { wrap, requireRole } = require('../middleware');

module.exports = function registerBulkPrices(app) {
    const ownerOnly = requireRole('owner');
    // Bản xem trước chỉ nằm trên máy chủ, gắn phiên đăng nhập, hết hạn sau 10 phút.
    const drafts = new Map();
    const prune = () => { for (const [key, value] of drafts) if (value.expires <= Date.now()) drafts.delete(key); };
    const fail = (res, err, status = 400) => res.status(status).render('error', {
        title: 'Chưa lưu giá', message: err.message,
    });
    const render = (res, data) => res.render('bulk-prices', {
        title: 'Sửa giá hàng loạt', operations: prices.operations, draft: null, ticket: null, ...data,
    });

    app.post('/products/bulk-price/start', ownerOnly, wrap(async (req, res) => {
        try {
            const ids = prices.normalizeIds(req.body.ids);
            render(res, { ids });
        } catch (err) { fail(res, err); }
    }));

    app.post('/products/bulk-price/preview', ownerOnly, wrap(async (req, res) => {
        try {
            const draft = prices.preview(req.body.ids, req.body);
            prune();
            for (const [key, entry] of drafts) if (entry.session === req.sessionToken) drafts.delete(key);
            if (drafts.size >= 100) throw new Error('Đang có nhiều bản xem trước. Hãy thử lại sau ít phút.');
            const ticket = randomUUID();
            drafts.set(ticket, { draft, session: req.sessionToken, expires: Date.now() + 10 * 60 * 1000 });
            render(res, { ids: draft.ids, draft, ticket });
        } catch (err) { fail(res, err); }
    }));

    app.post('/products/bulk-price/confirm', ownerOnly, wrap(async (req, res) => {
        try {
            prune();
            const ticket = String(req.body.ticket || '');
            const entry = drafts.get(ticket);
            if (!entry || entry.session !== req.sessionToken) throw new Error('Bản xem trước đã hết hạn hoặc không thuộc phiên này. Hãy chọn sản phẩm và xem trước lại.');
            if (req.body.confirm !== '1') throw new Error('Cần tích xác nhận sau khi kiểm tra giá cũ và mới.');
            const count = prices.apply(entry.draft, req.user);
            drafts.delete(ticket); // Không thể dùng lại bản xem trước để tăng/giảm lần hai.
            res.redirect(303, '/products?msg=bulk_price&n=' + count);
        } catch (err) { fail(res, err); }
    }));
};
