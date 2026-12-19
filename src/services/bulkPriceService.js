// Xem trước chỉ đọc; lưu toàn bộ trong một giao dịch, từ chối nếu giá đã đổi.
const db = require('../database');
const sup = require('./supplierService');

const operations = {
    keep: 'Giữ giá hiện tại', set: 'Đặt cùng một giá',
    add: 'Tăng theo số tiền', subtract: 'Giảm theo số tiền',
    add_percent: 'Tăng theo %', subtract_percent: 'Giảm theo %',
};

function normalizeIds(raw) {
    const values = [].concat(raw || []);
    if (!values.length || values.length > 1000) throw new Error('Chọn từ 1 đến 1.000 sản phẩm.');
    if (values.some(x => !/^[1-9]\d*$/.test(String(x)) || !Number.isSafeInteger(Number(x)))) throw new Error('Mã sản phẩm không hợp lệ.');
    return [...new Set(values.map(Number))].sort((a, b) => a - b);
}

function normalizeOptions(input) {
    const mode = String(input.mode || '');
    if (!['auto', 'manual'].includes(mode)) throw new Error('Chọn cách tính giá bán.');
    if (mode === 'auto') return { mode, operation: 'keep', value: 0 };
    const operation = String(input.operation || '');
    if (!Object.hasOwn(operations, operation)) throw new Error('Chọn thao tác sửa giá hợp lệ.');
    if (operation === 'keep') return { mode, operation, value: 0 };
    const raw = String(input.value ?? '').trim();
    let value;
    if (operation.endsWith('_percent')) {
        if (!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(raw)) throw new Error('Phần trăm tối đa 2 số lẻ, ví dụ 5 hoặc 2,50.');
        const [whole, fraction = ''] = raw.replace(',', '.').split('.');
        value = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
        if (value > 1000000 || (operation === 'subtract_percent' && value > 10000)) throw new Error('Giảm tối đa 100%, tăng tối đa 10.000%.');
    } else {
        if (!/^(\d+|\d{1,3}([.,]\d{3})+)$/.test(raw)) throw new Error('Nhập số tiền nguyên không âm, ví dụ 60000 hoặc 60.000.');
        value = Number(raw.replace(/[.,]/g, ''));
        if (!Number.isSafeInteger(value) || value > 1e9) throw new Error('Số tiền tối đa 1 tỷ đồng.');
    }
    return { mode, operation, value };
}

function automaticPrice(p) {
    if (!p.supplier_id) throw new Error(`Sản phẩm #${p.id} không nối nguồn: hãy chọn giá tự đặt hoặc chỉ chọn sản phẩm nối nguồn.`);
    const sources = sup.sourcesFor(p);
    const primary = sources[0];
    const cheapest = sources.filter(x => x.stock > 0 && x.price !== null).sort((a, b) => a.price - b.price)[0];
    const chosen = primary.stock > 0 && primary.price !== null ? primary : (cheapest || primary);
    const supplier = chosen.supplier || sup.get(p.supplier_id);
    if (!supplier || chosen.price == null) throw new Error(`Sản phẩm #${p.id} chưa có giá nguồn, cần đồng bộ nguồn trước.`);
    const markup = sup.markupFor(p, supplier);
    return sup.sellPrice(chosen.price, markup.type, markup.value);
}

function rowsFor(ids, options) {
    return ids.map(id => {
        const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
        if (!p) throw new Error(`Sản phẩm #${id} không còn tồn tại. Hãy chọn lại.`);
        let price = p.price;
        const { operation, value } = options;
        if (options.mode === 'auto') price = automaticPrice(p);
        else if (operation === 'set') price = value;
        else if (operation === 'add') price += value;
        else if (operation === 'subtract') price -= value;
        else if (operation.endsWith('_percent')) {
            // Làm tròn đến đồng, nửa đồng làm tròn lên; không sai số số thực.
            const factor = 10000 + (operation === 'add_percent' ? value : -value);
            price = Number((BigInt(p.price) * BigInt(factor) + 5000n) / 10000n);
        }
        if (!Number.isSafeInteger(price) || price < 0 || price > 1e9) throw new Error(`Giá mới của sản phẩm #${id} phải từ 0 đến 1 tỷ đồng.`);
        return {
            id, name: p.name, oldPrice: p.price, newPrice: price,
            oldMode: p.supplier_id ? p.source_price_mode : 'manual', newMode: options.mode,
            supplierId: p.supplier_id, supplierItemId: p.supplier_item_id,
            cost: p.cost_price, priceUsdtZh: p.price_usdt_zh,
        };
    });
}

function preview(rawIds, input) {
    const ids = normalizeIds(rawIds);
    const options = normalizeOptions(input);
    return { ids, options, rows: rowsFor(ids, options) };
}

function apply(draft, actor) {
    return db.transaction(() => {
        const current = rowsFor(draft.ids, draft.options);
        if (JSON.stringify(current) !== JSON.stringify(draft.rows)) throw new Error('Giá hoặc thông tin sản phẩm đã thay đổi. Hãy xem trước lại, chưa lưu sản phẩm nào.');
        const update = db.prepare('UPDATE products SET price = ?, source_price_mode = ? WHERE id = ?');
        for (const row of current) update.run(row.newPrice, row.supplierId ? row.newMode : 'auto', row.id);
        require('./auditService').log(actor, 'sua-gia-hang-loat', { options: draft.options, products: current });
        return current.length;
    })();
}

module.exports = { operations, normalizeIds, preview, apply };
