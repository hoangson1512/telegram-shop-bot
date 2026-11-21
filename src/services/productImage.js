/**
 * Ảnh sản phẩm: chủ shop tải lên trên trang sửa sản phẩm (trình duyệt tự thu nhỏ trước khi gửi).
 * Bot dùng ảnh khi khách bấm vào sản phẩm và khi đăng "hàng về" lên kênh.
 * Lưu trong database (sao lưu có luôn ảnh). Gửi Telegram lần đầu thì nhớ mã ảnh (file_id) để lần sau gửi nhanh.
 */
const db = require('../database');

const MAX_BYTES = 1500 * 1024;
const TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47] };

function isWebp(buf) {
    return buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
}

/** data:image/...;base64,... → { mime, buf }. Ném lỗi tiếng Việt nếu không phải ảnh hợp lệ. */
function parseDataUrl(raw) {
    const m = String(raw || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
    if (!m) throw new Error('Hãy chọn một ảnh (JPG, PNG hoặc WEBP).');
    const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (!buf.length) throw new Error('Ảnh trống.');
    if (buf.length > MAX_BYTES) throw new Error('Ảnh quá lớn (tối đa 1,5 MB). Hãy chọn ảnh nhỏ hơn.');
    const mime = m[1];
    const sig = TYPES[mime];
    const ok = mime === 'image/webp' ? isWebp(buf) : sig.every((b, i) => buf[i] === b);
    if (!ok) throw new Error('File không phải ảnh hợp lệ.');
    return { mime, buf };
}

function set(productId, dataUrl, actor) {
    const { mime, buf } = parseDataUrl(dataUrl);
    if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId)) throw new Error('Không tìm thấy sản phẩm.');
    db.prepare(`INSERT INTO product_images (product_id, mime, data, tg_file_id, updated_at) VALUES (?, ?, ?, NULL, CURRENT_TIMESTAMP)
        ON CONFLICT(product_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, tg_file_id = NULL, updated_at = CURRENT_TIMESTAMP`)
        .run(productId, mime, buf);
    require('./auditService').log(actor, 'doi-anh-san-pham', { id: productId, kb: Math.round(buf.length / 1024) });
}

function remove(productId, actor) {
    const n = db.prepare('DELETE FROM product_images WHERE product_id = ?').run(productId).changes;
    if (n) require('./auditService').log(actor, 'xoa-anh-san-pham', { id: productId });
    return n > 0;
}

const get = (productId) => db.prepare('SELECT * FROM product_images WHERE product_id = ?').get(productId);
const info = (productId) => db.prepare('SELECT product_id, mime, updated_at, LENGTH(data) AS size FROM product_images WHERE product_id = ?').get(productId);

/** Ảnh để gửi Telegram: mã ảnh đã nhớ, hoặc dữ liệu ảnh. null nếu chưa có ảnh. */
function photoInput(productId) {
    const img = get(productId);
    if (!img) return null;
    return img.tg_file_id || { source: img.data, filename: 'product.' + (img.mime.split('/')[1] || 'jpg') };
}

/** Nhớ mã ảnh Telegram vừa gửi (lần sau không phải tải lên lại). */
function remember(productId, msg) {
    const photos = msg && Array.isArray(msg.photo) ? msg.photo : null;
    const id = photos && photos.length ? photos[photos.length - 1].file_id : null;
    if (id) db.prepare('UPDATE product_images SET tg_file_id = ? WHERE product_id = ? AND tg_file_id IS NULL').run(id, productId);
}

/**
 * Gửi ảnh sản phẩm kèm chú thích. `send(photo)` là hàm gửi (ctx.replyWithPhoto / telegram.sendPhoto).
 * Mã ảnh cũ hết hạn → xóa mã và gửi lại bằng dữ liệu ảnh. Không có ảnh → trả null.
 */
async function sendWith(productId, send) {
    const input = photoInput(productId);
    if (!input) return null;
    try {
        const msg = await send(input);
        remember(productId, msg);
        return msg || true;
    } catch (err) {
        if (typeof input !== 'string') throw err;
        db.prepare('UPDATE product_images SET tg_file_id = NULL WHERE product_id = ?').run(productId);
        const msg = await send(photoInput(productId));
        remember(productId, msg);
        return msg || true;
    }
}

const CAPTION_MAX = 1024; // giới hạn chú thích ảnh của Telegram

module.exports = { parseDataUrl, set, remove, get, info, photoInput, remember, sendWith, MAX_BYTES, CAPTION_MAX };
