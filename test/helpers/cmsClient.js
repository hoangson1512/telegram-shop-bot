/**
 * Khởi động CMS thật trên cổng ngẫu nhiên và cung cấp client có "hũ cookie" + CSRF để test.
 * Test file phải đặt process.env.DB_PATH (và ADMIN_ID, BOT_TOKEN) TRƯỚC khi require file này.
 */
const http = require('http');

function makeClient(baseUrl) {
    const jar = {};
    const api = {
        csrf: null,
        jar,
        async request(method, path, { form, headers = {} } = {}) {
            const h = { ...headers };
            const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
            if (cookie) h.Cookie = cookie;
            let body;
            if (form) {
                h['Content-Type'] = 'application/x-www-form-urlencoded';
                // Mảng = nhiều ô cùng tên (như trình duyệt gửi nhiều ô tích)
                const p = new URLSearchParams();
                for (const [k, v] of Object.entries(form)) for (const x of [].concat(v)) p.append(k, x);
                body = p.toString();
            }
            const res = await fetch(baseUrl + path, { method, headers: h, body, redirect: 'manual' });
            const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
            for (const sc of setCookie) {
                const [pair] = sc.split(';');
                const idx = pair.indexOf('=');
                const name = pair.slice(0, idx), value = pair.slice(idx + 1);
                if (!value || /max-age=0/i.test(sc)) delete jar[name];
                else jar[name] = value;
            }
            const text = await res.text();
            const m = text.match(/<meta name="csrf-token" content="([^"]+)"/);
            if (m) api.csrf = m[1];
            return { status: res.status, headers: res.headers, setCookie, text, location: res.headers.get('location') };
        },
        get(path, opts) { return api.request('GET', path, opts); },
        /** csrf: undefined = dùng token mới nhất; false = không gửi token; chuỗi = gửi token đó */
        post(path, form = {}, { csrf, headers } = {}) {
            const f = { ...form };
            const token = csrf === undefined ? api.csrf : csrf;
            if (token) f._csrf = token;
            return api.request('POST', path, { form: f, headers });
        },
        async login(username, password) {
            await api.get('/login');
            return api.post('/login', { username, password });
        },
    };
    return api;
}

async function startTestCms(opts = {}) {
    const { createApp } = require('../../src/cms/server');
    const fakeBot = opts.bot || { telegram: { sendMessage: async () => {}, sendDocument: async () => {} } };
    const app = createApp({ bot: fakeBot, mount: opts.mount });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    return {
        baseUrl,
        client: makeClient(baseUrl),
        newClient: () => makeClient(baseUrl),
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

module.exports = { startTestCms, makeClient };
