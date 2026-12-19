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

/** Nguồn của sản phẩm nguồn sỉ (chính + dự phòng) và các món có thể chọn làm nguồn dự phòng. */
function sourcesData(product) {
    if (!product || !product.supplier_id) return { sources: null, sourceGroups: [] };
    const sup = require('../../services/supplierService');
    const db = require('../../database');
    const fresh = db.prepare('SELECT * FROM products WHERE id = ?').get(product.id);
    const sources = sup.sourcesFor(fresh);
    const used = new Set(sources.map((x) => `${x.supplierId}:${x.itemId}`));
    const sourceGroups = sup.list().map((s) => ({
        id: s.id, name: s.name,
        items: sup.items(s.id).filter((it) => !used.has(`${s.id}:${it.item_id}`)),
    })).filter((g) => g.items.length);
    return { sources, sourceGroups };
}

function renderForm(res, status, data) {
    res.status(status).render('product-form', {
        title: data.product ? 'Sửa sản phẩm' : 'Thêm sản phẩm',
        categories: categoryService.list(),
        types: productService.TYPES,
        error: null,
        ...(data.isOwner ? sourcesData(data.product) : { sources: null, sourceGroups: [] }),
        ...data,
    });
}

module.exports = function registerProducts(app) {
    const ownerOnly = requireRole('owner');
    require('./bulkPrices')(app);

    app.get('/products', wrap(async (req, res) => {
        // Lọc theo danh mục: ?cat=none (chưa có danh mục) hoặc ?cat=<id>
        const cat = req.query.cat === 'none' ? 'none' : (parseInt(req.query.cat, 10) || null);
        let products = productService.listWithStock();
        const sources = [...new Set(products.filter(p=>p.supplier_id).map(p=>p.supplier_id))].map(id=>({id,name:require('../../services/supplierService').get(id)?.name || 'Nguồn #'+id}));
        const q=String(req.query.q || '').trim().slice(0,120);
        const selling=['on','off'].includes(req.query.selling) ? req.query.selling : '';
        const stock=['in','out'].includes(req.query.stock) ? req.query.stock : '';
        const source=req.query.source === 'local' ? 'local' : String(parseInt(req.query.source,10)||'');
        const noCategory = products.filter((p) => !p.category_id).length;
        if (cat === 'none') products = products.filter((p) => !p.category_id);
        else if (cat) products = products.filter((p) => p.category_id === cat);
        const stockOf=p=>Number(p.supplier_id ? p.supplier_stock||0 : p.stock_available>0 ? p.stock_available : p.sheet_stock||0);
        products=products.filter(p=>(!q || (p.name+' '+(p.description||'')).toLocaleLowerCase('vi').includes(q.toLocaleLowerCase('vi')))
          && (!selling || Boolean(p.is_active)===(selling==='on'))
          && (!stock || (!p.contact_only && (stockOf(p)>0)===(stock==='in')))
          && (!source || (source==='local' ? !p.supplier_id : p.supplier_id===Number(source))));
        const total=products.length, pageSize=25, pages=Math.max(1,Math.ceil(total/pageSize));
        const page=Math.min(pages,Math.max(1,parseInt(req.query.page,10)||1));
        products=products.slice((page-1)*pageSize,page*pageSize);
        const filterQuery=new URLSearchParams({...(cat?{cat:String(cat)}:{}),...(q?{q}:{}),...(selling?{selling}:{}),...(stock?{stock}:{}),...(source?{source}:{})}).toString();
        const n = parseInt(req.query.n, 10);
        const flash = req.query.msg === 'bulk_price' ? { type: 'ok', text: `Đã lưu giá ${Number.isFinite(n) ? n : 0} sản phẩm. Giá đơn đã tạo giữ nguyên.` }
            : req.query.msg === 'bulk' ? { type: 'ok', text: `Đã sửa ${Number.isFinite(n) ? n : 0} sản phẩm. Bot dùng ngay.` }
            : req.query.err ? { type: 'bad', text: String(req.query.err).slice(0, 200) } : flashFrom(req);
        res.render('products', {
            title: 'Sản phẩm',
            products,
            categories: categoryService.list(),
            cat,
            noCategory, q, selling, stock, source, sources, total, page, pages, filterQuery, stockOf,
            isOwner: req.user.role === 'owner',
            flash,
        });
    }));

    // Chỉ chủ shop: sửa nhiều sản phẩm một lúc (chuyển danh mục, bật/tắt bán)
    app.post('/products/bulk', ownerOnly, wrap(async (req, res) => {
        const backParams = new URLSearchParams(String(req.body.back || '').replace(/^\?/,''));
        const safeBack = new URLSearchParams();
        for(const key of ['cat','q','selling','stock','source']) if(backParams.has(key)) safeBack.set(key,backParams.get(key).slice(0,120));
        const back = safeBack.size ? '?' + safeBack.toString() : '';
        const go = (q) => res.redirect(302, '/products' + (back ? back + '&' : '?') + q);
        const opts = {};
        if (req.body.action === 'category') {
            const raw = String(req.body.category_id || '').trim();
            if (!raw) return go('err=' + encodeURIComponent('Chọn danh mục muốn chuyển tới.'));
            opts.categoryId = raw === 'none' ? null : parseInt(raw, 10);
        } else if (req.body.action === 'on') opts.active = true;
        else if (req.body.action === 'off') opts.active = false;
        try {
            const n = productService.bulkUpdate(req.body.ids, opts, req.user);
            go('msg=bulk&n=' + n);
        } catch (err) {
            go('err=' + encodeURIComponent(err.message));
        }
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
        const flash = req.query.msg === 'source_added' ? { type: 'ok', text: 'Đã thêm nguồn dự phòng. Bot mua ở nguồn rẻ nhất còn hàng, nguồn này lỗi thì tự chuyển nguồn kia.' }
            : req.query.msg === 'source_removed' ? { type: 'ok', text: 'Đã bỏ nguồn dự phòng.' }
            : req.query.msg === 'image_saved' ? { type: 'ok', text: 'Đã lưu ảnh. Khách thấy ảnh khi bấm vào sản phẩm và trong tin "hàng về".' }
            : req.query.msg === 'image_removed' ? { type: 'ok', text: 'Đã xóa ảnh sản phẩm.' } : null;
        renderForm(res, 200, {
            product, values: { ...product, price_usdt_zh: product.price_usdt_zh == null ? '' : (product.price_usdt_zh / 100).toFixed(2), is_active: String(product.is_active) }, isOwner: req.user.role === 'owner',
            flash, sourceError: req.query.err ? String(req.query.err).slice(0, 200) : null,
            image: require('../../services/productImage').info(product.id) || null,
            imageError: req.query.imgerr ? String(req.query.imgerr).slice(0, 200) : null,
        });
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

    // Ảnh sản phẩm (khách thấy khi bấm vào sản phẩm + tin "hàng về" trên kênh)
    const productImage = require('../../services/productImage');
    app.get('/products/:id/image', wrap(async (req, res) => {
        const img = productImage.get(parseInt(req.params.id, 10));
        if (!img) return res.status(404).end();
        res.setHeader('Content-Type', img.mime);
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.end(img.data);
    }));

    app.post('/products/:id/image', ownerOnly, wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        try {
            productImage.set(product.id, req.body.image_data, req.user);
            res.redirect(302, `/products/${product.id}/edit?msg=image_saved#anh`);
        } catch (err) {
            res.redirect(302, `/products/${product.id}/edit?imgerr=${encodeURIComponent(err.message)}#anh`);
        }
    }));

    app.post('/products/:id/image/delete', ownerOnly, wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        productImage.remove(product.id, req.user);
        res.redirect(302, `/products/${product.id}/edit?msg=image_removed#anh`);
    }));

    // Nguồn dự phòng (một sản phẩm, nhiều nguồn) — chỉ chủ shop
    app.post('/products/:id/sources', ownerOnly, wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        const [sid, ...rest] = String(req.body.source || '').split(':');
        try {
            await require('../../services/supplierService').addBackup(product.id, sid, rest.join(':'), req.user);
            res.redirect(302, `/products/${product.id}/edit?msg=source_added#nguon`);
        } catch (err) {
            res.redirect(302, `/products/${product.id}/edit?err=${encodeURIComponent(err.message)}#nguon`);
        }
    }));

    app.post('/products/:id/sources/:bid/delete', ownerOnly, wrap(async (req, res) => {
        const product = findOr404(req, res);
        if (!product) return;
        try {
            require('../../services/supplierService').removeBackup(product.id, req.params.bid, req.user);
            res.redirect(302, `/products/${product.id}/edit?msg=source_removed#nguon`);
        } catch (err) {
            res.redirect(302, `/products/${product.id}/edit?err=${encodeURIComponent(err.message)}#nguon`);
        }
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
