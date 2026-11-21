/**
 * Trang "Nguồn hàng sỉ" (chỉ chủ shop): thêm nguồn (endpoint + buyer key), kiểm tra kết nối & đồng bộ catalog,
 * chọn sản phẩm của nguồn để bán, đặt % tăng giá. Thêm/sửa/xóa nguồn phải xác nhận (mã Telegram hoặc mật khẩu).
 */
const sup = require('../../services/supplierService');
const { wrap, requireRole } = require('../middleware');
const { confirmIdentity, WRONG } = require('../confirmIdentity');

const MESSAGES = {
    created: 'Đã thêm nguồn.',
    saved: 'Đã lưu nguồn.',
    linked: 'Đã thêm sản phẩm vào shop. Giá bán và số lượng tự cập nhật theo nguồn.',
    unlinked: 'Đã bỏ nối sản phẩm (sản phẩm giữ lại, quay về bán bằng kho tay).',
    deleted: 'Đã xóa nguồn. Các sản phẩm của nguồn đã được tắt bán.',
};

module.exports = function registerSuppliers(app) {
    const ownerOnly = requireRole('owner');
    const back = (res, id, q) => res.redirect(302, `/suppliers/${id}?${q}`);

    const renderList = (req, res, status = 200, extra = {}) => res.status(status).render('suppliers', {
        title: 'Nguồn hàng sỉ', suppliers: sup.list(), presets: sup.PRESETS,
        defaultConfig: JSON.stringify(sup.PRESETS.custom.config, null, 2),
        form: {}, error: null, flash: MESSAGES[req.query.msg] ? { type: 'ok', text: MESSAGES[req.query.msg] } : null, ...extra,
    });

    const load = (req, res) => {
        const s = sup.get(parseInt(req.params.id, 10));
        if (!s) { res.status(404).render('error', { title: 'Không tìm thấy', message: 'Không tìm thấy nguồn.' }); return null; }
        return s;
    };

    const renderOne = (req, res, s, status = 200, extra = {}) => {
        const products = require('../../database').prepare(
            `SELECT p.id, p.name, p.price, p.supplier_price, p.supplier_stock, p.supplier_item_id, p.markup_type, p.markup_value, p.is_active,
               c.name AS category_name, c.emoji AS category_emoji
             FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.supplier_id = ? ORDER BY p.id`
        ).all(s.id);
        const linkedIds = new Map(products.map((p) => [String(p.supplier_item_id), p.id]));
        const syncMsg = req.query.msg === 'linked_many' ? { type: 'ok', text: `Đã thêm ${parseInt(req.query.n, 10) || 0} món vào shop. Giá bán và số lượng tự cập nhật theo nguồn.` }
            : req.query.sync === 'ok' ? { type: 'ok', text: `Kết nối tốt. Đã đồng bộ ${req.query.n || 0} sản phẩm.` }
            : req.query.sync === 'fail' ? { type: 'bad', text: 'Không kết nối được nguồn: ' + String(req.query.err || '').slice(0, 200) } : null;
        res.status(status).render('supplier', {
            title: s.name, s, products, linkedIds, items: sup.items(s.id),
            categories: require('../../services/categoryService').list(),
            cfg: JSON.parse(s.config), configText: JSON.stringify(JSON.parse(s.config), null, 2),
            markupText: sup.markupText(s.markup_type, s.markup_value),
            sellPrice: (src) => sup.sellPrice(src, s.markup_type, s.markup_value),
            keyMask: s.api_key ? '••••' + String(s.api_key).slice(-4) : '',
            error: null,
            flash: syncMsg || (MESSAGES[req.query.msg] ? { type: 'ok', text: MESSAGES[req.query.msg] } : null)
                || (req.query.err ? { type: 'bad', text: String(req.query.err).slice(0, 200) } : null),
            ...extra,
        });
    };

    app.get('/suppliers', ownerOnly, wrap(async (req, res) => renderList(req, res)));

    app.post('/suppliers', ownerOnly, wrap(async (req, res) => {
        const form = { name: req.body.name, base_url: req.body.base_url, markup: req.body.markup, config: req.body.config, preset: req.body.preset };
        if (!(await confirmIdentity(req))) return renderList(req, res, 400, { error: WRONG, form });
        let s;
        try {
            s = sup.save({ ...req.body, active: '1' }, req.user);
        } catch (err) {
            return renderList(req, res, 400, { error: err.message, form });
        }
        await sup.connect(s); // báo nguồn biết bot nào dùng key (nguồn nào có bước này)
        const r = await sup.sync(s.id); // thêm xong kiểm tra kết nối ngay
        if (r.ok) await sup.afterSync(req.app.locals.bot, r).catch(() => {}); // giao đơn đặt trước + báo "hàng về"
        back(res, s.id, r.ok ? `sync=ok&n=${r.items}` : `sync=fail&err=${encodeURIComponent(r.error)}`);
    }));

    app.get('/suppliers/:id', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (s) renderOne(req, res, s);
    }));

    app.post('/suppliers/:id', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (!s) return;
        if (!(await confirmIdentity(req))) return renderOne(req, res, s, 400, { error: WRONG });
        try {
            sup.save({ ...req.body, active: req.body.active === '1' ? '1' : '0' }, req.user, s.id);
        } catch (err) {
            return renderOne(req, res, s, 400, { error: err.message });
        }
        const r = await sup.sync(s.id);
        if (r.ok) await sup.afterSync(req.app.locals.bot, r).catch(() => {}); // giao đơn đặt trước + báo "hàng về"
        back(res, s.id, r.ok ? `sync=ok&n=${r.items}` : `sync=fail&err=${encodeURIComponent(r.error)}`);
    }));

    // Kiểm tra kết nối & đồng bộ ngay (không đổi cấu hình nên không cần xác nhận)
    app.post('/suppliers/:id/sync', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (!s) return;
        const r = await sup.sync(s.id);
        if (r.ok) await sup.afterSync(req.app.locals.bot, r).catch(() => {}); // giao đơn đặt trước + báo "hàng về"
        back(res, s.id, r.ok ? `sync=ok&n=${r.items}` : `sync=fail&err=${encodeURIComponent(r.error)}`);
    }));

    app.post('/suppliers/:id/link', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (!s) return;
        try {
            await sup.linkProduct({ supplierId: s.id, itemId: req.body.item_id, markup: req.body.markup, categoryId: req.body.category_id }, req.user);
        } catch (err) {
            return back(res, s.id, 'err=' + encodeURIComponent(err.message));
        }
        back(res, s.id, 'msg=linked');
    }));

    // Bán NHIỀU món của nguồn một lúc, cùng vào một danh mục
    app.post('/suppliers/:id/link-many', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (!s) return;
        const ids = [...new Set([].concat(req.body.item_ids || []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 300);
        if (!ids.length) return back(res, s.id, 'err=' + encodeURIComponent('Chưa tích món nào (tích ô ở đầu mỗi dòng).'));
        const db = require('../../database');
        const rawCat = String(req.body.category_id || '').trim();
        const catId = rawCat ? parseInt(rawCat, 10) : null;
        if (rawCat && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(catId)) {
            return back(res, s.id, 'err=' + encodeURIComponent('Danh mục không tồn tại.'));
        }
        let ok = 0;
        const errors = [];
        for (const itemId of ids) {
            try {
                // Món đã bán rồi: chỉ đổi danh mục (giữ % tăng giá riêng); món mới: thêm vào shop
                const existing = db.prepare('SELECT id FROM products WHERE supplier_id = ? AND supplier_item_id = ?').get(s.id, itemId);
                if (existing) require('../../services/productService').bulkUpdate([existing.id], { categoryId: catId }, req.user);
                else await sup.linkProduct({ supplierId: s.id, itemId, categoryId: rawCat }, req.user);
                ok++;
            } catch (err) {
                errors.push(`${itemId}: ${err.message}`);
            }
        }
        if (errors.length) return back(res, s.id, `n=${ok}&err=` + encodeURIComponent(`Đã bán ${ok} món. Lỗi: ` + errors.slice(0, 3).join('; ')));
        back(res, s.id, `msg=linked_many&n=${ok}`);
    }));

    app.post('/suppliers/:id/markup', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (!s) return;
        const p = require('../../database').prepare('SELECT supplier_item_id FROM products WHERE id = ? AND supplier_id = ?').get(parseInt(req.body.product_id, 10), s.id);
        if (!p) return back(res, s.id, 'err=' + encodeURIComponent('Không tìm thấy sản phẩm.'));
        try {
            await sup.linkProduct({ supplierId: s.id, itemId: p.supplier_item_id, productId: parseInt(req.body.product_id, 10), markup: req.body.markup }, req.user);
        } catch (err) {
            return back(res, s.id, 'err=' + encodeURIComponent(err.message));
        }
        back(res, s.id, 'msg=saved');
    }));

    app.post('/suppliers/:id/unlink', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (!s) return;
        sup.unlinkProduct(parseInt(req.body.product_id, 10), req.user);
        back(res, s.id, 'msg=unlinked');
    }));

    app.post('/suppliers/:id/delete', ownerOnly, wrap(async (req, res) => {
        const s = load(req, res);
        if (!s) return;
        if (!(await confirmIdentity(req))) return renderOne(req, res, s, 400, { error: WRONG });
        sup.remove(s.id, req.user);
        res.redirect(302, '/suppliers?msg=deleted');
    }));
};
