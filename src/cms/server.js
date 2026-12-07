/**
 * Máy chủ CMS: chạy cùng tiến trình với bot, mặc định chỉ mở trên máy này (127.0.0.1).
 */
const http = require('http');
const path = require('path');
const express = require('express');
const config = require('../config');
const mw = require('./middleware');
const registerAuthRoutes = require('./routes/auth');

const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];

/** Ném lỗi nếu định mở ra mạng mà chưa có HTTPS. */
function assertSafeBinding(host, baseUrl, trustProxy = false) {
    const loopback = LOOPBACK.includes(String(host).toLowerCase());
    if (trustProxy && !loopback) {
        throw new Error('CMS_TRUST_PROXY=1 chỉ dùng khi CMS_HOST=127.0.0.1 (CMS đứng sau Caddy/nginx trên cùng máy). Nếu không, ai cũng giả được địa chỉ IP để vượt giới hạn đăng nhập.');
    }
    if (loopback) return;
    if (!/^https:\/\//i.test(baseUrl || '')) {
        throw new Error(`CMS_HOST=${host} mở ra mạng nhưng CMS_BASE_URL chưa phải https. Chỉ mở công khai khi đã có HTTPS.`);
    }
}

/**
 * @param {{bot: object, mount?: (app: express.Express) => void}} deps
 *   mount: gắn thêm route (dùng cho test và các trang ở task sau)
 */
function createApp({ bot, mount } = {}) {
    const app = express();
    app.disable('x-powered-by');
    if (config.CMS.TRUST_PROXY) app.set('trust proxy', 'loopback'); // chỉ tin proxy chạy trên cùng máy
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, 'views'));
    app.locals.bot = bot;
    Object.assign(app.locals, require('./viewHelpers'));
    app.get('/healthz', (req,res) => {
        const ready = bot?.shopReady === true;
        res.setHeader('Cache-Control','no-store');
        res.status(ready ? 200 : 503).json({ready,pid:process.pid,...require('../services/aieraUpdate').gate.status()});
    });
    app.use(require('../services/aieraUpdate').httpMiddleware);
    // Đổi mỗi lần khởi động để trình duyệt tải CSS/JS mới sau khi cập nhật
    app.locals.assetVersion = Date.now().toString(36);

    app.use(mw.securityHeaders);
    app.use('/static', express.static(path.join(__dirname, 'public'), { index: false, maxAge: '1h' }));
    app.use(mw.parseCookies);
    app.use(mw.attachUser); // trước khi đọc nội dung, để trang lỗi "quá lớn" vẫn có menu
    app.use(express.urlencoded({ extended: false, limit: '1mb' }));

    // Trang công khai: chỉ đăng nhập
    const registerLogout = registerAuthRoutes(app);

    // Từ đây trở xuống: bắt buộc đăng nhập + CSRF
    app.use(mw.requireAuth);
    app.use(mw.csrfProtect);
    registerLogout(app);

    require('./routes').register(app, { bot });
    if (mount) mount(app);

    app.use((req, res) => {
        res.status(404).render('error', { title: 'Không tìm thấy', message: 'Không tìm thấy trang bạn cần.' });
    });

    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        // Giá trị mặc định để trang lỗi luôn hiển thị được, dù lỗi xảy ra sớm
        res.locals.user = res.locals.user || null;
        res.locals.menu = res.locals.menu || [];
        res.locals.shopName = res.locals.shopName || config.SHOP_NAME;
        res.locals.theme = res.locals.theme || 'light';
        res.locals.path = res.locals.path || req.path;
        if (err && err.type === 'entity.too.large') {
            return res.status(413).render('error', { title: 'Dữ liệu quá lớn', message: 'Nội dung gửi lên quá lớn (tối đa 1 MB).' });
        }
        console.error('🖥️ Lỗi CMS:', err && err.stack ? err.stack : err);
        if (res.headersSent) return;
        res.status(500).render('error', { title: 'Đã xảy ra lỗi', message: 'Đã xảy ra lỗi. Hãy thử lại; nếu vẫn lỗi, báo cho người quản trị kỹ thuật.' });
    });

    return app;
}

/** Khởi động CMS cùng bot. Lỗi ở đây không bao giờ làm sập bot. */
function start(bot) {
    const { ENABLED, HOST, PORT, BASE_URL, TRUST_PROXY } = config.CMS;
    if (!ENABLED) {
        console.log('🖥️ CMS đang tắt (CMS_ENABLED=0).');
        return null;
    }
    try {
        assertSafeBinding(HOST, BASE_URL, TRUST_PROXY);
        const cleanup = () => {
            try {
                require('./auth').pruneSessions();
                require('../services/auditService').prune(180);
            } catch (e) { console.error('🖥️ Lỗi dọn dữ liệu CMS:', e.message); }
        };
        cleanup();
        setInterval(cleanup, 24 * 3600 * 1000).unref();
        const server = http.createServer(createApp({ bot }));
        server.on('error', (err) => console.error(`🖥️ CMS không mở được cổng ${PORT}:`, err.message));
        server.listen(PORT, HOST, () => {
            const shown = HOST.includes(':') ? `[${HOST}]` : HOST;
            console.log(`🖥️ CMS chạy tại http://${shown}:${PORT}`);
        });
        return server;
    } catch (err) {
        console.error('🖥️ Không khởi động CMS:', err.message);
        return null;
    }
}

module.exports = { createApp, start, assertSafeBinding };
