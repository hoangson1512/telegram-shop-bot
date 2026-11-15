/**
 * Sao lưu database MÃ HOÁ (AES-256-GCM) và gửi ra ngoài máy qua Telegram.
 *
 * Vì sao mã hoá: database chứa danh sách khách và TÀI KHOẢN HÀNG TỒN. File sao lưu rời máy
 * (Telegram lưu trên server của họ) chỉ đọc được khi có BACKUP_PASSPHRASE, nên ai chỉ lấy được file
 * (kể cả Telegram hay kẻ chiếm tài khoản Telegram) cũng không đọc được dữ liệu.
 *
 * Định dạng file .enc:  "SBK1" | salt(16) | iv(12) | authTag(16) | dữ liệu mã hoá (gzip của file .db)
 * Khoá được tạo từ passphrase bằng scrypt; GCM phát hiện cả sai mật khẩu lẫn file bị sửa.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const config = require('../config');
const db = require('../database');
const { encrypt, decrypt } = require('../utils/backupCrypto');

const FILE_RE = /^shop-(\d{8})-(\d{6})\.db\.gz\.enc$/;
const TELEGRAM_MAX_BYTES = 45 * 1024 * 1024; // giới hạn gửi file của bot là 50MB, chừa lề

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const stampOf = (d) => `${dayKey(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

function backupDir() {
    const dir = config.BACKUP.DIR;
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

/** Tạo một bản sao lưu mã hoá trong thư mục backups. Trả về { file, name, size }. */
async function createBackup(now = new Date()) {
    const pass = config.BACKUP.PASSPHRASE;
    if (!pass) throw new Error('Chưa đặt BACKUP_PASSPHRASE');

    const dir = backupDir();
    const name = `shop-${stampOf(now)}.db.gz.enc`;
    const tmp = path.join(dir, `.tmp-${process.pid}-${Date.now()}.db`);
    try {
        // API sao lưu trực tuyến của SQLite: bản chụp nhất quán dù bot đang ghi dữ liệu
        await db.backup(tmp);
        const encrypted = encrypt(zlib.gzipSync(fs.readFileSync(tmp)), pass);
        const file = path.join(dir, name);
        fs.writeFileSync(file, encrypted, { mode: 0o600 });
        return { file, name, size: encrypted.length };
    } finally {
        try { fs.unlinkSync(tmp); } catch (e) { /* không có thì thôi */ }
    }
}

/** Xoá bản sao lưu cũ hơn keepDays ngày (chỉ đụng file đúng định dạng của bot). */
function pruneOld(keepDays = config.BACKUP.KEEP_DAYS, now = new Date()) {
    const dir = backupDir();
    const limit = now.getTime() - keepDays * 24 * 3600 * 1000;
    let removed = 0;
    for (const f of fs.readdirSync(dir)) {
        if (!FILE_RE.test(f)) continue;
        const full = path.join(dir, f);
        if (fs.statSync(full).mtimeMs < limit) {
            fs.unlinkSync(full);
            removed++;
        }
    }
    return removed;
}

/** Ngày (YYYYMMDD) của bản sao lưu mới nhất trong thư mục, hoặc null. */
function lastBackupDay() {
    const dir = backupDir();
    const days = fs.readdirSync(dir).map((f) => (FILE_RE.exec(f) || [])[1]).filter(Boolean).sort();
    return days.length ? days[days.length - 1] : null;
}

/** Đến giờ sao lưu chưa? (>= giờ đặt, và hôm nay chưa có bản nào; bot tắt lúc giờ đó thì bù khi bật lại) */
function isBackupDue(now, lastDay, hour = config.BACKUP.HOUR) {
    return now.getHours() >= hour && lastDay !== dayKey(now);
}

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function notify(bot, text) {
    try {
        await bot.telegram.sendMessage(config.ADMIN_ID, text, { parse_mode: 'HTML' });
    } catch (e) {
        console.error('Không báo được cho admin:', e.message);
    }
}

/**
 * Sao lưu ngay: tạo file mã hoá, dọn bản cũ, gửi lên Telegram.
 * Trả về { ok, name, size, sent, error }.
 */
async function runBackup(bot, reason = 'tự động') {
    let made;
    try {
        made = await createBackup();
    } catch (err) {
        console.error('💾 Sao lưu thất bại:', err.message);
        await notify(bot, `❗ <b>Sao lưu database THẤT BẠI</b> (${esc(reason)})\nLỗi: <code>${esc(err.message)}</code>`);
        return { ok: false, error: err.message };
    }

    let removed = 0;
    try { removed = pruneOld(); } catch (e) { console.error('💾 Không dọn được bản cũ:', e.message); }

    const kb = Math.max(1, Math.round(made.size / 1024));
    let sent = false;
    let sendError = null;
    if (made.size > TELEGRAM_MAX_BYTES) {
        sendError = `file ${kb} KB quá lớn để gửi qua Telegram (giới hạn ~45 MB)`;
    } else {
        try {
            await bot.telegram.sendDocument(
                config.BACKUP.CHAT_ID,
                { source: made.file, filename: made.name },
                {
                    caption:
                        `🔐 Sao lưu database (đã mã hoá AES-256)\n` +
                        `🕒 ${new Date().toLocaleString('vi-VN')} · ${kb} KB · ${reason}\n` +
                        `Cần BACKUP_PASSPHRASE để giải mã. Lưu file này ở nơi an toàn.`,
                }
            );
            sent = true;
        } catch (err) {
            sendError = err.description || err.message;
        }
    }

    console.log(`💾 Đã sao lưu ${made.name} (${kb} KB)${sent ? ', đã gửi Telegram' : ''}${removed ? `, dọn ${removed} bản cũ` : ''}.`);
    if (!sent) {
        await notify(
            bot,
            `⚠️ <b>Đã sao lưu trên máy nhưng KHÔNG gửi được ra ngoài</b>\n` +
                `File: <code>backups/${esc(made.name)}</code>\nLý do: ${esc(sendError)}\n` +
                `Nếu máy hỏng thì bản này cũng mất, hãy kiểm tra BACKUP_CHAT_ID.`
        );
    }
    return { ok: true, name: made.name, size: made.size, sent, error: sendError };
}

/** Bật lịch sao lưu hằng ngày. */
function start(bot) {
    if (!config.BACKUP.PASSPHRASE) {
        console.log('💾 Chưa đặt BACKUP_PASSPHRASE -> TẮT sao lưu tự động (bắt buộc có mật khẩu để mã hoá).');
        return;
    }
    let running = false;
    const check = async () => {
        if (running) return;
        if (!isBackupDue(new Date(), lastBackupDay())) return;
        running = true;
        try {
            await runBackup(bot, 'tự động hằng ngày');
        } finally {
            running = false;
        }
    };
    console.log(`💾 Bật sao lưu mã hoá hằng ngày (sau ${config.BACKUP.HOUR}h), giữ ${config.BACKUP.KEEP_DAYS} ngày trên máy.`);
    setTimeout(check, 20 * 1000); // đợi bot khởi động xong; bù bản bị lỡ nếu bot tắt đúng giờ sao lưu
    setInterval(check, 60 * 1000);
}

module.exports = { start, runBackup, createBackup, pruneOld, lastBackupDay, isBackupDue, encrypt, decrypt, dayKey, FILE_RE };
