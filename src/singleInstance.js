/**
 * Chỉ cho chạy MỘT bản bot trên máy: giữ một cổng nội bộ (127.0.0.1, không mở ra ngoài).
 * Bấm "Chạy bot" lần hai khi bot đang chạy thì bản sau tự thoát, tránh lỗi 409 (hai bot tranh nhau).
 * Bot tắt (kể cả tắt ngang) thì cổng tự được trả lại.
 */
const net = require('net');

const DEFAULT_PORT = 3199;

function acquire(port = Number(process.env.BOT_LOCK_PORT) || DEFAULT_PORT) {
    return new Promise((resolve, reject) => {
        const server = net.createServer((sock) => sock.destroy());
        server.once('error', (err) => {
            if (err.code === 'EADDRINUSE') resolve(null);
            else reject(err);
        });
        server.listen(port, '127.0.0.1', () => {
            server.unref(); // không giữ tiến trình sống chỉ vì cổng khóa
            resolve(server);
        });
    });
}

module.exports = { acquire, DEFAULT_PORT };
