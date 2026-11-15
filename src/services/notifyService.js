/**
 * Gửi thông báo cho cả nhóm: chủ shop (ADMIN_ID) + nhân viên đang hoạt động có ID Telegram.
 */
const config = require('../config');
const db = require('../database');

function recipients() {
    const staffIds = db.prepare('SELECT telegram_id FROM staff WHERE active = 1 AND telegram_id IS NOT NULL').all()
        .map((r) => Number(r.telegram_id));
    const ids = [Number(config.ADMIN_ID), ...staffIds].filter((id) => Number.isSafeInteger(id) && id > 0);
    return [...new Set(ids)];
}

/**
 * Gửi tuần tự; một người lỗi (chặn bot, mất mạng) không làm dừng những người khác.
 * Chủ shop nhận ownerExtra (vd. nút bấm xác nhận trong Telegram); nhân viên nhận staffExtra và staffText (nếu có).
 */
async function notifyTeam(bot, text, { ownerExtra = {}, staffExtra = {}, staffText } = {}) {
    const ownerId = Number(config.ADMIN_ID);
    for (const id of recipients()) {
        const isOwner = id === ownerId;
        try {
            await bot.telegram.sendMessage(id, isOwner ? text : (staffText || text), isOwner ? ownerExtra : staffExtra);
        } catch (err) {
            console.error(`Không gửi được thông báo cho ${id}:`, err.message);
        }
    }
}

module.exports = { recipients, notifyTeam };
