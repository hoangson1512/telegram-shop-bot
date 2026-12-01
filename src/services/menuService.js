/**
 * Menu bot do chủ shop tự sửa trên trang quản lý:
 *  - Lời chào (tiếng Việt; tiếng Trung tự gõ hoặc bot tự dịch). Chỗ trống {name} = tên khách, {shop} = tên shop.
 *  - Nút tùy chỉnh: 'info' (bấm hiện nội dung, vd "Cách đăng nhập nick") hoặc 'link' (mở video / nhóm / chat hỗ trợ).
 */
const db = require('../database');
const settings = require('./settingsService');

const MAX_BUTTONS = 20;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ───────────── Lời chào ─────────────

/** Lời chào chủ shop tự viết theo ngôn ngữ (chưa thay {name}/{shop}); '' = dùng lời chào mặc định. */
function welcomeTemplate(lang) {
    const vi = String(settings.get('welcome_text', '') || '').trim();
    if (!vi) return '';
    if (lang !== 'zh') return vi;
    const manual = String(settings.get('welcome_text_zh', '') || '').trim();
    if (manual) return manual;
    // Bản bot tự dịch: chỉ dùng khi đúng là dịch từ lời chào hiện tại
    const auto = String(settings.get('welcome_text_zh_auto', '') || '').trim();
    return auto && settings.get('welcome_text_zh_auto_src', '') === vi ? auto : vi;
}

/** Lời chào đã điền tên khách / tên shop (HTML đã escape), hoặc null nếu chủ shop chưa viết. */
function welcomeText(lang, { name, shop }) {
    const tpl = welcomeTemplate(lang);
    if (!tpl) return null;
    return esc(tpl).replace(/\{name\}/g, `<b>${esc(name || '')}</b>`).replace(/\{shop\}/g, `<b>${esc(shop || '')}</b>`);
}

function saveWelcome({ text, textZh }, actor) {
    const vi = String(text || '').trim().slice(0, 1500);
    const zh = String(textZh || '').trim().slice(0, 1500);
    settings.set('welcome_text', vi);
    settings.set('welcome_text_zh', zh);
    require('./auditService').log(actor, 'sua-loi-chao', { do_dai: vi.length, tieng_trung: zh ? 'tự gõ' : 'tự dịch' });
    require('./translateService').soon();
}

// ───────────── Nút tùy chỉnh ─────────────

const list = ({ activeOnly = false } = {}) => db.prepare(
    `SELECT * FROM menu_buttons ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY sort_order, id`).all();
const get = (id) => db.prepare('SELECT * FROM menu_buttons WHERE id = ?').get(id);

function normalize(input) {
    const label = String(input.label || '').trim().slice(0, 40);
    if (!label) throw new Error('Đặt tên cho nút (tối đa 40 ký tự), ví dụ "❓ Cách đăng nhập nick".');
    const kind = input.kind === 'link' ? 'link' : 'info';
    const content = String(input.content || '').trim().slice(0, 3500);
    const url = String(input.url || '').trim();
    if (kind === 'info' && !content) throw new Error('Nút thông tin cần có nội dung (khách bấm vào sẽ thấy nội dung này).');
    if (kind === 'link' && !/^https?:\/\/[^\s<>"]+\.[^\s<>"]+$/i.test(url)) {
        throw new Error('Nút link cần đường link bắt đầu bằng https://, ví dụ https://t.me/hotro hoặc https://youtube.com/...');
    }
    const sort = parseInt(input.sort_order, 10);
    return {
        label, kind, content: kind === 'info' ? content : null, url: kind === 'link' ? url : null,
        labelZh: String(input.label_zh || '').trim().slice(0, 40) || null,
        contentZh: kind === 'info' ? (String(input.content_zh || '').trim().slice(0, 3500) || null) : null,
        sort: Number.isSafeInteger(sort) ? Math.max(0, Math.min(sort, 999)) : 0,
        active: input.active === '1' || input.active === 1 || input.active === true ? 1 : 0,
    };
}

function create(input, actor) {
    if (db.prepare('SELECT COUNT(*) AS c FROM menu_buttons').get().c >= MAX_BUTTONS) throw new Error(`Tối đa ${MAX_BUTTONS} nút tùy chỉnh.`);
    const v = normalize({ active: '1', ...input });
    const id = db.prepare(`INSERT INTO menu_buttons (label, label_zh, kind, content, content_zh, url, sort_order, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(v.label, v.labelZh, v.kind, v.content, v.contentZh, v.url, v.sort, v.active).lastInsertRowid;
    require('./auditService').log(actor, 'them-nut-menu', { id, nut: v.label, loai: v.kind });
    require('./translateService').soon();
    return id;
}

function update(id, input, actor) {
    const old = get(id);
    if (!old) throw new Error('Không tìm thấy nút.');
    const v = normalize(input);
    db.prepare(`UPDATE menu_buttons SET label = ?, label_zh = ?, kind = ?, content = ?, content_zh = ?, url = ?, sort_order = ?, active = ? WHERE id = ?`)
        .run(v.label, v.labelZh, v.kind, v.content, v.contentZh, v.url, v.sort, v.active, id);
    // Chủ shop tự sửa bản tiếng Trung (khác bản bot dịch) → giữ, không dịch đè
    if ((v.labelZh || null) !== (old.label_zh || null)) db.prepare('UPDATE menu_buttons SET label_zh_src = NULL WHERE id = ?').run(id);
    if ((v.contentZh || null) !== (old.content_zh || null)) db.prepare('UPDATE menu_buttons SET content_zh_src = NULL WHERE id = ?').run(id);
    require('./auditService').log(actor, 'sua-nut-menu', { id, nut: v.label });
    require('./translateService').soon();
}

function remove(id, actor) {
    const n = db.prepare('DELETE FROM menu_buttons WHERE id = ?').run(id).changes;
    if (n) require('./auditService').log(actor, 'xoa-nut-menu', { id });
    return n > 0;
}

const labelOf = (b, lang) => (lang === 'zh' && b.label_zh ? b.label_zh : b.label);
const contentOf = (b, lang) => (lang === 'zh' && b.content_zh ? b.content_zh : b.content) || '';

// Nhận diện tên nút giá sỉ cũ, bỏ qua biểu tượng, dấu câu và khác biệt chữ hoa.
function isWholesaleButton(button) {
    const normalized = (value) => String(value || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return [button.label, button.label_zh].some(value => ['giásỉchođạilý', '代理批发价'].includes(normalized(value)));
}

function wholesale() {
    return {
        content: settings.get('wholesale_content', 'Liên hệ admin để được tư vấn và nhận giá sỉ tốt nhất cho đại lý.'),
        telegram: settings.get('wholesale_telegram', ''),
        zalo: settings.get('wholesale_zalo', ''),
        wechat: settings.get('wholesale_wechat', ''),
    };
}

function saveWholesale(input, actor) {
    const support = require('./supportService');
    const values = {
        content: String(input.content || '').trim().slice(0, 2000),
        telegram: support.normTelegram(input.telegram) || '',
        zalo: support.normZalo(input.zalo) || '',
        wechat: String(input.wechat || '').trim().slice(0, 100),
    };
    if (!values.content) throw new Error('Nhập nội dung giới thiệu giá sỉ cho đại lý.');
    db.transaction(() => {
        for (const [key, value] of Object.entries(values)) settings.set('wholesale_' + key, value, actor);
    })();
}

module.exports = { isWholesaleButton, wholesale, saveWholesale, welcomeTemplate, welcomeText, saveWelcome, list, get, create, update, remove, labelOf, contentOf, MAX_BUTTONS };
