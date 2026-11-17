/**
 * Gửi thông báo hàng loạt cho khách qua bot.
 * - Giãn cách theo tốc độ (mặc định 20 tin/giây, dưới giới hạn của Telegram).
 * - Khách chặn bot hay lỗi lẻ không làm dừng; Telegram báo "chậm lại" (429) thì đợi rồi thử lại một lần.
 * - Gửi dạng chữ thường (không HTML).
 */
const db = require('../database');

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function allCustomers() {
    return db.prepare('SELECT telegram_id FROM users ORDER BY telegram_id').all().map((r) => r.telegram_id);
}

async function send(bot, text, { ratePerSec = 20, recipients, sleep = realSleep } = {}) {
    const ids = recipients || allCustomers();
    const gap = Math.ceil(1000 / Math.max(1, ratePerSec));
    let sent = 0;
    let failed = 0;
    // Khách chọn 中文 nhận bản dịch tiếng Trung (dịch 1 lần, dùng cho mọi khách 中文)
    const i18n = require('../i18n');
    const zhText = ids.some((id) => i18n.getLang(id) === 'zh') ? await require('./translateService').forLang(text, 'zh') : text;
    const textFor = (id) => (i18n.getLang(id) === 'zh' ? zhText : text);
    for (let i = 0; i < ids.length; i++) {
        if (i > 0) await sleep(gap);
        try {
            await bot.telegram.sendMessage(ids[i], textFor(ids[i]));
            sent++;
        } catch (err) {
            const retryAfter = err && err.parameters && err.parameters.retry_after;
            if (retryAfter) {
                await sleep(retryAfter * 1000);
                try { await bot.telegram.sendMessage(ids[i], textFor(ids[i])); sent++; continue; } catch (e) { /* bỏ qua */ }
            }
            failed++;
        }
    }
    return { sent, failed };
}

module.exports = { send, allCustomers };
