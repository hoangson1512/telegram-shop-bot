/**
 * DỊCH TỰ ĐỘNG sang tiếng Trung cho khách chọn 中文: tên sản phẩm, danh mục, hướng dẫn, khuyến mãi,
 * và các tin shop gõ tay (lý do từ chối bảo hành, lý do điều chỉnh ví, tin nhắn riêng, thông báo hàng loạt).
 *
 * - Dùng dịch vụ dịch miễn phí (MyMemory, dự phòng Google; không cần key). Chỉ gửi CHỮ CỦA SHOP (tên món, hướng dẫn...),
 *   KHÔNG BAO GIỜ gửi tài khoản giao cho khách, mật khẩu, dữ liệu khách.
 * - Mỗi câu chỉ dịch 1 lần rồi lưu lại (bảng translations), lần sau dùng ngay, không cần mạng.
 * - Dịch lỗi / mất mạng → dùng nguyên bản tiếng Việt (bot vẫn chạy bình thường).
 * - Tắt được: Cài đặt → Tùy chọn bot → "Tự dịch sang tiếng Trung" (auto_translate = '0').
 *
 * Tên/hướng dẫn tiếng Trung chủ shop tự gõ trên CMS luôn được ưu tiên; bản dịch tự động chỉ điền chỗ còn trống
 * (cột *_zh_src ghi câu gốc đã dịch: chủ shop sửa tiếng Việt thì bot tự dịch lại).
 */
const db = require('../database');

db.exec(`
  CREATE TABLE IF NOT EXISTS translations (
    src TEXT NOT NULL,
    lang TEXT NOT NULL,
    out TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (src, lang)
  );
`);

const TARGET = { zh: 'zh-CN' };
const MAX_LEN = 3000;
let fetchImpl = (...a) => fetch(...a);
let overridden = false;
/** Cho test thay bằng bộ dịch giả lập. Khi chạy test mà chưa thay thì KHÔNG gọi mạng. */
function setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); overridden = !!fn; }
const networkAllowed = () => overridden || !process.env.NODE_TEST_CONTEXT;

const enabled = () => require('./settingsService').get('auto_translate', '1') !== '0';

// Chữ không cần dịch: rỗng, chỉ số/ký hiệu/emoji, hoặc đã là chữ Hán
const needsTranslate = (t) => /[A-Za-zÀ-ỹđĐ]/.test(t) && !/^[\s\p{Script=Han}\p{P}\p{S}\d]+$/u.test(t);

/** Dịch một câu (có lưu sẵn). Trả về bản dịch, hoặc null nếu không dịch được. */
async function translate(text, lang = 'zh') {
    const src = String(text || '').trim();
    if (!src || !TARGET[lang]) return null;
    if (!needsTranslate(src)) return src;
    const cached = db.prepare('SELECT out FROM translations WHERE src = ? AND lang = ?').get(src, lang);
    if (cached) return cached.out;
    if (!enabled() || src.length > MAX_LEN || !networkAllowed()) return null;
    for (const provider of PROVIDERS) {
        try {
            const out = await provider(src, TARGET[lang]);
            if (out) {
                db.prepare('INSERT OR REPLACE INTO translations (src, lang, out) VALUES (?, ?, ?)').run(src, lang, out);
                return out;
            }
        } catch (e) { /* thử dịch vụ kế tiếp */ }
    }
    return null;
}

async function getJson(url) {
    const res = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return JSON.parse(await res.text()); // trang chặn (HTML) → lỗi → thử dịch vụ khác
}

// Dịch vụ dịch miễn phí, thử lần lượt: MyMemory (ổn định, ~5.000 ký tự/ngày) → Google (có lúc chặn máy lạ)
const PROVIDERS = [
    async (src, tl) => {
        // Câu ngắn hơn 500 ký tự mới gửi MyMemory (giới hạn của dịch vụ); câu dài để Google dịch
        if (src.length > 500) return null;
        const j = await getJson('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(src) + '&langpair=vi%7C' + tl);
        const out = j && j.responseStatus === 200 && !j.quotaFinished ? String((j.responseData && j.responseData.translatedText) || '').trim() : '';
        return out && !/MYMEMORY WARNING|INVALID|QUERY LENGTH/i.test(out) ? out : null;
    },
    async (src, tl) => {
        const j = await getJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + tl + '&dt=t&q=' + encodeURIComponent(src));
        const out = j && Array.isArray(j[0]) ? j[0].map((seg) => seg && seg[0]).filter(Boolean).join('').trim() : '';
        return out || null;
    },
];

/** Dịch theo ngôn ngữ khách: tiếng Việt thì giữ nguyên; dịch lỗi thì trả nguyên văn. */
async function forLang(text, lang) {
    if (lang !== 'zh' || !text) return text;
    return (await translate(text, lang)) || text;
}

/**
 * Điền bản dịch tiếng Trung còn thiếu cho sản phẩm đang bán và danh mục.
 * Chỉ điền chỗ trống hoặc chỗ do bot tự dịch trước đó mà câu gốc đã đổi; không đụng bản chủ shop tự gõ.
 */
async function fillMissing() {
    if (!enabled()) return 0;
    let n = 0;
    const fields = [
        ['products', 'name', 'name_zh', 'name_zh_src', 'is_active = 1'],
        ['products', 'guide', 'guide_zh', 'guide_zh_src', 'is_active = 1'],
        ['products', 'promotion', 'promotion_zh', 'promotion_zh_src', 'is_active = 1'],
        ['products', 'description', 'description_zh', 'description_zh_src', 'is_active = 1'],
        ['menu_buttons', 'label', 'label_zh', 'label_zh_src', 'active = 1'],
        ['menu_buttons', 'content', 'content_zh', 'content_zh_src', 'active = 1'],
        ['support_contacts', 'note', 'note_zh', 'note_zh_src', 'active = 1'],
        ['categories', 'name', 'name_zh', 'name_zh_src', '1 = 1'],
    ];
    for (const [table, col, zh, srcCol, where] of fields) {
        const rows = db.prepare(`
            SELECT id, ${col} AS v FROM ${table}
            WHERE ${where} AND COALESCE(${col}, '') <> ''
              AND (COALESCE(${zh}, '') = '' OR (${srcCol} IS NOT NULL AND ${srcCol} <> ${col}))
        `).all();
        for (const r of rows) {
            const out = await translate(r.v, 'zh');
            if (!out) continue;
            db.prepare(`UPDATE ${table} SET ${zh} = ?, ${srcCol} = ? WHERE id = ?`).run(out, r.v, r.id);
            n++;
        }
    }
    // Lời chào chủ shop tự viết (chưa gõ bản tiếng Trung): dịch, giữ nguyên chỗ trống {name} {shop}
    const settings = require('./settingsService');
    const welcome = String(settings.get('welcome_text', '') || '').trim();
    if (welcome && !String(settings.get('welcome_text_zh', '') || '').trim() && settings.get('welcome_text_zh_auto_src', '') !== welcome) {
        const masked = welcome.replace(/\{name\}/g, '⟦1⟧').replace(/\{shop\}/g, '⟦2⟧');
        const out = await translate(masked, 'zh');
        if (out) {
            settings.set('welcome_text_zh_auto', out.replace(/⟦\s*1\s*⟧/g, '{name}').replace(/⟦\s*2\s*⟧/g, '{shop}'));
            settings.set('welcome_text_zh_auto_src', welcome);
            n++;
        }
    }
    return n;
}

/** Chạy nền: dịch phần còn thiếu khi bot khởi động và mỗi 30 phút. */
function start() {
    const run = () => fillMissing().catch((e) => console.error('🌐 Lỗi dịch tự động:', e.message));
    setTimeout(run, 10000);
    setInterval(run, 30 * 60 * 1000);
}

/** Gọi sau khi thêm/sửa sản phẩm, danh mục (không chờ). */
const soon = () => { setTimeout(() => fillMissing().catch(() => {}), 500); };

module.exports = { translate, forLang, fillMissing, start, soon, setFetch, enabled, needsTranslate };
