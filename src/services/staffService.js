/**
 * Tài khoản đăng nhập CMS: Chủ shop (owner) và Nhân viên (staff).
 */
const db = require('../database');
const auth = require('../cms/auth');
const audit = require('./auditService');

const ROLES = ['owner', 'staff'];

function publicView(row) {
    if (!row) return null;
    const { password_hash, ...rest } = row; // eslint-disable-line no-unused-vars
    return rest;
}

/** Dùng khi đăng nhập: có kèm password_hash. KHÔNG trả ra giao diện. */
function findByUsername(username) {
    return db.prepare('SELECT * FROM staff WHERE username = ?').get(String(username || '').trim());
}

function findById(id) {
    return publicView(db.prepare('SELECT * FROM staff WHERE id = ?').get(id));
}

function list() {
    return db.prepare('SELECT * FROM staff ORDER BY role = \'owner\' DESC, id').all().map(publicView);
}

function ownerExists() {
    return !!db.prepare("SELECT 1 FROM staff WHERE role = 'owner' AND active = 1 LIMIT 1").get();
}

function validatePassword(password) {
    if (typeof password !== 'string' || password.length < 10) {
        throw new Error('Mật khẩu tối thiểu 10 ký tự');
    }
}

function create({ username, password, role, name, telegramId }, actor) {
    username = String(username || '').trim();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
        throw new Error('Tên đăng nhập 3–32 ký tự (chữ, số, dấu . _ -)');
    }
    validatePassword(password);
    if (!ROLES.includes(role)) throw new Error('Giá trị cấp không hợp lệ (owner hoặc staff)');
    if (findByUsername(username)) throw new Error('Tên đăng nhập đã tồn tại');

    const tg = telegramId ? parseInt(telegramId, 10) : null;
    if (telegramId && !Number.isSafeInteger(tg)) throw new Error('ID Telegram phải là số');

    const info = db.prepare(`
        INSERT INTO staff (username, password_hash, role, name, telegram_id, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(username, auth.hashPassword(password), role, name || null, tg, actor ? actor.id : null);

    audit.log(actor || null, 'tao-nhan-vien', { username, role });
    return findById(info.lastInsertRowid);
}

/** Không cho khóa hoặc hạ cấp chủ shop đang hoạt động cuối cùng (tránh tự khóa mình khỏi CMS). */
function guardLastOwner(id) {
    const target = db.prepare('SELECT role, active FROM staff WHERE id = ?').get(id);
    if (!target) throw new Error('Không tìm thấy tài khoản.');
    if (target.role !== 'owner' || !target.active) return;
    const others = db.prepare("SELECT COUNT(*) AS c FROM staff WHERE role = 'owner' AND active = 1 AND id != ?").get(id).c;
    if (others === 0) throw new Error('Không thể khóa hoặc hạ cấp chủ shop cuối cùng. Hãy tạo thêm một chủ shop trước.');
}

const endSessions = (id) => db.prepare('DELETE FROM cms_sessions WHERE staff_id = ?').run(id);

function setActive(id, active, actor) {
    if (!active) guardLastOwner(id);
    db.prepare('UPDATE staff SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
    if (!active) endSessions(id);
    audit.log(actor || null, active ? 'mo-khoa-nhan-vien' : 'khoa-nhan-vien', { id });
}

function setRole(id, role, actor) {
    if (!ROLES.includes(role)) throw new Error('Giá trị cấp không hợp lệ (owner hoặc staff)');
    if (role !== 'owner') guardLastOwner(id);
    db.prepare('UPDATE staff SET role = ? WHERE id = ?').run(role, id);
    audit.log(actor || null, 'doi-cap-nhan-vien', { id, role });
}

function setPassword(id, plain, actor) {
    validatePassword(plain);
    if (!findById(id)) throw new Error('Không tìm thấy tài khoản.');
    db.prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(auth.hashPassword(plain), id);
    endSessions(id); // đăng xuất mọi nơi đang dùng mật khẩu cũ
    audit.log(actor || null, 'dat-lai-mat-khau', { id });
}

function update(id, { name, telegramId }, actor) {
    const tg = telegramId ? parseInt(telegramId, 10) : null;
    if (telegramId && !Number.isSafeInteger(tg)) throw new Error('ID Telegram phải là số');
    db.prepare('UPDATE staff SET name = ?, telegram_id = ? WHERE id = ?').run(String(name || '').trim().slice(0, 60) || null, tg, id);
    audit.log(actor || null, 'sua-nhan-vien', { id });
}

module.exports = {
    create, findByUsername, findById, list, ownerExists, validatePassword, setActive, setRole, setPassword, update, ROLES,
};
