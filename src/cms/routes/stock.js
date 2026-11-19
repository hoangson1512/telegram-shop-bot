const productService = require('../../services/productService');
const audit = require('../../services/auditService');
const { wrap, requireRole } = require('../middleware');

function load(req, res) {
    const id = parseInt(req.params.id, 10);
    const product = Number.isSafeInteger(id) ? productService.getById(id) : null;
    if (!product) {
        res.status(404).render('error', { title: 'Không tìm thấy', message: 'Không tìm thấy sản phẩm.' });
        return null;
    }
    return product;
}

function render(req, res, product, { status = 200, reveal = false, error = null, flash = null } = {}) {
    const counts = productService.stockCounts(product.id);
    res.status(status).render('stock', {
        title: 'Kho: ' + product.name,
        product,
        available: counts.available || 0,
        total: counts.total || 0,
        isOwner: req.user.role === 'owner',
        items: reveal ? productService.listStock(product.id, { reveal: true }) : null,
        batches: req.user.role === 'owner' ? productService.batches(product.id) : null, // giá nhập chỉ chủ shop xem
        error,
        flash,
    });
}

module.exports = function registerStock(app, { bot } = {}) {
    app.get('/products/:id/stock', wrap(async (req, res) => {
        const product = load(req, res);
        if (!product) return;
        const added = parseInt(req.query.added, 10);
        const skipped = parseInt(req.query.skipped, 10);
        const cleared = parseInt(req.query.cleared, 10);
        const flash = Number.isFinite(cleared)
            ? { type: 'ok', text: `Đã xóa ${cleared} tài khoản chưa bán khỏi kho.` }
            : Number.isFinite(added)
            ? { type: 'ok', text: `Đã thêm ${added} tài khoản, bỏ qua ${Number.isFinite(skipped) ? skipped : 0} dòng trùng.` }
            : null;
        render(req, res, product, { flash });
    }));

    // Chủ shop và nhân viên đều thêm hàng được
    app.post('/products/:id/stock', wrap(async (req, res) => {
        const product = load(req, res);
        if (!product) return;
        try {
            // Giá nhập mỗi cái của lô (chỉ chủ shop; để trống = dùng giá vốn chung của sản phẩm)
            let cost = null;
            const rawCost = req.user.role === 'owner' ? String(req.body.cost || '').trim() : '';
            if (rawCost) {
                if (!/^(\d+|\d{1,3}([.,]\d{3})+)$/.test(rawCost)) throw new Error('Giá nhập phải là số, ví dụ 40000 hoặc 40.000 (để trống nếu không cần).');
                cost = parseInt(rawCost.replace(/[.,]/g, ''), 10);
            }
            const r = productService.addStockLines(product.id, req.body.lines, { cost }, req.user);
            // Giao trước cho khách đã trả tiền đang chờ hàng, rồi mới báo "hàng về" lên kênh (số còn lại đúng)
            await require('../../handlers/paymentConfirm').deliverWaitingPaid(bot || req.app.locals.bot, product.id);
            await require('../../services/channelService').notifyRestock(bot || req.app.locals.bot, product.id, r.added);
            await require('../../services/stockAlert').check(bot || req.app.locals.bot, product.id); // nhập lên trên ngưỡng → mở lại cảnh báo
            res.redirect(302, `/products/${product.id}/stock?added=${r.added}&skipped=${r.skipped}`);
        } catch (err) {
            render(req, res, product, { status: 400, error: err.message });
        }
    }));

    // Chỉ chủ shop: xóa toàn bộ hàng chưa bán (như /clearstock)
    app.post('/products/:id/stock/clear', requireRole('owner'), wrap(async (req, res) => {
        const product = load(req, res);
        if (!product) return;
        const removed = productService.clearUnsoldStock(product.id, req.user);
        res.redirect(302, `/products/${product.id}/stock?cleared=${removed}`);
    }));

    // Chỉ chủ shop xem nội dung (POST để không nằm trong lịch sử trình duyệt, có ghi nhật ký)
    app.post('/products/:id/stock/reveal', requireRole('owner'), wrap(async (req, res) => {
        const product = load(req, res);
        if (!product) return;
        audit.log(req.user, 'xem-noi-dung-kho', { product_id: product.id });
        render(req, res, product, { reveal: true });
    }));
};
