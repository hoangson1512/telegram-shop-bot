const productService = require('../../services/productService');
const categoryService = require('../../services/categoryService');
const { wrap, requireRole } = require('../middleware');

const MESSAGES = {
    created: 'Đã thêm sản phẩm.',
    saved: 'Đã lưu sản phẩm. Bot dùng thông tin mới ngay.',
    guide: 'Đã lưu hướng dẫn sau khi mua.',
    toggled: 'Đã đổi trạng thái bán.',
    deleted: 'Đã xóa sản phẩm.',
    deactivated: 'Sản phẩm đã có đơn hoặc còn hàng trong kho nên được TẮT thay vì xóa (giữ lịch sử).',
};

const flashFrom = (req) => (MESSAGES[req.query.msg] ? { type: 'ok', text: MESSAGES[req.query.msg] } : null);

function findOr404(req, res) {
    const id = parseInt(req.params.id, 10);
    const product = Number.isSafeInteger(id) ? productService.getById(id) : null;
    if (!product) {
        res.status(404).render('error', { title: 'Không tìm thấy', message: 'Không tìm thấy sản phẩm.' });
        return null;
    }
    return product;
}

function renderForm(res, status, data) {
    res.status(status).render('product-form', {
        title: data.product ? 'Sửa sản phẩm' : 'Thêm sản phẩm',
        categories: categoryService.list(),
        types: productService.TYPES,
        error: null,
        ...data,
    });
}

module.exports = function registerProducts(app) {
    const ownerOnly = requireRole('owner');

    app.get('/products', wrap(async (req, res) => {
        res.render('products', {
            title: 'Sản phẩm',
            products: productService.listWithStock(),
            isOwner: req.user.role === 'owner',
            flash: flashFrom(req),
        });
    }));

    app.get('/products/new', ownerOnly, (req, res) => {
        renderForm(res, 200, { product: null, values: { is_active: '1', type: 'Account' } });
    });

    app.post('/products', ownerOnly, wrap(async (req, res) => {
        try {
            productService.createFromCms(req.body, req.user);
            res.redirect(302, '/products?msg=created');
        } catch (err) {
            renderForm(res, 400, { product: null, values: req.body, error: err.message });
        }
    }));

    app.get('/products/:id/edit', wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        renderForm(res, 200, { product, values: { ...product, is_active: String(product.is_active) }, isOwner: req.user.role === 'owner' });
    }));

    app.post('/products/:id', ownerOnly, wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        try {
            productService.updateFromCms(product.id, req.body, req.user);
            res.redirect(302, '/products?msg=saved');
        } catch (err) {
            renderForm(res, 400, { product, values: { ...req.body, id: product.id }, error: err.message, isOwner: true });
        }
    }));

    // Chủ shop và nhân viên đều được sửa hướng dẫn sau khi mua
    app.post('/products/:id/guide', wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        productService.setGuide(product.id, req.body.guide, req.user, req.body.guide_zh);
        res.redirect(302, '/products?msg=guide');
    }));

    app.post('/products/:id/toggle', ownerOnly, wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        productService.toggleActive(product.id, req.user);
        res.redirect(302, '/products?msg=toggled');
    }));

    app.post('/products/:id/delete', ownerOnly, wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        const result = productService.removeFromCms(product.id, req.user);
        res.redirect(302, '/products?msg=' + result);
    }));
};
