/**
 * NGƯỜI HỖ TRỢ (nhiều người) — chủ shop thêm trên trang quản lý (Menu bot → Người hỗ trợ).
 * Mỗi người: tên, Telegram (@username / link t.me), Zalo (số điện thoại / link zalo.me), ghi chú (vd "Hỗ trợ 8h–22h").
 * Bot chỉ hiện liên hệ bằng NÚT BẤM (không in số điện thoại / link ra chữ).
 * Chưa thêm ai → dùng liên hệ cũ trong Cài đặt (1 Telegram + 1 link Zalo).
 */
const db = require('../database');
const config = require('../config');
const i18n = require('../i18n');
const settings = require('./settingsService');

const MAX = 10;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** "@abc", "abc", "t.me/abc", "https://t.me/abc" → "@abc" (null nếu sai). */
function normTelegram(raw) {
    let s = String(raw || '').trim();
    if (!s) return null;
    s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?(t|telegram)\.me\//i, '').replace(/^@/, '').replace(/\/+$/, '');
    if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s)) throw new Error('Telegram phải là tên người dùng (vd @hotro_shop hoặc https://t.me/hotro_shop).');
    return '@' + s;
}

/** Số điện thoại "0912 345 678" / "+84912345678" hoặc link "https://zalo.me/..." → link zalo.me (null nếu trống). */
function normZalo(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/^https:\/\/(zalo\.me|chat\.zalo\.me)\/\S+$/i.test(s)) return s;
    const phone = s.replace(/[\s.\-()]/g, '').replace(/^\+?84/, '0');
    if (/^0\d{9,10}$/.test(phone)) return 'https://zalo.me/' + phone;
    throw new Error('Zalo phải là số điện thoại (vd 0912345678) hoặc link https://zalo.me/...');
}

const list = ({ activeOnly = false } = {}) => db.prepare(
    `SELECT * FROM support_contacts ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY sort_order, id`).all();

function managementList() {
    const rows = list();
    if (config.SUPPORT_CONTACT || config.ZALO_URL) rows.push({
        id: 'owner', name: settings.get('support_name', 'Chủ shop'),
        telegram: config.SUPPORT_CONTACT, zalo: config.ZALO_URL,
        note: settings.get('support_note', ''), note_zh: settings.get('support_note_zh', ''),
        sort_order: Number(settings.get('support_sort', '999')),
        active: settings.get('support_active', '1') === '1' ? 1 : 0,
    });
    return rows.sort((a, b) => a.sort_order - b.sort_order);
}

function saveOwner(input, actor) {
    const telegram = normTelegram(input.telegram) || '';
    const zalo = normZalo(input.zalo) || '';
    // Form cũ chỉ có Telegram/Zalo vẫn được chấp nhận khi nâng cấp.
    const v = input.name === undefined ? null : normalize(input);
    db.transaction(() => {
        settings.set('support_contact', telegram, actor);
        settings.set('zalo_url', zalo, actor);
        if (v) {
            settings.set('support_name', v.name, actor);
            settings.set('support_note', v.note || '', actor);
            settings.set('support_note_zh', v.noteZh || '', actor);
            settings.set('support_sort', v.sort, actor);
            settings.set('support_active', v.active, actor);
        }
    })();
    settings.applyToConfig();
}

function normalize(input) {
    const name = String(input.name || '').trim().slice(0, 40);
    if (!name) throw new Error('Nhập tên người hỗ trợ (vd "Admin Lan").');
    const telegram = normTelegram(input.telegram);
    const zalo = normZalo(input.zalo);
    if (!telegram && !zalo) throw new Error('Nhập ít nhất Telegram hoặc Zalo của người hỗ trợ.');
    const sort = parseInt(input.sort_order, 10);
    return {
        name, telegram, zalo,
        note: String(input.note || '').trim().slice(0, 100) || null,
        noteZh: String(input.note_zh || '').trim().slice(0, 100) || null,
        sort: Number.isSafeInteger(sort) ? Math.max(0, Math.min(sort, 999)) : 0,
        active: input.active === '1' || input.active === 1 || input.active === true ? 1 : 0,
    };
}

function create(input, actor) {
    if (db.prepare('SELECT COUNT(*) AS c FROM support_contacts').get().c >= MAX) throw new Error(`Tối đa ${MAX} người hỗ trợ.`);
    const v = normalize({ active: '1', ...input });
    const id = db.prepare('INSERT INTO support_contacts (name, telegram, zalo, note, note_zh, sort_order, active) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(v.name, v.telegram, v.zalo, v.note, v.noteZh, v.sort, v.active).lastInsertRowid;
    require('./auditService').log(actor, 'them-nguoi-ho-tro', { id, ten: v.name });
    require('./translateService').soon();
    return id;
}

function update(id, input, actor) {
    const old = db.prepare('SELECT * FROM support_contacts WHERE id = ?').get(id);
    if (!old) throw new Error('Không tìm thấy người hỗ trợ.');
    const v = normalize(input);
    db.prepare('UPDATE support_contacts SET name = ?, telegram = ?, zalo = ?, note = ?, note_zh = ?, sort_order = ?, active = ? WHERE id = ?')
        .run(v.name, v.telegram, v.zalo, v.note, v.noteZh, v.sort, v.active, id);
    if ((v.noteZh || null) !== (old.note_zh || null)) db.prepare('UPDATE support_contacts SET note_zh_src = NULL WHERE id = ?').run(id);
    require('./auditService').log(actor, 'sua-nguoi-ho-tro', { id, ten: v.name });
    require('./translateService').soon();
}

function remove(id, actor) {
    const n = db.prepare('DELETE FROM support_contacts WHERE id = ?').run(id).changes;
    if (n) require('./auditService').log(actor, 'xoa-nguoi-ho-tro', { id });
    return n > 0;
}

const tgUrl = (u) => (u ? `https://t.me/${u.replace(/^@/, '')}` : null);

/** Liên hệ đang dùng: danh sách người hỗ trợ; chưa có ai thì liên hệ cũ trong Cài đặt. */
function contacts(lang = 'vi') {
    const rows = list({ activeOnly: true });
    const people = rows.map((r) => ({
            name: r.name, note: (lang === 'zh' && r.note_zh ? r.note_zh : r.note) || '',
            telegram: tgUrl(r.telegram), zalo: r.zalo,
        }));
    const tg = String(config.SUPPORT_CONTACT || '').trim();
    const legacy = {
        name: settings.get('support_name', people.length ? (lang === 'zh' ? '店主' : 'Chủ shop') : ''),
        note: settings.get(lang === 'zh' ? 'support_note_zh' : 'support_note', '') || settings.get('support_note', ''),
        telegram: /^@[A-Za-z0-9_]{5,}$/.test(tg) ? tgUrl(tg) : null,
        zalo: /^https:\/\/\S+$/.test(config.ZALO_URL || '') ? config.ZALO_URL : null,
    };
    if (people.some(c => c.telegram && c.telegram.toLowerCase() === legacy.telegram?.toLowerCase())) legacy.telegram = null;
    if (people.some(c => c.zalo && c.zalo === legacy.zalo)) legacy.zalo = null;
    if (settings.get('support_active', '1') === '1' && (legacy.telegram || legacy.zalo)) {
        const sort = Number(settings.get('support_sort', '999'));
        const index = rows.findIndex(r => r.sort_order > sort);
        people.splice(index < 0 ? people.length : index, 0, legacy);
    }
    return people;
}

/** Nút liên hệ: mỗi người một hàng (Telegram, Zalo). */
function buttonRows(lang = 'vi') {
    const { Markup } = require('telegraf');
    return contacts(lang).map((c) => {
        const row = [];
        if (c.telegram) row.push(Markup.button.url(c.name ? `✈️ ${c.name}` : '💬 Telegram', c.telegram));
        if (c.zalo) row.push(Markup.button.url(c.name ? `💬 Zalo ${c.name}` : '💬 Zalo', c.zalo));
        return row;
    }).filter((r) => r.length);
}

/** Danh sách người hỗ trợ dạng chữ (tên + ghi chú, không có số điện thoại/link). '' nếu không có tên. */
function namesText(lang = 'vi') {
    const named = contacts(lang).filter((c) => c.name);
    if (!named.length) return '';
    return '\n\n' + named.map((c) => `👤 <b>${esc(c.name)}</b>${c.note ? ' — ' + esc(c.note) : ''}`).join('\n');
}

module.exports = { managementList, saveOwner, list, create, update, remove, contacts, buttonRows, namesText, normTelegram, normZalo, MAX };
