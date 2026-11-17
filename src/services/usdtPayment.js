/**
 * Thanh toán USDT mạng TRON (TRC20) — dành cho khách chọn 中文 (giá hiện bằng USD).
 *
 * - Mỗi đơn có một số USDT RIÊNG (giá theo tỷ giá, làm tròn lên cent + 0,0001–0,0099 lẻ) để nhận ra đơn nào đã trả,
 *   vì chuyển USDT không ghi được nội dung như chuyển khoản ngân hàng.
 * - Bot đọc ví của shop qua TronGrid (miễn phí) mỗi 30 giây, CHỈ giao dịch USDT chính hãng đã xác nhận.
 *   Đúng số tiền của một đơn đang chờ → giao hàng (dùng chung đường giao hàng: kho tay hoặc nguồn sỉ).
 *   Tiền không khớp đơn nào → báo chủ shop kèm link giao dịch; chủ shop cộng vào ví khách trên trang Giao dịch.
 * - Địa chỉ ví được kiểm tra mã kiểm (base58check): gõ nhầm 1 ký tự là không cho lưu (tránh mất tiền).
 * - Bot chỉ ĐỌC ví (địa chỉ công khai), không bao giờ cần khóa riêng / mật khẩu ví.
 *
 * Cài đặt: usdt_enabled ('1'), usdt_address, trongrid_key (không bắt buộc), usd_rate (tỷ giá, dùng chung với giá USD).
 */
const crypto = require('crypto');
const db = require('../database');
const settings = require('./settingsService');

const USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'; // USDT chính hãng trên TRON
const UNIT = 1000000; // 1 USDT = 1.000.000 đơn vị nhỏ nhất
const LOOKBACK_MS = 48 * 3600 * 1000;

// Cột / bảng của USDT được tạo trong src/database.js

let fetchImpl = (...a) => fetch(...a);
function setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

// ── Địa chỉ ví: base58check, byte đầu 0x41 (mạng TRON) ──
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Decode(s) {
    let n = 0n;
    for (const ch of s) {
        const i = B58.indexOf(ch);
        if (i < 0) return null;
        n = n * 58n + BigInt(i);
    }
    let hex = n.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    let bytes = Buffer.from(hex, 'hex');
    const lead = s.match(/^1*/)[0].length;
    if (lead) bytes = Buffer.concat([Buffer.alloc(lead), bytes]);
    return bytes;
}
function validAddress(addr) {
    const a = String(addr || '').trim();
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return false;
    const b = base58Decode(a);
    if (!b || b.length !== 25 || b[0] !== 0x41) return false;
    const sum = crypto.createHash('sha256').update(crypto.createHash('sha256').update(b.subarray(0, 21)).digest()).digest();
    return sum.subarray(0, 4).equals(b.subarray(21, 25));
}

const address = () => String(settings.get('usdt_address', '') || '').trim();
const enabled = () => settings.get('usdt_enabled', '0') === '1' && validAddress(address());
const rate = () => require('../i18n').usdRate();
const format = (micro) => (micro / UNIT).toFixed(4);

/** Số USDT (đơn vị nhỏ nhất) cho một khoản VNĐ: làm tròn lên cent + số lẻ riêng 0,0001–0,0099 không trùng đơn đang chờ. */
function quoteMicro(vnd) {
    const cents = Math.ceil((vnd / rate()) * 100 - 1e-9);
    const base = Math.max(1, cents) * 10000;
    const since = new Date(Date.now() - LOOKBACK_MS).toISOString().slice(0, 19).replace('T', ' ');
    const used = new Set(db.prepare(`
        SELECT usdt_amount FROM orders WHERE pay_method = 'usdt' AND status IN ('pending', 'expired') AND created_at >= ?
    `).all(since).map((r) => r.usdt_amount));
    for (let k = 1; k < 100; k++) {
        const amt = base + k * 100;
        if (!used.has(amt)) return amt;
    }
    return base + Math.floor(Math.random() * 99 + 1) * 100;
}

/** Đặt đơn sang trả USDT (hoặc lấy lại số USDT đã có). */
function useUsdt(orderId) {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const amount = o.usdt_amount || quoteMicro(o.total_price);
    db.prepare("UPDATE orders SET pay_method = 'usdt', usdt_amount = ? WHERE id = ?").run(amount, orderId);
    return amount;
}

function useBank(orderId) {
    db.prepare("UPDATE orders SET pay_method = 'bank' WHERE id = ?").run(orderId);
}

/** Ảnh QR chứa địa chỉ ví (ví điện thoại quét là điền sẵn địa chỉ). */
async function qrImage() {
    return require('qrcode').toBuffer(address(), { type: 'png', width: 480, margin: 2, errorCorrectionLevel: 'M' });
}

/** Đọc ví, khớp đơn, giao hàng. Trả về { delivered, unmatched }. */
async function poll(bot) {
    if (!enabled()) return { delivered: 0, unmatched: 0 };
    const addr = address();
    // Chỉ xét giao dịch từ lúc bật / đổi ví (tiền nhận trước đó không phải của khách bot)
    const since = Math.max(Date.now() - LOOKBACK_MS, parseInt(settings.get('usdt_since', '0'), 10) || 0);
    const url = `https://api.trongrid.io/v1/accounts/${addr}/transactions/trc20?only_to=true&only_confirmed=true&limit=50`
        + `&contract_address=${USDT_CONTRACT}&min_timestamp=${since}`;
    const headers = { Accept: 'application/json' };
    const key = settings.get('trongrid_key', '');
    if (key) headers['TRON-PRO-API-KEY'] = key;
    let json;
    try {
        const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15000) });
        json = JSON.parse(await res.text());
        if (!json || !Array.isArray(json.data)) throw new Error(String((json && (json.Error || json.error)) || 'TronGrid trả về dữ liệu lạ').slice(0, 200));
    } catch (e) {
        settings.set('usdt_last_error', e.name === 'TimeoutError' ? 'TronGrid không trả lời (quá thời gian)' : e.message);
        throw e;
    }
    // Tình trạng đọc ví (hiện trên trang Ví USDT)
    settings.set('usdt_last_poll_at', String(Date.now()));
    settings.set('usdt_last_error', '');

    let delivered = 0, unmatched = 0;
    // Cũ trước mới sau: ai trả trước được xử lý trước
    const txs = json.data.slice().sort((a, b) => (a.block_timestamp || 0) - (b.block_timestamp || 0));
    for (const tx of txs) {
        if (!tx || !tx.transaction_id || tx.to !== addr) continue;
        if ((tx.block_timestamp || 0) < since) continue;
        if (!tx.token_info || tx.token_info.address !== USDT_CONTRACT) continue; // chỉ USDT thật, bỏ token giả
        const micro = parseInt(tx.value, 10);
        if (!(micro > 0)) continue;
        // Giành giao dịch: mỗi giao dịch chỉ xử lý 1 lần (kể cả 2 vòng đọc chạy cùng lúc)
        const fresh = db.prepare('INSERT OR IGNORE INTO usdt_seen (txid, amount, from_addr, block_ts) VALUES (?, ?, ?, ?)')
            .run(tx.transaction_id, micro, tx.from || '', tx.block_timestamp || Date.now()).changes;
        if (!fresh) continue;

        const order = db.prepare(`
            SELECT * FROM orders WHERE pay_method = 'usdt' AND usdt_amount = ? AND status IN ('pending', 'expired')
            ORDER BY id DESC LIMIT 1
        `).get(micro);
        if (!order) {
            unmatched++;
            db.prepare("UPDATE usdt_seen SET result = 'usdt_unmatched' WHERE txid = ?").run(tx.transaction_id);
            await unmatchedPayment(bot, tx, micro);
            continue;
        }
        db.prepare('UPDATE orders SET usdt_txid = ? WHERE id = ?').run(tx.transaction_id, order.id);
        const r = await deliver(bot, order);
        db.prepare('UPDATE usdt_seen SET order_id = ?, result = ? WHERE txid = ?').run(order.id, r, tx.transaction_id);
        require('./transactionService').record({
            messageId: 'tron:' + tx.transaction_id, code: 'USDT', amount: order.total_price, result: r, orderId: order.id,
            note: `${format(micro)} USDT từ ${tx.from || '?'}`,
        });
        if (r === 'delivered') delivered++;
    }
    return { delivered, unmatched };
}

/** Giao đơn đã trả USDT: dùng chung đường giao hàng; hết hàng / nguồn lỗi thì giữ đơn "đã trả" và báo. */
async function deliver(bot, order) {
    const { deliverOrder } = require('../handlers/paymentConfirm');
    const orderService = require('./orderService');
    const i18n = require('../i18n');
    const result = await deliverOrder(bot, order.id);
    if (result.success) {
        if (result.sent === false) return 'delivered_send_failed';
        await require('./notifyService').notifyTeam(bot,
            `✅ <b>USDT đã vào — tự giao hàng</b>\nĐơn #${order.id}: ${format(order.usdt_amount)} USDT`, { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
        return 'delivered';
    }
    orderService.markPaid(order.id);
    try { await bot.telegram.sendMessage(order.user_id, i18n.t(i18n.langOf(order.user_id), 'paid_no_stock')); } catch (e) { /* bỏ qua */ }
    if (!result.alerted) {
        await require('./notifyService').notifyTeam(bot,
            `❗ <b>ĐÃ NHẬN ${format(order.usdt_amount)} USDT nhưng chưa giao được</b>\nĐơn #${order.id}: ${result.error}\nHãy nhập thêm hàng hoặc giao tay cho khách.`,
            { ownerExtra: { parse_mode: 'HTML' }, staffExtra: { parse_mode: 'HTML' } });
    }
    return 'paid_no_stock';
}

async function unmatchedPayment(bot, tx, micro) {
    const vnd = Math.round((micro / UNIT) * rate());
    require('./transactionService').record({
        messageId: 'tron:' + tx.transaction_id, code: 'USDT', amount: vnd, result: 'usdt_unmatched',
        note: `${format(micro)} USDT từ ${tx.from || '?'} (không khớp đơn nào)`,
    });
    const link = `https://tronscan.org/#/transaction/${tx.transaction_id}`;
    if (!bot) return;
    await require('./notifyService').notifyTeam(bot,
        `💵 <b>USDT vào ví nhưng KHÔNG khớp đơn nào</b>\nSố tiền: <b>${format(micro)} USDT</b> (≈ ${new Intl.NumberFormat('vi-VN').format(vnd)}đ)\n` +
        `Từ ví: <code>${tx.from || '?'}</code>\n${link}\n\n` +
        `Có thể khách chuyển sai số lẻ hoặc chuyển sau khi đơn bị hủy. Hỏi ID khách rồi vào trang quản lý → Giao dịch → "Cộng vào ví khách".`,
        { ownerExtra: { parse_mode: 'HTML', disable_web_page_preview: true }, staffExtra: { parse_mode: 'HTML', disable_web_page_preview: true } });
}

function start(bot) {
    const run = () => poll(bot).catch((e) => console.error('💵 Lỗi đọc ví USDT:', e.message));
    setInterval(run, 30 * 1000);
    setTimeout(run, 12000);
    if (enabled()) console.log(`💵 Nhận USDT (TRC20) vào ví ${address().slice(0, 6)}…${address().slice(-4)}, kiểm tra mỗi 30 giây.`);
}

/** Dữ liệu trang "Ví USDT": giao dịch đã đọc (kèm đơn / khoản cộng ví), tổng theo kỳ, đơn đang chờ USDT. */
function ledger({ filter = 'all', days = 7 } = {}) {
    const d = [1, 7, 30, 90].includes(Number(days)) ? Number(days) : 7;
    const since = Date.now() - d * 86400000;
    const where = filter === 'matched' ? 'AND s.order_id IS NOT NULL' : filter === 'unmatched' ? 'AND s.order_id IS NULL' : '';
    const rows = db.prepare(`
        SELECT s.txid, s.amount, s.from_addr, s.order_id, s.result, COALESCE(s.block_ts, CAST(strftime('%s', s.created_at) AS INTEGER) * 1000) AS ts,
          o.status AS order_status, o.user_id, o.total_price, t.id AS txn_id, t.credited_user
        FROM usdt_seen s
        LEFT JOIN orders o ON o.id = s.order_id
        LEFT JOIN payment_transactions t ON t.message_id = 'tron:' || s.txid
        WHERE COALESCE(s.block_ts, CAST(strftime('%s', s.created_at) AS INTEGER) * 1000) >= ? ${where}
        ORDER BY ts DESC LIMIT 300
    `).all(since);
    const sum = (list) => list.reduce((a, r) => a + r.amount, 0);
    const all = db.prepare(`SELECT amount, order_id, COALESCE(block_ts, CAST(strftime('%s', created_at) AS INTEGER) * 1000) AS ts FROM usdt_seen`).all();
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const inRange = (from) => all.filter((r) => r.ts >= from);
    const today = inRange(dayStart.getTime());
    const period = inRange(since);
    const pending = db.prepare(`
        SELECT o.id, o.user_id, o.usdt_amount, o.total_price, o.status, o.created_at, u.full_name, u.username
        FROM orders o LEFT JOIN users u ON u.telegram_id = o.user_id
        WHERE o.pay_method = 'usdt' AND o.status IN ('pending', 'expired') AND o.created_at >= datetime('now', '-2 days')
        ORDER BY o.id DESC LIMIT 50
    `).all();
    return {
        rows, days: d, filter,
        summary: {
            todayCount: today.length, todayUsdt: sum(today),
            periodCount: period.length, periodUsdt: sum(period),
            unmatched: period.filter((r) => !r.order_id).length,
        },
        pending,
        status: {
            enabled: enabled(), address: address(),
            lastPollAt: parseInt(settings.get('usdt_last_poll_at', '0'), 10) || null,
            lastError: settings.get('usdt_last_error', '') || null,
        },
    };
}

module.exports = { ledger, validAddress, enabled, address, quoteMicro, useUsdt, useBank, qrImage, poll, format, start, setFetch, USDT_CONTRACT, UNIT };
