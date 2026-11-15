const categoryService = require('../../services/categoryService');
const { wrap, requireRole } = require('../middleware');

const MESSAGES = { created: 'Đã thêm danh mục.', saved: 'Đã lưu danh mục.', deleted: 'Đã xóa danh mục.' };

function render(req, res, status, error) {
    res.status(status).render('categories', {
        title: 'Danh mục',
        categories: categoryService.list(),
        isOwner: req.user.role === 'owner',
        error,
        flash: MESSAGES[req.query.msg] ? { type: 'ok', text: MESSAGES[req.query.msg] } : null,
    });
}

module.exports = function registerCategories(app) {
    const ownerOnly = requireRole('owner');

    app.get('/categories', wrap(async (req, res) => render(req, res, 200, null)));

    app.post('/categories', ownerOnly, wrap(async (req, res) => {
        try {
            categoryService.create(req.body, req.user);
            res.redirect(302, '/categories?msg=created');
        } catch (err) { render(req, res, 400, err.message); }
    }));

    app.post('/categories/:id', ownerOnly, wrap(async (req, res) => {
        try {
            categoryService.update(parseInt(req.params.id, 10), req.body, req.user);
            res.redirect(302, '/categories?msg=saved');
        } catch (err) { render(req, res, 400, err.message); }
    }));

    app.post('/categories/:id/delete', ownerOnly, wrap(async (req, res) => {
        try {
            categoryService.remove(parseInt(req.params.id, 10), req.user);
            res.redirect(302, '/categories?msg=deleted');
        } catch (err) { render(req, res, 400, err.message); }
    }));
};
