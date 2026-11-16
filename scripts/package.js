#!/usr/bin/env node
/**
 * Đóng gói bot thành file .zip SẠCH để gửi cho người khác tự cài:
 *   CHỈ có mã nguồn + nút bấm + hướng dẫn. KHÔNG có: dữ liệu khách/đơn (data/), bản sao lưu (backups/),
 *   nhật ký (*.log), file bí mật (.env), thư viện đã cài (node_modules/), lịch sử git, ghi chú nội bộ.
 * Trước khi nén còn quét lại: thấy thứ giống token bot / mật khẩu ứng dụng Gmail là DỪNG, không tạo file.
 * Chạy: bấm đúp "Dieu khien bot\8. Dong goi gui nguoi khac" (hoặc: node scripts/package.js)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// Chỉ lấy những thứ này (danh sách TRẮNG: thêm file mới vào dự án không tự lọt vào gói)
const INCLUDE = ['src', 'scripts', 'Dieu khien bot', 'LICENSE', 'README.md', 'README_EN.md',
    'HUONG-DAN-CAI-DAT.md', 'package.json', 'package-lock.json', '.gitignore',
    path.join('docs', 'huong-dan-chu-shop.md')];
const SKIP_NAMES = new Set(['node_modules', '.git', 'data', 'backups', '.env', 'dist']);
const SKIP_RE = /\.(log|db|db-shm|db-wal|enc|tmp)$/i;

// Dấu hiệu bí mật: token bot Telegram, dòng KEY=giá trị của các khóa bí mật
// (ví dụ mẫu trong README như "1234567890:ABCdef..." ngắn hơn token thật nên không bị báo nhầm)
const SECRET_PATTERNS = [
    /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/,
    /^\s*GMAIL_APP_PASSWORD\s*=\s*"?[a-z]{4}\s?[a-z]{4}\s?[a-z]{4}\s?[a-z]{4}"?\s*$/m,
    /^\s*BACKUP_PASSPHRASE\s*=\s*(?!.*(your|example|vi_du|xxx|\.\.\.))\S.{11,}$/mi,
];

function copyTree(src, dest, files) {
    const st = fs.statSync(src);
    if (st.isDirectory()) {
        if (SKIP_NAMES.has(path.basename(src))) return;
        fs.mkdirSync(dest, { recursive: true });
        for (const name of fs.readdirSync(src)) copyTree(path.join(src, name), path.join(dest, name), files);
        return;
    }
    if (SKIP_NAMES.has(path.basename(src)) || SKIP_RE.test(src)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    files.push(dest);
}

/** Tìm bí mật trong các file đã chép (đọc như chữ; file UTF-16 của nút bấm cũng được đọc). */
function findSecrets(files) {
    const hits = [];
    for (const f of files) {
        const buf = fs.readFileSync(f);
        const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
        if (SECRET_PATTERNS.some((re) => re.test(text))) hits.push(f);
    }
    return hits;
}

/** Tạo thư mục gói (chưa nén). Trả về { dir, files }. */
function stage(root = ROOT, out = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-pkg-'))) {
    const dir = path.join(out, 'ShopBot');
    const files = [];
    for (const item of INCLUDE) {
        const src = path.join(root, item);
        if (fs.existsSync(src)) copyTree(src, path.join(dir, item), files);
    }
    return { dir, files };
}

function main() {
    const { dir, files } = stage();
    const leaked = findSecrets(files);
    if (leaked.length) {
        console.error('DỪNG: thấy thứ giống thông tin bí mật trong:\n' + leaked.map((f) => ' - ' + path.relative(dir, f)).join('\n'));
        process.exit(2);
    }
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const distDir = path.join(ROOT, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    const zip = path.join(distDir, `ShopBot-${day}.zip`);
    if (fs.existsSync(zip)) fs.unlinkSync(zip);
    const cp = require('child_process');
    try {
        // tar có sẵn trên Windows 10+ và Linux; "-a" + đuôi .zip = file zip chuẩn (đường dẫn dùng "/", mở được ở mọi máy)
        // Windows: dùng tar.exe của hệ thống (bsdtar, biết tạo zip), tránh tar của Git Bash
        const tar = process.platform === 'win32'
            ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
        cp.execFileSync(tar, ['-a', '-c', '-f', zip, 'ShopBot'], { cwd: path.dirname(dir), stdio: 'ignore' });
    } catch (e) {
        if (process.platform !== 'win32') throw e;
        cp.execFileSync('powershell', ['-NoProfile', '-Command',
            `Compress-Archive -Path '${dir.replace(/'/g, "''")}' -DestinationPath '${zip.replace(/'/g, "''")}' -Force`], { stdio: 'inherit' });
    }
    console.log(zip);
    return zip;
}

module.exports = { stage, findSecrets, INCLUDE, SECRET_PATTERNS };

if (require.main === module) main();
