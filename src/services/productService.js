const db = require('../database');

const productService = {
    // Giá USDT lưu bằng cent. Ví và ngân hàng thu VNĐ tương đương khi khách chọn tiếng Trung.
    quote(product, quantity = 1, lang = 'vi') {
        const usdt = require('./usdtPayment');
        const custom = lang === 'zh' && Number.isSafeInteger(product.price_usdt_zh) && product.price_usdt_zh > 0;
        const micro = custom ? product.price_usdt_zh * quantity * 10000 : usdt.quoteMicro(product.price * quantity);
        const total = custom ? Math.ceil(micro * require('../i18n').usdRate() / usdt.UNIT) : product.price * quantity;
        return { total, micro };
    },

    priceText(product, lang = 'vi', quantity = 1) {
        if (lang === 'zh') return require('./usdtPayment').format(this.quote(product, quantity, lang).micro) + ' USDT';
        return require('../utils/keyboard').formatPrice(product.price * quantity);
    },
    /**
     * Get all active products with stock count
     */
    getAll() {
        return db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) as stock_count,
        CASE
          WHEN p.supplier_id IS NOT NULL THEN COALESCE(p.supplier_stock, 0)
          WHEN (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) > 0
          THEN (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0)
          ELSE COALESCE(p.sheet_stock, 0)
        END as display_stock
      FROM products p
      WHERE p.is_active = 1
      ORDER BY p.category_id, p.id
    `).all();
    },

    /**
     * Get single product with stock count
     */
    getById(id) {
        return db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) as stock_count,
        CASE
          WHEN p.supplier_id IS NOT NULL THEN COALESCE(p.supplier_stock, 0)
          WHEN (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) > 0
          THEN (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0)
          ELSE COALESCE(p.sheet_stock, 0)
        END as display_stock
      FROM products p
      WHERE p.id = ?
    `).get(id);
    },

    /**
     * Get products by category
     */
    getByCategory(categoryId) {
        return db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) as stock_count
      FROM products p
      WHERE p.category_id = ? AND p.is_active = 1
      ORDER BY p.id
    `).all(categoryId);
    },

    /**
     * Get all categories
     */
    getCategories() {
        return db.prepare('SELECT * FROM categories ORDER BY sort_order').all();
    },

    /**
     * Add stock items for a product
     */
    addStock(productId, dataLines) {
        const insert = db.prepare('INSERT INTO stock (product_id, data) VALUES (?, ?)');
        const insertMany = db.transaction((lines) => {
            for (const line of lines) {
                if (line.trim()) {
                    insert.run(productId, line.trim());
                }
            }
        });
        insertMany(dataLines);
    },

    /**
     * Get available stock for a product
     */
    getAvailableStock(productId, quantity) {
        return db.prepare(
            'SELECT * FROM stock WHERE product_id = ? AND is_sold = 0 ORDER BY id LIMIT ?' // nhập trước bán trước
        ).all(productId, quantity);
    },

    /**
     * Mark stock as sold
     */
    markSold(stockIds, userId, orderId = null) {
        const update = db.prepare(
            'UPDATE stock SET is_sold = 1, sold_to = ?, sold_at = CURRENT_TIMESTAMP, order_id = ? WHERE id = ?'
        );
        const updateMany = db.transaction((ids) => {
            for (const id of ids) {
                update.run(userId, orderId, id);
            }
        });
        updateMany(stockIds);
    },

    /**
     * Lấy lại các tài khoản đã giao cho một đơn (dùng cho /resend)
     */
    getOrderAccounts(orderId) {
        return db.prepare('SELECT data FROM stock WHERE order_id = ? ORDER BY id').all(orderId).map((r) => r.data);
    },

    /**
     * Add a new product
     */
    addProduct(categoryId, name, price, emoji = '📦', promotion = null, contactOnly = false) {
        const result = db.prepare(
            'INSERT INTO products (category_id, name, price, emoji, promotion, contact_only) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(categoryId, name, price, emoji, promotion, contactOnly ? 1 : 0);
        return result.lastInsertRowid;
    },

    /** Danh sách bot hiển thị cho khách: nếu bật "ẩn hết hàng" thì bỏ SP hết hàng (SP chỉ liên hệ luôn hiện). */
    getForBot({ hideOutOfStock } = {}) {
        const hide = hideOutOfStock ?? (require('./settingsService').get('hide_out_of_stock', '0') === '1');
        const available = (p) => (p.display_stock ?? p.stock_count ?? 0) > 0;
        return this.getAll().filter((p) => !hide || p.contact_only || available(p))
            .sort((a, b) => Number(available(b)) - Number(available(a)));
    },

    // ─────────────────────────── Dành cho CMS ───────────────────────────

    TYPES: ['Account', 'Key', 'Link'],

    /** Tất cả sản phẩm (kể cả đang tắt) kèm danh mục và kho còn/tổng. */
    listWithStock() {
        return db.prepare(`
      SELECT p.id, p.name, p.description, p.emoji, p.category_id, c.name AS category_name, c.emoji AS category_emoji,
        p.price, p.cost_price, p.sheet_stock, p.supplier_id, p.supplier_stock, p.name_zh, p.guide_zh, COALESCE(p.type, 'Account') AS type, p.is_active, p.guide, p.contact_only,
        (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) AS stock_available,
        (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id) AS stock_total,
        (SELECT updated_at FROM product_images i WHERE i.product_id = p.id) AS image_at
      FROM products p LEFT JOIN categories c ON c.id = p.category_id
      ORDER BY p.category_id, p.id
    `).all();
    },

    /** Kiểm tra và chuẩn hóa dữ liệu form sản phẩm. Ném Error (tiếng Việt) nếu sai. */
    normalizeCmsInput(input) {
        const name = String(input.name || '').trim();
        if (!name || name.length > 120) throw new Error('Tên sản phẩm không được để trống (tối đa 120 ký tự).');

        const displayNames = {};
        for (const key of ['display_name', 'display_name_zh']) {
            if (input[key] === undefined) continue;
            const value = String(input[key]).trim();
            if (value.length > 80) throw new Error('Tên hiển thị ngắn tối đa 80 ký tự.');
            displayNames[key] = value || null;
        }

        const rawPrice = String(input.price ?? '').trim();
        if (!/^(\d+|\d{1,3}([.,]\d{3})+)$/.test(rawPrice)) {
            throw new Error('Giá phải là số nguyên không âm (ví dụ 60000 hoặc 60.000).');
        }
        const price = parseInt(rawPrice.replace(/[.,]/g, ''), 10);
        if (price > 1e9) throw new Error('Giá phải là số nguyên không âm (tối đa 1 tỷ).');

        // Giá vốn (chỉ chủ shop): không gửi lên = giữ như cũ; để trống = chưa có giá vốn
        let costPrice;
        if (input.cost_price !== undefined) {
            const rawCost = String(input.cost_price).trim();
            if (rawCost === '') costPrice = null;
            else if (!/^(\d+|\d{1,3}([.,]\d{3})+)$/.test(rawCost) || parseInt(rawCost.replace(/[.,]/g, ''), 10) > 1e9) {
                throw new Error('Giá vốn phải là số nguyên không âm (ví dụ 18000 hoặc 18.000), hoặc để trống.');
            } else costPrice = parseInt(rawCost.replace(/[.,]/g, ''), 10);
        }

        let priceUsdtZh;
        if (input.price_usdt_zh !== undefined) {
            const raw = String(input.price_usdt_zh).trim().replace(',', '.');
            if (!raw) priceUsdtZh = null;
            else {
                if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(raw)) throw new Error('Giá USDT tiếng Trung phải lớn hơn 0, tối đa 2 số lẻ (ví dụ 1.50).');
                const [whole, fraction = ''] = raw.split('.');
                priceUsdtZh = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
                if (priceUsdtZh <= 0 || priceUsdtZh > 10000000) throw new Error('Giá USDT tiếng Trung phải từ 0.01 đến 100000 USDT.');
            }
        }

        const type = input.type || 'Account';
        if (!this.TYPES.includes(type)) throw new Error('Loại sản phẩm không hợp lệ.');

        let categoryId = null;
        if (input.category_id !== undefined && String(input.category_id).trim() !== '') {
            categoryId = parseInt(input.category_id, 10);
            if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw new Error('Danh mục không tồn tại.');
        }

        const description = String(input.description || '').trim().slice(0, 500) || null;
        const guide = String(input.guide || '').trim().slice(0, 2000) || null;
        // Bản tiếng Trung (không bắt buộc): để trống thì khách tiếng Trung thấy bản tiếng Việt
        const nameZh = String(input.name_zh || '').trim().slice(0, 120) || null;
        const guideZh = String(input.guide_zh || '').trim().slice(0, 2000) || null;
        // undefined = form không gửi ô này (giữ như cũ)
        const descriptionZh = input.description_zh === undefined ? undefined : (String(input.description_zh || '').trim().slice(0, 500) || null);
        const isActive = input.is_active === '1' || input.is_active === 1 || input.is_active === true ? 1 : 0;

        // Bảo hành: số ngày (0 = không bảo hành) và số lần đổi tối đa cho mỗi tài khoản
        const wDaysRaw = String(input.warranty_days ?? '0').trim() || '0';
        const wMaxRaw = String(input.warranty_max ?? '1').trim() || '1';
        if (!/^\d{1,3}$/.test(wDaysRaw) || parseInt(wDaysRaw, 10) > 365) throw new Error('Số ngày bảo hành phải từ 0 đến 365 (0 = không bảo hành).');
        if (!/^\d{1,2}$/.test(wMaxRaw) || parseInt(wMaxRaw, 10) < 1 || parseInt(wMaxRaw, 10) > 10) throw new Error('Số lần đổi bảo hành phải từ 1 đến 10.');
        const warrantyDays = parseInt(wDaysRaw, 10);
        const warrantyMax = parseInt(wMaxRaw, 10);
        return { name, displayNames, price, priceUsdtZh, type, categoryId, description, guide, isActive, warrantyDays, warrantyMax, nameZh, guideZh, costPrice, descriptionZh };
    },

    createFromCms(input, actor) {
        const v = this.normalizeCmsInput(input);
        const id = db.prepare(`
      INSERT INTO products (category_id, name, price, description, type, guide, is_active, emoji, warranty_days, warranty_max, name_zh, guide_zh, cost_price)
      VALUES (?, ?, ?, ?, ?, ?, ?, '📦', ?, ?, ?, ?, ?)
    `).run(v.categoryId, v.name, v.price, v.description, v.type, v.guide, v.isActive, v.warrantyDays, v.warrantyMax, v.nameZh, v.guideZh,
        v.costPrice === undefined ? null : v.costPrice).lastInsertRowid;
        for (const [key, value] of Object.entries(v.displayNames)) db.prepare(`UPDATE products SET ${key} = ? WHERE id = ?`).run(value, id);
        if (v.priceUsdtZh !== undefined) db.prepare('UPDATE products SET price_usdt_zh = ? WHERE id = ?').run(v.priceUsdtZh, id);
        if (v.descriptionZh) db.prepare('UPDATE products SET description_zh = ? WHERE id = ?').run(v.descriptionZh, id);
        require('./translateService').soon();
        require('./auditService').log(actor, 'them-san-pham', { id, name: v.name, price: v.price, ...v.displayNames });
        return id;
    },

    updateFromCms(id, input, actor) {
        const v = this.normalizeCmsInput(input);
        const existing = this.getById(id);
        const mode = input.source_price_mode === undefined ? (existing?.source_price_mode || 'auto') : String(input.source_price_mode);
        if (!['auto', 'manual'].includes(mode)) throw new Error('Chế độ giá không hợp lệ.');
        if (existing && existing.supplier_id && mode === 'auto') v.price = existing.price;
        db.prepare(`
      UPDATE products SET name = ?, price = ?, description = ?, type = ?, guide = ?, is_active = ?, category_id = ?,
        warranty_days = ?, warranty_max = ?, name_zh = ?, guide_zh = ?
      WHERE id = ?
    `).run(v.name, v.price, v.description, v.type, v.guide, v.isActive, v.categoryId, v.warrantyDays, v.warrantyMax, v.nameZh, v.guideZh, id);
        for (const [key, value] of Object.entries(v.displayNames)) db.prepare(`UPDATE products SET ${key} = ? WHERE id = ?`).run(value, id);
        if (v.priceUsdtZh !== undefined) db.prepare('UPDATE products SET price_usdt_zh = ? WHERE id = ?').run(v.priceUsdtZh, id);
        if (v.costPrice !== undefined) db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(v.costPrice, id);
        if (existing && existing.supplier_id) {
            db.prepare('UPDATE products SET source_price_mode = ? WHERE id = ?').run(mode, id);
            require('./supplierService').refreshPricing(id);
        }
        // Chủ shop sửa ô tiếng Trung (khác bản bot tự dịch) → giữ bản của chủ shop, bot không dịch đè
        if (existing && (v.nameZh || null) !== (existing.name_zh || null)) db.prepare('UPDATE products SET name_zh_src = NULL WHERE id = ?').run(id);
        if (existing && (v.guideZh || null) !== (existing.guide_zh || null)) db.prepare('UPDATE products SET guide_zh_src = NULL WHERE id = ?').run(id);
        if (v.descriptionZh !== undefined) {
            db.prepare('UPDATE products SET description_zh = ? WHERE id = ?').run(v.descriptionZh, id);
            // Chủ shop tự gõ bản tiếng Trung (khác bản bot dịch) → giữ, bot không dịch đè
            if (existing && (v.descriptionZh || null) !== (existing.description_zh || null)) db.prepare('UPDATE products SET description_zh_src = NULL WHERE id = ?').run(id);
        }
        // Xóa mô tả tiếng Việt → bỏ luôn bản tiếng Trung do bot tự dịch (không để khách Trung thấy mô tả cũ)
        if (existing && !v.description && existing.description_zh_src && (v.descriptionZh === undefined || v.descriptionZh === existing.description_zh)) {
            db.prepare('UPDATE products SET description_zh = NULL, description_zh_src = NULL WHERE id = ?').run(id);
        }
        require('./translateService').soon();
        require('./auditService').log(actor, 'sua-san-pham', {
            id, name: v.name, price: v.price, ...v.displayNames, ...(v.priceUsdtZh !== undefined ? { gia_usdt_trung: v.priceUsdtZh } : {}), is_active: v.isActive, ...(v.costPrice !== undefined ? { gia_von: v.costPrice } : {}),
        });
        return this.getById(id);
    },

    setGuide(id, guide, actor, guideZh) {
        const text = String(guide || '').trim().slice(0, 2000) || null;
        db.prepare('UPDATE products SET guide = ? WHERE id = ?').run(text, id);
        if (guideZh !== undefined) {
            const zh = String(guideZh || '').trim().slice(0, 2000) || null;
            const old = db.prepare('SELECT guide_zh FROM products WHERE id = ?').get(id);
            db.prepare('UPDATE products SET guide_zh = ? WHERE id = ?').run(zh, id);
            if (old && (old.guide_zh || null) !== zh) db.prepare('UPDATE products SET guide_zh_src = NULL WHERE id = ?').run(id);
        }
        require('./translateService').soon();
        require('./auditService').log(actor, 'sua-huong-dan', { id });
    },

    /**
     * Sửa NHIỀU sản phẩm một lúc: đổi danh mục (categoryId: số = chuyển vào, null = bỏ danh mục) và/hoặc bật/tắt bán.
     * Trả về số sản phẩm đã sửa.
     */
    bulkUpdate(rawIds, { categoryId, active } = {}, actor = null) {
        const ids = [...new Set([].concat(rawIds || []).map((x) => parseInt(x, 10)).filter((x) => Number.isSafeInteger(x) && x > 0))].slice(0, 1000);
        if (!ids.length) throw new Error('Chưa chọn sản phẩm nào (tích ô ở đầu mỗi dòng).');
        if (categoryId === undefined && active === undefined) throw new Error('Chưa chọn việc cần làm.');
        if (categoryId !== undefined && categoryId !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) {
            throw new Error('Danh mục không tồn tại.');
        }
        let n = 0;
        db.transaction(() => {
            for (const id of ids) {
                if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(id)) continue;
                if (categoryId !== undefined) db.prepare('UPDATE products SET category_id = ? WHERE id = ?').run(categoryId, id);
                if (active !== undefined) db.prepare('UPDATE products SET is_active = ? WHERE id = ?').run(active ? 1 : 0, id);
                n++;
            }
        })();
        require('./auditService').log(actor, 'sua-nhieu-san-pham', {
            so_luong: n, ids: ids.slice(0, 50).join(','),
            ...(categoryId !== undefined ? { danh_muc: categoryId === null ? '(bỏ)' : categoryId } : {}),
            ...(active !== undefined ? { ban: active ? 'bật' : 'tắt' } : {}),
        });
        return n;
    },

    toggleActive(id, actor) {
        db.prepare('UPDATE products SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?').run(id);
        const p = this.getById(id);
        require('./auditService').log(actor, p.is_active ? 'bat-san-pham' : 'tat-san-pham', { id });
        return p;
    },

    /**
     * Thêm hàng từ chữ dán/tải file: mỗi dòng một tài khoản. Bỏ dòng trống, trùng trong lần dán và
     * trùng với hàng chưa bán. Tối đa `max` dòng (vượt thì lỗi, không thêm gì).
     */
    addStockLines(productId, text, { max = 5000, cost = null } = {}, actor = null) {
        const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines.length > max) {
            throw new Error(`Tối đa ${max.toLocaleString('vi-VN')} dòng mỗi lần (bạn dán ${lines.length.toLocaleString('vi-VN')} dòng). Hãy chia nhỏ ra.`);
        }
        if (cost !== null && !(Number.isSafeInteger(cost) && cost >= 0 && cost <= 1e9)) throw new Error('Giá nhập phải là số nguyên không âm.');
        const existing = new Set(
            db.prepare('SELECT data FROM stock WHERE product_id = ? AND is_sold = 0').all(productId).map((r) => r.data)
        );
        const toAdd = [];
        let skipped = 0;
        for (const line of lines) {
            if (existing.has(line)) { skipped++; continue; }
            existing.add(line);
            toAdd.push(line);
        }
        let batchId = null;
        db.transaction(() => {
            if (!toAdd.length) return;
            if (cost !== null) {
                // Lô có giá nhập riêng: hàng cũ chưa bán (chưa ghi giá) giữ giá vốn đang dùng, rồi giá vốn chung = giá lô mới nhất
                const p = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(productId);
                if (p && p.cost_price !== null && p.cost_price !== undefined) {
                    db.prepare('UPDATE stock SET cost = ? WHERE product_id = ? AND is_sold = 0 AND cost IS NULL').run(p.cost_price, productId);
                }
                db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(cost, productId);
            }
            batchId = db.prepare('INSERT INTO stock_batches (product_id, cost, added, staff_id) VALUES (?, ?, ?, ?)')
                .run(productId, cost, toAdd.length, actor && actor.id ? actor.id : null).lastInsertRowid;
            const insert = db.prepare('INSERT INTO stock (product_id, data, cost, batch_id) VALUES (?, ?, ?, ?)');
            for (const line of toAdd) insert.run(productId, line, cost, batchId);
        })();
        require('./auditService').log(actor, 'them-hang', { product_id: productId, added: toAdd.length, skipped, ...(cost !== null ? { gia_nhap: cost } : {}) });
        return { added: toAdd.length, skipped };
    },

    /**
     * Giá vốn 1 cái (trung bình) của các tài khoản vừa lấy ra: tài khoản có giá lô thì dùng giá lô,
     * không có thì dùng giá vốn chung của sản phẩm. Thiếu cả hai → null (chưa biết giá vốn).
     */
    unitCostOf(stockRows, productId) {
        if (!stockRows || !stockRows.length) return null;
        const p = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(productId);
        const fallback = p ? p.cost_price : null;
        let sum = 0;
        for (const r of stockRows) {
            const c = r.cost !== null && r.cost !== undefined ? r.cost : fallback;
            if (c === null || c === undefined) return null;
            sum += c;
        }
        return Math.round(sum / stockRows.length);
    },

    /** Các lô đã nhập của sản phẩm (mới nhất trước) + số còn chưa bán; kèm hàng cũ không ghi lô. */
    batches(productId, limit = 50) {
        const rows = db.prepare(`
      SELECT b.*, COALESCE(s.name, s.username) AS staff_name,
        (SELECT COUNT(*) FROM stock st WHERE st.batch_id = b.id AND st.is_sold = 0) AS remaining
      FROM stock_batches b LEFT JOIN staff s ON s.id = b.staff_id
      WHERE b.product_id = ? ORDER BY b.id DESC LIMIT ?`).all(productId, limit);
        const legacy = db.prepare('SELECT COUNT(*) AS c FROM stock WHERE product_id = ? AND batch_id IS NULL AND is_sold = 0').get(productId).c;
        return { rows, legacy };
    },

    /** Hàng chưa bán của một sản phẩm; reveal=false thì che toàn bộ nội dung. */
    listStock(productId, { reveal = false, limit = 500 } = {}) {
        return db.prepare('SELECT id, data FROM stock WHERE product_id = ? AND is_sold = 0 ORDER BY id LIMIT ?')
            .all(productId, limit)
            .map((r) => ({ id: r.id, preview: reveal ? r.data : '••••••••••' }));
    },

    /** Xóa toàn bộ hàng CHƯA BÁN của một sản phẩm (hàng đã bán giữ lại để gửi lại/đối soát). */
    clearUnsoldStock(productId, actor = null) {
        const removed = db.prepare('DELETE FROM stock WHERE product_id = ? AND is_sold = 0').run(productId).changes;
        require('./auditService').log(actor, 'xoa-kho', { product_id: productId, removed });
        return removed;
    },

    stockCounts(productId) {
        return db.prepare(`
      SELECT SUM(CASE WHEN is_sold = 0 THEN 1 ELSE 0 END) AS available, COUNT(*) AS total
      FROM stock WHERE product_id = ?
    `).get(productId);
    },

    /** Xóa sản phẩm; nếu đã có đơn hoặc còn dữ liệu kho thì chỉ TẮT để không mất lịch sử/hàng. */
    removeFromCms(id, actor) {
        const hasOrders = db.prepare('SELECT 1 FROM orders WHERE product_id = ? LIMIT 1').get(id);
        const hasStock = db.prepare('SELECT 1 FROM stock WHERE product_id = ? LIMIT 1').get(id);
        const audit = require('./auditService');
        if (hasOrders || hasStock) {
            db.prepare('UPDATE products SET is_active = 0 WHERE id = ?').run(id);
            audit.log(actor, 'tat-san-pham', { id, ly_do: 'co-don-hoac-kho' });
            return 'deactivated';
        }
        db.prepare('DELETE FROM products WHERE id = ?').run(id);
        audit.log(actor, 'xoa-san-pham', { id });
        return 'deleted';
    },
};

module.exports = productService;
