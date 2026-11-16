/**
 * Ghi nhật ký bot ra file (khi chạy bằng nút "Chay bot": biến BOT_LOG = đường dẫn file).
 * Node tự ghi file thay vì dùng ">>" của cmd, vì Windows khóa file khi 2 cửa sổ cùng ghi.
 * File lớn hơn 5 MB thì đổi tên thành bot-cu.log (giữ 1 bản cũ) để không đầy ổ đĩa.
 */
const fs = require('fs');
const path = require('path');
const util = require('util');

const MAX_BYTES = 5 * 1024 * 1024;

function setup(file = process.env.BOT_LOG) {
    if (!file) return false;
    try {
        if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) {
            fs.renameSync(file, path.join(path.dirname(file), 'bot-cu.log'));
        }
    } catch (e) { /* bản khác đang mở file: bỏ qua, lần sau đổi tên */ }
    for (const level of ['log', 'info', 'warn', 'error']) {
        const original = console[level].bind(console);
        console[level] = (...args) => {
            // Ghi đồng bộ: dòng cuối trước khi bot thoát (process.exit) vẫn vào file
            try { fs.appendFileSync(file, `[${new Date().toLocaleString('vi-VN')}] ${util.format(...args)}\n`); } catch (e) { /* bỏ qua */ }
            original(...args);
        };
    }
    return true;
}

module.exports = { setup, MAX_BYTES };
