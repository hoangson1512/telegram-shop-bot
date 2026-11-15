#!/usr/bin/env node
/**
 * Giải mã file sao lưu (.db.gz.enc) thành file database dùng được.
 *
 * Cách dùng:
 *   node scripts/restore-backup.js <file.db.gz.enc> <file-ra.db>
 * Mật khẩu lấy từ biến môi trường BACKUP_PASSPHRASE (hoặc file .env); nếu không có thì sẽ hỏi.
 *
 * Khôi phục vào bot: TẮT bot trước, chép file .db ra làm data/shop.db (xoá shop.db-wal và shop.db-shm
 * cũ nếu có), rồi bật lại bot. Script này KHÔNG tự ghi đè data/shop.db.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function ask(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a); }));
}

async function main() {
    const [input, output] = process.argv.slice(2);
    if (!input || !output) {
        console.error('Cách dùng: node scripts/restore-backup.js <file.db.gz.enc> <file-ra.db>');
        process.exit(1);
    }
    if (fs.existsSync(output)) {
        console.error(`File "${output}" đã tồn tại, không ghi đè. Hãy chọn tên khác.`);
        process.exit(1);
    }

    const { decrypt } = require('../src/utils/backupCrypto');

    const pass = process.env.BACKUP_PASSPHRASE || (await ask('Nhập BACKUP_PASSPHRASE: '));
    const plain = zlib.gunzipSync(decrypt(fs.readFileSync(input), pass));
    fs.writeFileSync(output, plain, { mode: 0o600 });
    console.log(`Đã giải mã: ${output} (${Math.round(plain.length / 1024)} KB)`);
    console.log('Nhớ TẮT bot trước khi chép file này thành data/shop.db.');
}

main().then(() => process.exit(0)).catch((e) => {
    console.error('Lỗi:', e.message);
    process.exit(1);
});
