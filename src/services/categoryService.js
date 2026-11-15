/**
 * Danh mục sản phẩm (dùng cho CMS).
 */
const db = require('../database');
const audit = require('./auditService');

function normalize({ name, emoji }) {
    const n = String(name || '').trim();
    if (!n || n.length > 60) throw new Error('Tên danh mục không được để trống (tối đa 60 ký tự).');
    const e = String(emoji || '').trim().slice(0, 8) || '📦';
    return { name: n, emoji: e };
}

function list() {
    return db.prepare(`
        SELECT c.id, c.name, c.emoji, c.sort_order,
          (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS products
        FROM categories c ORDER BY c.sort_order, c.id
    `).all();
}

function create(input, actor) {
    const v = normalize(input);
    const id = db.prepare('INSERT INTO categories (name, emoji, sort_order) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM categories))')
        .run(v.name, v.emoji).lastInsertRowid;
    audit.log(actor, 'them-danh-muc', { id, name: v.name });
    return id;
}

function update(id, input, actor) {
    const v = normalize(input);
    db.prepare('UPDATE categories SET name = ?, emoji = ? WHERE id = ?').run(v.name, v.emoji, id);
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
