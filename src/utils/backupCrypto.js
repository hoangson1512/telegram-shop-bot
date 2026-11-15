/**
 * Mã hoá / giải mã file sao lưu bằng AES-256-GCM (không phụ thuộc database nên script khôi phục dùng riêng được).
 *
 * Định dạng:  "SBK1" | salt(16) | iv(12) | authTag(16) | dữ liệu mã hoá
 * Khoá tạo từ passphrase bằng scrypt; GCM phát hiện cả sai mật khẩu lẫn file bị sửa.
 */
const crypto = require('crypto');

const MAGIC = Buffer.from('SBK1');

function encrypt(plain, passphrase) {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(passphrase, salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), data]);
}

/** Giải mã; ném lỗi nếu sai mật khẩu, không phải file sao lưu, hoặc file bị hỏng/sửa. */
function decrypt(buf, passphrase) {
    if (buf.length < 48 || !buf.subarray(0, 4).equals(MAGIC)) {
        throw new Error('Không phải file sao lưu hợp lệ');
    }
    const salt = buf.subarray(4, 20);
    const iv = buf.subarray(20, 32);
    const tag = buf.subarray(32, 48);
    const key = crypto.scryptSync(passphrase, salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    try {
        return Buffer.concat([decipher.update(buf.subarray(48)), decipher.final()]);
    } catch (e) {
        throw new Error('Sai mật khẩu giải mã hoặc file bị hỏng');
    }
}

module.exports = { encrypt, decrypt };
