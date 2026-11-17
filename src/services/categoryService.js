/**
 * Danh mục sản phẩm (dùng cho CMS).
 */
const db = require('../database');
const audit = require('./auditService');

function normalize({ name, emoji, name_zh: nameZh, sort_order: sortOrder }) {
    const n = String(name || '').trim();
    if (!n || n.length > 60) throw new Error('Tên danh mục không được để trống (tối đa 60 ký tự).');
    const e = String(emoji || '').trim().slice(0, 8) || '📦';
    // Tên tiếng Trung (không bắt buộc): khách chọn 中文 thấy tên này; để trống thì thấy tên tiếng Việt
    const zh = nameZh === undefined ? undefined : String(nameZh || '').trim().slice(0, 60) || null;
    let order;
    if (sortOrder !== undefined && String(sortOrder).trim() !== '') {
        if (!/^\d{1,4}$/.test(String(sortOrder).trim())) throw new Error('Thứ tự phải là số từ 0 đến 9999 (số nhỏ hiện trước).');
        order = parseInt(sortOrder, 10);
    }
    return { name: n, emoji: e, nameZh: zh, sortOrder: order };
}

function list() {
    return db.prepare(`
        SELECT c.id, c.name, c.name_zh, c.emoji, c.sort_order,
          (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS products
        FROM categories c ORDER BY c.sort_order, c.id
    `).all();
}

function create(input, actor) {
    const v = normalize(input);
    const id = db.prepare(`INSERT INTO categories (name, emoji, name_zh, sort_order)
        VALUES (?, ?, ?, COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories)))`)
        .run(v.name, v.emoji, v.nameZh || null, v.sortOrder === undefined ? null : v.sortOrder).lastInsertRowid;
    require('./translateService').soon();
    audit.log(actor, 'them-danh-muc', { id, name: v.name });
    return id;
}

function update(id, input, actor) {
    const v = normalize(input);
    db.prepare('UPDATE categories SET name = ?, emoji = ? WHERE id = ?').run(v.name, v.emoji, id);
    if (v.nameZh !== undefined) {
        const old = db.prepare('SELECT name_zh FROM categories WHERE id = ?').get(id);
        db.prepare('UPDATE categories SET name_zh = ? WHERE id = ?').run(v.nameZh, id);
        if (old && (old.name_zh || null) !== (v.nameZh || null)) db.prepare('UPDATE categories SET name_zh_src = NULL WHERE id = ?').run(id);
    }
    require('./translateService').soon();
    if (v.sortOrder !== undefined) db.prepare('UPDATE categories SET sort_order = ? WHERE id = ?').run(v.sortOrder, id);
    audit.log(actor, 'sua-danh-muc', { id, name: v.name });
}

function remove(id, actor) {
    if (db.prepare('SELECT 1 FROM products WHERE category_id = ? LIMIT 1').get(id)) {
        throw new Error('Danh mục còn sản phẩm. Hãy chuyển sản phẩm sang danh mục khác trước khi xóa.');
    }
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    audit.log(actor, 'xoa-danh-muc', { id });
}

module.exports = { list, create, update, remove };
