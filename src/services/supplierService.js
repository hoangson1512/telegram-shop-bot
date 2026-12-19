/**
 * NGUỒN HÀNG SỈ qua API: shop nối nhiều nguồn, chọn sản phẩm của nguồn để bán; khách trả tiền là bot TỰ MUA
 * bên nguồn và giao ngay. Giá bán = giá nguồn + lãi (cố định hoặc %), tự cập nhật khi nguồn đổi giá.
 *
 * Mỗi nguồn có API riêng nên cấu hình theo dạng "bản đồ" JSON (xem PRESETS / validateConfig):
 *   list   — lấy danh sách sản phẩm (1 lần gọi)          item  — lấy giá/kho từng sản phẩm (nguồn không có list)
 *   buy    — mua {qty} cái sản phẩm {id}                   fetch — (tuỳ nguồn) lấy hàng theo mã đơn {order} sau khi mua
 *   balance— số dư tài khoản bên nguồn
 * Chỗ trống trong đường dẫn/nội dung: {key} (API key), {id}, {qty}, {order}.
 *
 * An toàn: chỉ chủ shop thêm/sửa (phải xác nhận mã Telegram); chỉ nhận https và tên miền công khai;
 * API key không bao giờ hiện lại; mọi lần gọi có giới hạn thời gian.
 */
const db = require('../database');

// Bảng và cột của nguồn sỉ được tạo trong src/database.js (phần tính kho sản phẩm cần có sẵn).

const TIMEOUT_MS = 20000;
let fetchImpl = (...a) => fetch(...a);
/** Cho test thay bằng nguồn giả lập. */
function setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

const PRESETS = {
    laha: {
        label: 'Laha Store (API Reseller · sản phẩm giao tài khoản)',
        baseUrl: 'https://lahastore.store/api/v1',
        config: {
            auth: { header: 'X-API-Key', value: '{key}' },
            list: { method: 'GET', path: '/products?page={page}&limit=50', items: 'products|data.products|data',
                id: 'id|productId', name: 'name|title', price: 'pricePoint|price_point|price',
                priceVnd: 'priceVnd|price_vnd', priceMultiplier: 26000,
                stock: 'stock|stockCount|stock_count|availableStock', pageSize: 50 },
            buy: { method: 'POST', path: '/orders', bodyType: 'json', numericId: true,
                body: { productId: '{id}', qty: '{qty}', currency: 'point', shopOrderId: 'shopbot-{ref}' },
                requireRef: true, ok: 'ok', accounts: 'order.accounts', orderId: 'order.orderCode', error: 'error|code' },
            fetch: { method: 'GET', path: '/orders/{order}', accounts: 'order.accounts', retries: 5, waitMs: 3000 },
            balance: { method: 'GET', path: '/balance', field: 'wallet.point|balancePoint|balance', multiplier: 26000 },
        },
    },
    // Altivox Partner API (https://api.altivoxai.com/api/docs): header X-Source-Api-Key, key lấy bằng /api ở bot nguồn.
    // Tài liệu chưa ghi tên trường của sản phẩm trong catalog → thử lần lượt các tên hay gặp (dấu | = "hoặc").
    altivox: {
        label: 'Altivox (bot nguồn có nút 🔑 API Key / lệnh /api)',
        baseUrl: 'https://api.altivoxai.com/api/v1',
        config: {
            auth: { header: 'X-Source-Api-Key', value: '{key}' },
            connect: { method: 'POST', path: '/internal-source/v1/connect', bodyType: 'json', body: { clientName: '{shop}', botUsername: '{bot}' } },
            list: {
                method: 'GET', path: '/internal-source/v1/catalog', items: 'products|data.products|data',
                id: 'id|productId|_id', name: 'name|title|productName',
                price: 'price|unitPrice|sourcePrice|wholesalePrice|priceVnd|salePrice', stock: 'stock|availableStock|available|quantity|inStock',
            },
            buy: {
                method: 'POST', path: '/internal-source/v1/orders', bodyType: 'json',
                body: { productId: '{id}', quantity: '{qty}', clientOrderCode: '{ref}' },
                ok: 'success', accounts: 'deliveredText|data.deliveredText', orderId: 'orderCode|data.orderCode', error: 'message',
            },
            fetch: { method: 'GET', path: '/internal-source/v1/orders/{order}', accounts: 'deliveredText|data.deliveredText|order.deliveredText', retries: 5, waitMs: 3000 },
            balance: { method: 'GET', path: '/internal-source/v1/balance', field: 'balance|data.balance|wallet.balance|availableBalance' },
        },
    },
    // Canboso "telegram-buyer" (https://canboso.com/api/swagger): nhiều shop dùng chung, buyer key dạng tgb_… lấy ở bot nguồn.
    // Chỉ bán sản phẩm loại "account" (giao tài khoản ngay); loại slot / nâng cấp cần email khách nên bỏ qua.
    canboso: {
        label: 'Canboso (buyer key tgb_… — API /api/v2/telegram-buyer)',
        baseUrl: 'https://canboso.com',
        originOnly: true, // shop khác cùng kiểu API: dán tên miền của shop đó, đường dẫn giữ nguyên
        config: {
            auth: { header: 'x-buyer-key', value: '{key}' },
            list: {
                method: 'GET', path: '/api/v2/telegram-buyer/products?key={key}', items: 'products|data.products',
                id: 'productId|id', name: 'name', price: 'price.amount|price', stock: 'availability.available',
                stockIfMissing: 999, only: { productType: 'account' },
            },
            buy: {
                method: 'POST', path: '/api/v2/telegram-buyer/purchase', bodyType: 'json',
                headers: { 'Idempotency-Key': 'shopbot-{ref}' },
                body: { key: '{key}', product_id: '{id}', quantity: '{qty}' },
                ok: 'success', accounts: 'delivery.accounts', orderId: 'order.orderCode', error: 'message',
            },
            balance: { method: 'GET', path: '/api/v2/telegram-buyer/balance?key={key}', field: 'balanceVnd|balance' },
        },
    },
    custom: {
        label: 'Tùy chỉnh (điền bản đồ API theo tài liệu của nguồn)',
        config: {
            list: { method: 'GET', path: '/api/products?api_key={key}', items: 'data', id: 'id', name: 'name', price: 'price', stock: 'stock' },
            buy: { method: 'POST', path: '/api/buy', bodyType: 'json', body: { api_key: '{key}', product_id: '{id}', quantity: '{qty}' },
                ok: 'success', accounts: 'data', accountField: '', orderId: 'order_id', error: 'message' },
            balance: { method: 'GET', path: '/api/balance?api_key={key}', field: 'balance' },
        },
    },
};

// ───────────────────────── Tiện ích ─────────────────────────

/** Lấy giá trị theo đường dẫn "a.b.0.c". Rỗng = chính nó. "a|b" = thử a, không có thì b. */
function pick(obj, p) {
    if (!p) return obj;
    for (const alt of String(p).split('|')) {
        const v = alt.trim().split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
        if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
}

const toInt = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) ? Math.round(n) : null;
};

const truthy = (v) => v === true || v === 1 || /^(true|1|ok|success|succeeded|thành công)$/i.test(String(v === undefined ? '' : v).trim());

function fill(template, vars, encode) {
    return String(template).replace(/\{(key|id|qty|order|ref|shop|bot|page)\}/g, (m, k) => {
        const v = vars[k] === undefined ? '' : String(vars[k]);
        return encode ? encodeURIComponent(v) : v;
    });
}

function fillBody(body, vars) {
    if (body === null || body === undefined) return body;
    if (body === '{qty}') return Number(vars.qty); // API thường đòi số, không nhận chuỗi
    if (typeof body === 'string') return fill(body, vars, false);
    if (Array.isArray(body)) return body.map((b) => fillBody(b, vars));
    if (typeof body === 'object') return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, fillBody(v, vars)]));
    return body;
}

/** Chặn địa chỉ nội bộ (máy này, mạng LAN): nguồn sỉ phải là trang công khai https. */
function checkBaseUrl(raw) {
    let text = String(raw || '').trim().replace(/\s+/g, '');
    if (text && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'https://' + text; // quên gõ https:// thì tự thêm
    let u;
    try { u = new URL(text); } catch (e) {
        throw new Error('Ô "Endpoint" phải là địa chỉ web, ví dụ https://api.nguon.com. Nếu chọn kiểu nguồn Altivox thì để TRỐNG ô này.');
    }
    if (!/\./.test(u.hostname)) {
        throw new Error('Ô "Endpoint" phải là địa chỉ web, ví dụ https://api.nguon.com (đừng dán API key vào ô này). Nếu chọn kiểu nguồn Altivox thì để TRỐNG ô này.');
    }
    if (u.protocol !== 'https:') throw new Error('Địa chỉ nguồn phải bắt đầu bằng https://');
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.localhost') || h === '[::1]' || h === '::1' ||
        /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) {
        throw new Error('Không dùng địa chỉ nội bộ cho nguồn sỉ.');
    }
    return u.origin + u.pathname.replace(/\/+$/, '');
}

/** Kiểm tra bản đồ API. Trả về object cấu hình đã chuẩn hóa hoặc ném lỗi tiếng Việt. */
function validateConfig(raw) {
    let c;
    try { c = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { throw new Error('Cấu hình API không phải JSON hợp lệ: ' + e.message); }
    if (!c || typeof c !== 'object') throw new Error('Cấu hình API trống.');
    if (!c.buy || !c.buy.path) throw new Error('Cấu hình API thiếu phần "buy" (cách mua hàng).');
    if (!c.list && !c.item) throw new Error('Cấu hình API cần "list" (danh sách sản phẩm) hoặc "item" (giá/kho từng sản phẩm).');
    for (const part of ['list', 'item', 'buy', 'fetch', 'balance', 'connect']) {
        if (c[part] && !/^\//.test(String(c[part].path || ''))) throw new Error(`Đường dẫn "${part}.path" phải bắt đầu bằng "/".`);
        if (c[part] && c[part].method && !/^(GET|POST)$/i.test(c[part].method)) throw new Error(`"${part}.method" chỉ nhận GET hoặc POST.`);
    }
    return c;
}

// ───────────────────────── Gọi API ─────────────────────────

async function call(supplier, part, vars = {}, timeoutMs = TIMEOUT_MS) {
    const cfg = JSON.parse(supplier.config);
    const spec = cfg[part];
    if (!spec) throw new Error(`Nguồn chưa cấu hình "${part}".`);
    const settings = require('./settingsService');
    const all = {
        key: supplier.api_key || '', shop: require('../config').SHOP_NAME || 'Shop',
        bot: settings.get('bot_username', '') || 'shop_bot', ...vars,
    };
    const url = supplier.base_url + fill(spec.path, all, true);
    const method = (spec.method || 'GET').toUpperCase();
    const headers = { Accept: 'application/json' };
    if (cfg.auth && cfg.auth.header) headers[cfg.auth.header] = fill(cfg.auth.value || '{key}', all, false);
    // Header riêng từng lệnh (vd. Idempotency-Key theo mã đơn: gọi lại đúng đơn đó không bị mua 2 lần)
    if (spec.headers && typeof spec.headers === 'object') {
        for (const [k, v] of Object.entries(spec.headers)) {
            if (/^[A-Za-z0-9-]{1,64}$/.test(k) && !/^(host|content-length|cookie)$/i.test(k)) headers[k] = fill(v, all, false).slice(0, 200);
        }
    }
    let body;
    if (method === 'POST' && spec.body !== undefined) {
        const filled = fillBody(spec.body, all);
        if (spec.numericId) {
            if (!/^\d+$/.test(String(vars.id)) || !Number.isSafeInteger(Number(vars.id))) throw new Error('Mã sản phẩm nguồn phải là số nguyên hợp lệ.');
            filled.productId = Number(vars.id);
        }
        if ((spec.bodyType || 'json') === 'form') {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
            body = new URLSearchParams(filled).toString();
        } else {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(filled);
        }
    }
    let res;
    try {
        res = await fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
        throw new Error(e.name === 'TimeoutError' ? 'Nguồn không trả lời (quá thời gian).' : 'Không kết nối được nguồn: ' + e.message);
    }
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (e) { throw new Error(`Nguồn trả về không phải JSON (HTTP ${res.status}).`); }
    if (!res.ok) {
        const msg = pick(json, spec.error || 'message');
        const err = new Error(String((Array.isArray(msg) ? msg.join('; ') : msg) || `HTTP ${res.status}`).slice(0, 200));
        // 4xx = nguồn chắc chắn TỪ CHỐI (không mua); 5xx / 409 / 429 = chưa rõ, coi như có thể đã mua
        err.definite = res.status >= 400 && res.status < 500 && res.status !== 409 && res.status !== 429;
        throw err;
    }
    return { json, spec };
}

/** Danh sách sản phẩm bên nguồn [{ id, name, price, stock }]. */
async function listItems(supplier) {
    const cfg = JSON.parse(supplier.config);
    if (!cfg.list) return null; // nguồn không có danh sách: chỉ lấy từng sản phẩm
    const { json, spec } = await call(supplier, 'list', { page: 1 });
    let items = pick(json, spec.items);
    if (!Array.isArray(items)) {
        const keys = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
        throw new Error(`Không đọc được danh sách sản phẩm (nguồn trả về các trường: ${keys}).`);
    }
    if (spec.pageSize) {
        items = [...items];
        const seenIds = new Set(items.map(it => String(pick(it, spec.id || 'id'))));
        let count = items.length;
        for (let page = 2; count >= spec.pageSize; page++) {
            if (page > 100) throw new Error('Danh sách nguồn vượt giới hạn phân trang; chưa cập nhật để tránh thiếu hàng.');
            const next = await call(supplier, 'list', { page });
            const rows = pick(next.json, spec.items);
            if (!Array.isArray(rows)) throw new Error('Không đọc được trang sản phẩm tiếp theo.');
            for (const row of rows) {
                const id = String(pick(row, spec.id || 'id'));
                if (seenIds.has(id)) throw new Error('Nguồn trả sản phẩm trùng giữa các trang; chưa cập nhật để tránh thiếu hàng.');
                seenIds.add(id);
            }
            items.push(...rows);
            count = rows.length;
        }
    }
    // only: { field: value } → chỉ lấy sản phẩm khớp (vd. chỉ loại giao tài khoản ngay)
    const only = spec.only && typeof spec.only === 'object' ? Object.entries(spec.only) : [];
    const mapped = items.filter((it) => only.every(([f, v]) => String(pick(it, f)) === String(v))).map((it) => {
        const rawStock = pick(it, spec.stock || 'stock');
        // Nguồn để trống số lượng = không giới hạn (stockIfMissing)
        const stock = rawStock === undefined && spec.stockIfMissing !== undefined ? toInt(spec.stockIfMissing) : toInt(rawStock);
        return {
            id: String(pick(it, spec.id || 'id')),
            name: String(pick(it, spec.name || 'name') || '').slice(0, 200),
            price: spec.priceMultiplier ? convertedPrice(it, spec) : toInt(pick(it, spec.price || 'price')),
            stock: stock || 0,
        };
    }).filter((it) => it.id && it.id !== 'undefined');
    if (items.length && (!mapped.length || mapped.every((x) => x.price === null))) {
        const keys = items[0] && typeof items[0] === 'object' ? Object.keys(items[0]).join(', ') : typeof items[0];
        throw new Error(`Đọc được ${items.length} sản phẩm nhưng không thấy mã/giá (mỗi sản phẩm có các trường: ${keys}).`);
    }
    return mapped;
}

/** Báo cho nguồn biết bot nào đang dùng key (nguồn nào có bước này). Không bắt buộc thành công. */
async function connect(supplier) {
    if (!JSON.parse(supplier.config).connect) return null;
    try {
        await call(supplier, 'connect');
        return true;
    } catch (e) {
        return false;
    }
}

/** Giá/kho của MỘT sản phẩm bên nguồn. */
async function getItem(supplier, itemId) {
    const cfg = JSON.parse(supplier.config);
    if (cfg.item) {
        const { json, spec } = await call(supplier, 'item', { id: itemId });
        const base = spec.root ? pick(json, spec.root) : json;
        return {
            id: String(itemId),
            name: String(pick(base, spec.name || 'name') || '').slice(0, 200),
            price: toInt(pick(base, spec.price || 'price')),
            stock: toInt(pick(base, spec.stock || 'stock')) || 0,
        };
    }
    const all = await listItems(supplier);
    return all.find((x) => x.id === String(itemId)) || null;
}

function readAccounts(value, field) {
    let list = value;
    if (typeof list === 'string') list = list.split(/\r?\n/);
    if (!Array.isArray(list)) list = list && typeof list === 'object' ? [list] : [];
    return list.map((x) => {
        if (x === null || x === undefined) return '';
        // {user, password, verifyEmail: null, …} → "user|password" (bỏ ô trống)
        if (typeof x === 'object') return field ? String(pick(x, field) || '') : Object.values(x).filter((v) => v !== null && v !== undefined && String(v).trim() !== '').join('|');
        return String(x);
    }).map((s) => s.trim()).filter(Boolean);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Mua {qty} cái. Trả về { accounts, orderId }. Ném lỗi (tiếng Việt / lời của nguồn) nếu không mua được. */
async function buy(supplier, itemId, qty, ref = '') {
    if (JSON.parse(supplier.config).buy.requireRef && !/^[A-Za-z0-9_-]{1,70}$/.test(ref)) throw new Error('Cần mã đơn cố định hợp lệ để chống mua trùng.');
    const { json, spec } = await call(supplier, 'buy', { id: itemId, qty, ref });
    if (spec.ok && !truthy(pick(json, spec.ok)) && !(spec.okValue !== undefined && String(pick(json, spec.ok)) === String(spec.okValue))) {
        const err = new Error(String(pick(json, spec.error || 'message') || 'Nguồn từ chối đơn mua.').slice(0, 200));
        err.definite = true;
        throw err;
    }
    const orderId = spec.orderId ? pick(json, spec.orderId) : null;
    let accounts = spec.accounts ? readAccounts(pick(json, spec.accounts), spec.accountField) : [];
    const cfg = JSON.parse(supplier.config);
    if (!accounts.length && cfg.fetch && orderId !== null && orderId !== undefined) {
        const tries = Math.min(Math.max(parseInt(cfg.fetch.retries, 10) || 5, 1), 10);
        const wait = Math.min(Math.max(parseInt(cfg.fetch.waitMs, 10) || 2000, 0), 10000);
        for (let i = 0; i < tries && !accounts.length; i++) {
            if (i) await sleep(wait);
            const r = await call(supplier, 'fetch', { order: orderId });
            accounts = readAccounts(pick(r.json, cfg.fetch.accounts), cfg.fetch.accountField);
        }
    }
    if (!accounts.length) throw new Error('Nguồn báo mua xong nhưng không trả hàng' + (orderId ? ` (mã đơn bên nguồn: ${orderId})` : '') + '.');
    return { accounts, orderId: orderId === null || orderId === undefined ? null : String(orderId) };
}

async function getBalance(supplier) {
    const { json, spec } = await call(supplier, 'balance');
    return spec.multiplier ? scaledMoney(pick(json, spec.field), spec.multiplier) : toInt(pick(json, spec.field || 'balance'));
}

function scaledMoney(value, multiplier) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const n = Number(value) * multiplier;
    return Number.isFinite(n) && n >= 0 && Number.isSafeInteger(Math.round(n)) ? Math.round(n) : null;
}
function convertedPrice(item, spec) {
    const vnd = pick(item, spec.priceVnd);
    return vnd !== undefined && vnd !== null ? scaledMoney(vnd, 1) : scaledMoney(pick(item, spec.price), spec.priceMultiplier);
}

// ───────────────────────── Dữ liệu ─────────────────────────

const get = (id) => db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
const list = () => db.prepare(`
    SELECT s.*, (SELECT COUNT(*) FROM products p WHERE p.supplier_id = s.id) AS products
    FROM suppliers s ORDER BY s.id`).all();
const items = (supplierId) => db.prepare('SELECT * FROM supplier_items WHERE supplier_id = ? ORDER BY name').all(supplierId);

/** Lãi cộng thêm khi ô "% tăng giá" để trống (giống Altivox): giá nguồn + 10.000đ. */
const DEFAULT_FIXED_MARKUP = 10000;

/**
 * Ô "% tăng giá": để trống = giá nguồn + 10.000đ; có số = tăng theo % (0–500).
 * Trả về { type: 'percent' | 'fixed', value }.
 */
function parseMarkup(raw) {
    const s = String(raw === undefined || raw === null ? '' : raw).trim().replace('%', '').replace(',', '.');
    if (s === '') return { type: 'fixed', value: DEFAULT_FIXED_MARKUP };
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) throw new Error('% tăng giá phải là số từ 0 đến 500 (ví dụ 20), hoặc để trống = giá nguồn + 10.000đ.');
    const v = parseFloat(s);
    if (v > 500) throw new Error('% tăng giá tối đa 500%.');
    return { type: 'percent', value: v };
}

/** Hiện lại cho ô nhập: % thì số, mặc định (+10.000đ) thì để trống. */
const markupText = (type, value) => (type === 'percent' ? String(value) : '');

/**
 * Giá bán = giá nguồn × (1 + %/100) (hoặc giá nguồn + 10.000đ), làm tròn tới 1.000đ:
 * từ 500đ làm tròn lên, dưới 500đ làm tròn xuống (giống Altivox). Không bao giờ thấp hơn giá nguồn.
 */
function sellPrice(sourcePrice, type, value) {
    if (!(sourcePrice >= 0)) return null;
    const raw = type === 'fixed' ? sourcePrice + value : sourcePrice * (1 + value / 100);
    let price = Math.round(raw / 1000) * 1000;
    if (price < sourcePrice) price = Math.ceil(sourcePrice / 1000) * 1000; // không bán dưới giá nguồn
    return price;
}

function save(input, actor, id = null) {
    const name = String(input.name || '').trim().slice(0, 60);
    if (!name) throw new Error('Đặt tên cho nguồn (ví dụ "Nguồn A").');
    const preset = PRESETS[input.preset] ? input.preset : 'custom';
    let urlText = String(input.base_url || '').trim();
    // Mẫu có địa chỉ cố định (Altivox): để trống, hoặc dán nhầm link trang tài liệu cùng tên miền → dùng địa chỉ chuẩn
    if (PRESETS[preset].baseUrl && (!urlText || urlText.includes(new URL(PRESETS[preset].baseUrl).hostname))) urlText = PRESETS[preset].baseUrl;
    let baseUrl = checkBaseUrl(urlText);
    // Mẫu chỉ cần tên miền (Canboso): dán cả link tài liệu của shop khác cũng chỉ lấy https://tenmien
    if (PRESETS[preset].originOnly) baseUrl = new URL(baseUrl).origin;
    // Mẫu cài sẵn (vd. Altivox): dùng bản đồ API của mẫu; "Tùy chỉnh": dùng bản đồ người dùng dán
    const cfgText = preset !== 'custom' ? JSON.stringify(PRESETS[preset].config)
        : String(input.config || '').trim() || JSON.stringify(PRESETS.custom.config);
    const cfg = validateConfig(cfgText);
    const m = parseMarkup(input.markup);
    const key = String(input.api_key || '').trim();
    const active = input.active === '1' || input.active === 1 || input.active === true ? 1 : 0;
    if (id) {
        const old = get(id);
        if (!old) throw new Error('Không tìm thấy nguồn.');
        db.prepare(`UPDATE suppliers SET name = ?, base_url = ?, api_key = ?, config = ?, markup_type = ?, markup_value = ?, active = ? WHERE id = ?`)
            .run(name, baseUrl, key || old.api_key, JSON.stringify(cfg), m.type, m.value, active, id);
    } else {
        if (!key) throw new Error('Nhập API key của nguồn.');
        id = db.prepare(`INSERT INTO suppliers (name, base_url, api_key, config, markup_type, markup_value, active) VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(name, baseUrl, key, JSON.stringify(cfg), m.type, m.value, active).lastInsertRowid;
    }
    require('./auditService').log(actor, 'luu-nguon-si', { id, name, base_url: baseUrl, doi_key: !!key });
    return get(id);
}

/** Lãi áp cho một sản phẩm: lãi riêng của sản phẩm, không có thì lãi mặc định của nguồn. */
function markupFor(product, supplier) {
    if (product.markup_type && product.markup_value !== null && product.markup_value !== undefined) {
        return { type: product.markup_type, value: product.markup_value };
    }
    return { type: supplier.markup_type, value: supplier.markup_value };
}

function applyItem(product, supplier, item) {
    const stock = item ? Math.max(0, item.stock || 0) : 0;
    const price = item && item.price !== null ? item.price : product.supplier_price;
    const m = markupFor(product, supplier);
    const sell = product.source_price_mode === 'manual' ? product.price : price !== null && price !== undefined ? sellPrice(price, m.type, m.value) : product.price;
    db.prepare(`UPDATE products SET supplier_price = ?, supplier_stock = ?, supplier_synced_at = CURRENT_TIMESTAMP,
        price = ?, cost_price = ? WHERE id = ?`).run(price, stock, sell, price, product.id);
}

// ───────────────────────── Một sản phẩm, nhiều nguồn ─────────────────────────
// Nguồn chính: products.supplier_id / supplier_item_id. Nguồn dự phòng: bảng product_sources.
// Giá/kho từng nguồn lấy từ supplier_items (cập nhật mỗi lần đồng bộ).

const backupsOf = (productId) => db.prepare('SELECT * FROM product_sources WHERE product_id = ? ORDER BY id').all(productId);
const itemRow = (supplierId, itemId) => db.prepare('SELECT * FROM supplier_items WHERE supplier_id = ? AND item_id = ?').get(supplierId, String(itemId));

/**
 * Mọi nguồn của sản phẩm (chính trước) kèm giá + số còn đã đồng bộ.
 * Sản phẩm chỉ có 1 nguồn: giữ cách cũ (giá/kho lấy từ sản phẩm).
 */
function sourcesFor(product) {
    if (!product || !product.supplier_id) return [];
    const backups = backupsOf(product.id);
    if (!backups.length) {
        return [{ primary: true, supplierId: product.supplier_id, itemId: String(product.supplier_item_id), supplier: get(product.supplier_id),
            price: product.supplier_price, stock: Math.max(0, product.supplier_stock || 0), name: null }];
    }
    return [{ supplierId: product.supplier_id, itemId: String(product.supplier_item_id), primary: true }]
        .concat(backups.map((b) => ({ id: b.id, supplierId: b.supplier_id, itemId: String(b.item_id), primary: false })))
        .map((x) => {
            const s = get(x.supplierId);
            const it = itemRow(x.supplierId, x.itemId);
            return { ...x, supplier: s, name: it ? it.name : null,
                price: it && it.price !== null && it.price !== undefined ? it.price : null,
                stock: s && s.active && it ? Math.max(0, it.stock || 0) : 0 };
        });
}

/** Thứ tự thử mua: nguồn còn đủ hàng trước, rẻ trước; bằng giá thì nguồn chính trước. */
function buyOrder(sources, qty) {
    const p = (x) => (x.price === null || x.price === undefined ? Infinity : x.price);
    return sources.slice().sort((a, b) => (Number(b.stock >= qty) - Number(a.stock >= qty))
        || (p(a) === p(b) ? 0 : p(a) - p(b)) || (Number(b.primary) - Number(a.primary)));
}

/**
 * Sản phẩm nhiều nguồn: số còn = lượng lớn nhất mua được từ một nguồn đang bật; giá bán theo nguồn chính khi nguồn chính còn hàng
 * (giá ổn định), nguồn chính hết thì theo nguồn rẻ nhất đang còn hàng (không bán lỗ).
 */
function refreshPricing(productId) {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!p || !p.supplier_id) return;
    if (backupsOf(p.id).length) return refreshProduct(p.id);
    const s = get(p.supplier_id);
    if (s) applyItem(p, s, { price: p.supplier_price, stock: p.supplier_stock });
}

function refreshProduct(productId) {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!p || !p.supplier_id || !backupsOf(p.id).length) return;
    const src = sourcesFor(p);
    const total = Math.max(0, ...src.map(x => x.stock));
    const primary = src[0];
    const cheapest = src.filter((x) => x.stock > 0 && x.price !== null).sort((a, b) => a.price - b.price)[0];
    const chosen = primary.stock > 0 && primary.price !== null ? primary : (cheapest || primary);
    const m = markupFor(p, chosen.supplier || get(p.supplier_id) || { markup_type: 'fixed', markup_value: DEFAULT_FIXED_MARKUP });
    const sell = p.source_price_mode === 'manual' ? p.price : chosen.price !== null ? sellPrice(chosen.price, m.type, m.value) : p.price;
    db.prepare(`UPDATE products SET supplier_price = ?, supplier_stock = ?, supplier_synced_at = CURRENT_TIMESTAMP, price = ?, cost_price = ? WHERE id = ?`)
        .run(chosen.price, total, sell, chosen.price, p.id);
}

/** Thêm nguồn dự phòng (món của nguồn khác, tên có thể khác) cho sản phẩm đang bán từ nguồn sỉ. */
async function addBackup(productId, supplierId, itemId, actor) {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!p) throw new Error('Không tìm thấy sản phẩm.');
    if (!p.supplier_id) throw new Error('Sản phẩm này chưa nối nguồn sỉ. Hãy bán nó từ một nguồn trước (trang Nguồn hàng sỉ → "Bán món này").');
    const s = get(parseInt(supplierId, 10));
    if (!s) throw new Error('Không tìm thấy nguồn.');
    const id = String(itemId || '').trim();
    if (!id || id.length > 120) throw new Error('Chọn món của nguồn dự phòng.');
    if (s.id === p.supplier_id && id === String(p.supplier_item_id)) throw new Error('Món này đang là nguồn chính của sản phẩm.');
    if (!itemRow(s.id, id)) {
        const it = JSON.parse(s.config).item ? await getItem(s, id) : null;
        if (!it) throw new Error('Không thấy món này bên nguồn. Bấm "Kiểm tra kết nối & đồng bộ" ở trang nguồn rồi thử lại.');
        db.prepare(`INSERT INTO supplier_items (supplier_id, item_id, name, price, stock, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(supplier_id, item_id) DO UPDATE SET name = excluded.name, price = excluded.price, stock = excluded.stock, updated_at = excluded.updated_at`)
            .run(s.id, id, it.name, it.price, it.stock);
    }
    // Lần đầu có nguồn dự phòng: ghi giá/kho hiện tại của nguồn chính vào supplier_items nếu chưa có (nguồn chỉ hỏi từng món)
    if (!itemRow(p.supplier_id, p.supplier_item_id)) {
        db.prepare(`INSERT OR IGNORE INTO supplier_items (supplier_id, item_id, name, price, stock, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
            .run(p.supplier_id, String(p.supplier_item_id), p.name, p.supplier_price, p.supplier_stock || 0);
    }
    db.prepare('INSERT OR IGNORE INTO product_sources (product_id, supplier_id, item_id) VALUES (?, ?, ?)').run(p.id, s.id, id);
    refreshProduct(p.id);
    require('./auditService').log(actor, 'them-nguon-du-phong', { san_pham: p.id, nguon: s.id, ma_nguon: id });
}

function removeBackup(productId, backupId, actor) {
    const changed = db.prepare('DELETE FROM product_sources WHERE id = ? AND product_id = ?').run(parseInt(backupId, 10), productId).changes;
    if (!changed) throw new Error('Không tìm thấy nguồn dự phòng.');
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (p && p.supplier_id) {
        if (backupsOf(p.id).length) refreshProduct(p.id);
        else {
            const s = get(p.supplier_id);
            const it = itemRow(p.supplier_id, p.supplier_item_id);
            if (s) applyItem(p, s, it ? { price: it.price, stock: it.stock } : null);
        }
    }
    require('./auditService').log(actor, 'bo-nguon-du-phong', { san_pham: productId, id: backupId });
}

/** Đồng bộ một nguồn: danh sách sản phẩm, giá + kho các sản phẩm đang bán, số dư. */
async function sync(supplierId) {
    const s = get(supplierId);
    if (!s) throw new Error('Không tìm thấy nguồn.');
    // So tồn kho trước/sau để báo đúng số tăng thêm ở mỗi lần đồng bộ.
    const before = new Map(db.prepare(`SELECT id, COALESCE(supplier_stock, 0) AS st FROM products
        WHERE supplier_id = ? OR id IN (SELECT product_id FROM product_sources WHERE supplier_id = ?)`).all(s.id, s.id).map((r) => [r.id, r.st]));
    try {
        const all = await listItems(s);
        if (all) {
            const up = db.prepare(`INSERT INTO supplier_items (supplier_id, item_id, name, price, stock, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(supplier_id, item_id) DO UPDATE SET name = excluded.name, price = excluded.price, stock = excluded.stock, updated_at = excluded.updated_at`);
            db.transaction(() => {
                db.prepare('DELETE FROM supplier_items WHERE supplier_id = ?').run(s.id);
                for (const it of all) up.run(s.id, it.id, it.name, it.price, it.stock);
            })();
        }
        const linked = db.prepare('SELECT * FROM products WHERE supplier_id = ?').all(s.id);
        for (const p of linked) {
            const item = all ? all.find((x) => x.id === String(p.supplier_item_id)) || null : await getItem(s, p.supplier_item_id);
            if (item && !all) {
                db.prepare(`INSERT INTO supplier_items (supplier_id, item_id, name, price, stock, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                    ON CONFLICT(supplier_id, item_id) DO UPDATE SET name = excluded.name, price = excluded.price, stock = excluded.stock, updated_at = excluded.updated_at`)
                    .run(s.id, item.id, item.name, item.price, item.stock);
            }
            applyItem(p, s, item);
        }
        // Nguồn này làm nguồn dự phòng cho sản phẩm khác (nguồn chỉ hỏi từng món: hỏi riêng món đó)
        const asBackup = db.prepare('SELECT * FROM product_sources WHERE supplier_id = ?').all(s.id);
        if (!all) {
            for (const b of asBackup) {
                const it = await getItem(s, b.item_id).catch(() => null);
                if (it) {
                    db.prepare(`INSERT INTO supplier_items (supplier_id, item_id, name, price, stock, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT(supplier_id, item_id) DO UPDATE SET name = excluded.name, price = excluded.price, stock = excluded.stock, updated_at = excluded.updated_at`)
                        .run(s.id, String(b.item_id), it.name, it.price, it.stock);
                }
            }
        }
        // Sản phẩm nhiều nguồn: tính lại số còn (cộng các nguồn) và giá bán
        for (const pid of new Set([...linked.map((p) => p.id), ...asBackup.map((b) => b.product_id)])) refreshProduct(pid);
        let balance = s.balance;
        if (JSON.parse(s.config).balance) {
            try { balance = await getBalance(s); } catch (e) { /* số dư không bắt buộc */ }
        }
        db.prepare('UPDATE suppliers SET last_sync_at = CURRENT_TIMESTAMP, last_error = NULL, balance = ? WHERE id = ?').run(balance, s.id);
        // Món đang bán có tồn kho tăng (kể cả đang còn hàng).
        const restocked = [];
        for (const [pid, old] of before) {
            const p = db.prepare('SELECT supplier_stock, is_active FROM products WHERE id = ?').get(pid);
            const added = p ? (p.supplier_stock || 0) - old : 0;
            if (p && p.is_active && added > 0) restocked.push({ productId: pid, added });
        }
        return { ok: true, items: all ? all.length : linked.length, linked: linked.length, balance, restocked };
    } catch (err) {
        db.prepare('UPDATE suppliers SET last_sync_at = CURRENT_TIMESTAMP, last_error = ? WHERE id = ?').run(err.message.slice(0, 300), s.id);
        return { ok: false, error: err.message };
    }
}

async function syncAll() {
    const out = [];
    for (const s of db.prepare('SELECT id FROM suppliers WHERE active = 1').all()) out.push(await sync(s.id));
    return out;
}

/** Tạo sản phẩm bán từ một sản phẩm của nguồn (hoặc gắn sản phẩm có sẵn). */
async function linkProduct({ supplierId, itemId, productId = null, name = null, markup = null, categoryId }, actor) {
    const s = get(supplierId);
    if (!s) throw new Error('Không tìm thấy nguồn.');
    const id = String(itemId || '').trim();
    if (!id || id.length > 120) throw new Error('Thiếu mã sản phẩm bên nguồn.');
    let item = db.prepare('SELECT * FROM supplier_items WHERE supplier_id = ? AND item_id = ?').get(s.id, id);
    if (!item && JSON.parse(s.config).item) {
        // Nguồn không có danh sách: hỏi riêng sản phẩm này để lấy tên / giá / kho
        const it = await getItem(s, id);
        if (it) {
            db.prepare(`INSERT INTO supplier_items (supplier_id, item_id, name, price, stock, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(supplier_id, item_id) DO UPDATE SET name = excluded.name, price = excluded.price, stock = excluded.stock, updated_at = excluded.updated_at`)
                .run(s.id, id, it.name, it.price, it.stock);
            item = { item_id: id, name: it.name, price: it.price, stock: it.stock };
        }
    }
    // Để trống = dùng % tăng giá chung của nguồn
    const m = markup === null || markup === undefined || String(markup).trim() === '' ? null : parseMarkup(markup);
    // Danh mục trên bot (không bắt buộc): undefined = giữ nguyên, rỗng = không danh mục
    let cat;
    if (categoryId !== undefined) {
        cat = categoryId === null || String(categoryId).trim() === '' ? null : parseInt(categoryId, 10);
        if (cat !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(cat)) throw new Error('Danh mục không tồn tại.');
    }
    let pid = productId;
    if (!pid) {
        // Món này đã đang bán (bấm 2 lần) → cập nhật sản phẩm có sẵn, không tạo trùng
        const existing = db.prepare('SELECT id FROM products WHERE supplier_id = ? AND supplier_item_id = ?').get(s.id, id);
        if (existing) pid = existing.id;
    }
    if (pid) {
        if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(pid)) throw new Error('Không tìm thấy sản phẩm.');
        db.prepare('UPDATE products SET supplier_id = ?, supplier_item_id = ?, markup_type = ?, markup_value = ?, contact_only = 0 WHERE id = ?')
            .run(s.id, id, m ? m.type : null, m ? m.value : null, pid);
    } else {
        const title = String(name || (item && item.name) || `Sản phẩm ${id}`).trim().slice(0, 120);
        pid = db.prepare(`INSERT INTO products (name, price, is_active, emoji, supplier_id, supplier_item_id, markup_type, markup_value)
            VALUES (?, 0, 1, '📦', ?, ?, ?, ?)`).run(title, s.id, id, m ? m.type : null, m ? m.value : null).lastInsertRowid;
    }
    if (cat !== undefined) db.prepare('UPDATE products SET category_id = ? WHERE id = ?').run(cat, pid);
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
    applyItem(p, s, item ? { id, name: item.name, price: item.price, stock: item.stock } : null);
    refreshProduct(pid); // có nguồn dự phòng thì tính lại số còn gộp + giá
    require('./translateService').soon(); // tên món từ nguồn → tự dịch tiếng Trung
    require('./auditService').log(actor, 'ban-hang-nguon-si', { nguon: s.id, ma_nguon: id, san_pham: pid });
    return pid;
}

function unlinkProduct(productId, actor) {
    db.prepare('DELETE FROM product_sources WHERE product_id = ?').run(productId);
    db.prepare(`UPDATE products SET supplier_id = NULL, supplier_item_id = NULL, markup_type = NULL, markup_value = NULL,
        supplier_price = NULL, supplier_stock = NULL WHERE id = ?`).run(productId);
    require('./auditService').log(actor, 'bo-nguon-si', { san_pham: productId });
}

function remove(id, actor) {
    db.prepare('DELETE FROM product_sources WHERE supplier_id = ?').run(id);
    // Sản phẩm có nguồn dự phòng: nguồn dự phòng đầu tiên lên làm nguồn chính, vẫn bán tiếp
    for (const p of db.prepare('SELECT id FROM products WHERE supplier_id = ?').all(id)) {
        const b = backupsOf(p.id)[0];
        if (!b) continue;
        db.prepare('UPDATE products SET supplier_id = ?, supplier_item_id = ? WHERE id = ?').run(b.supplier_id, b.item_id, p.id);
        db.prepare('DELETE FROM product_sources WHERE id = ?').run(b.id);
        const np = db.prepare('SELECT * FROM products WHERE id = ?').get(p.id);
        if (backupsOf(p.id).length) refreshProduct(p.id);
        else { const it = itemRow(b.supplier_id, b.item_id); const s = get(b.supplier_id); if (s) applyItem(np, s, it ? { price: it.price, stock: it.stock } : null); }
    }
    db.prepare(`UPDATE products SET supplier_id = NULL, supplier_item_id = NULL, supplier_stock = NULL, is_active = 0 WHERE supplier_id = ?`).run(id);
    db.prepare('DELETE FROM supplier_items WHERE supplier_id = ?').run(id);
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(id);
    require('./auditService').log(actor, 'xoa-nguon-si', { id });
}

/**
 * Sau khi đồng bộ: giao các đơn đặt trước (nguồn có hàng lại), rồi đăng "hàng về" lên kênh cho món vừa có hàng.
 * `results`: kết quả sync() (một hoặc nhiều nguồn).
 */
async function afterSync(bot, results) {
    if (!bot) return;
    await require('./preorderService').deliverSupplierWaiting(bot);
    const increases = new Map();
    for (const r of [].concat(results || [])) {
        for (const ev of (r && r.restocked) || []) {
            increases.set(ev.productId, (increases.get(ev.productId) || 0) + ev.added);
        }
    }
    for (const [productId, added] of increases) {
        await require('./channelService').notifyRestock(bot, productId, added);
    }
}

/** Đồng bộ định kỳ (mặc định 5 phút). */
function start(bot) {
    const minutes = Math.max(2, parseInt(require('./settingsService').get('supplier_sync_minutes', '5'), 10) || 5);
    // Đồng bộ xong: nguồn có hàng lại → tự giao các đơn đặt trước, rồi báo "hàng về" lên kênh
    const run = () => require('./aieraUpdate').gate.run(() => syncAll()
        .then((results) => afterSync(bot, results))
        .catch((e) => console.error('🔗 Lỗi đồng bộ nguồn sỉ:', e.message)));
    setTimeout(run, 15000);
    setInterval(run, minutes * 60 * 1000);
    const n = db.prepare('SELECT COUNT(*) AS c FROM suppliers WHERE active = 1').get().c;
    if (n) console.log(`🔗 Nguồn hàng sỉ: ${n} nguồn, đồng bộ giá/kho mỗi ${minutes} phút.`);
}

module.exports = {
    PRESETS, setFetch, pick, checkBaseUrl, validateConfig, listItems, getItem, buy, getBalance, connect,
    get, list, items, save, remove, sync, syncAll, linkProduct, unlinkProduct, sellPrice, parseMarkup, markupText, markupFor, start,
    backupsOf, sourcesFor, buyOrder, refreshPricing, refreshProduct, addBackup, removeBackup, afterSync,
    DEFAULT_FIXED_MARKUP,
};
