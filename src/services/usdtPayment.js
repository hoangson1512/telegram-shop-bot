/**
 * Thanh toán USDT mạng TRON (TRC20) — dành cho khách chọn 中文 (giá hiện bằng USD).
 *
 * - Giá đơn mới làm tròn lên cent. Khoản trùng số tiền giữa các đơn cần đối soát,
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
const format = (micro) => (micro / UNIT).toFixed(micro % 10000 === 0 ? 2 : micro % 100 === 0 ? 4 : 6);

function quoteMicro(vnd) {
    return Math.max(1, Math.ceil(vnd * 100 / rate())) * 10000;
}

/** Đặt đơn sang trả USDT (hoặc lấy lại số USDT đã có). */
function useUsdt(orderId) {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const amount = o.usdt_amount || quoteMicro(o.total_price);
    if (!amount) return null;
    db.prepare("UPDATE orders SET pay_method = 'usdt', usdt_amount = ? WHERE id = ?").run(amount, orderId);
    return amount;
}

function useBank(orderId) {
    db.prepare("UPDATE orders SET pay_method = 'bank' WHERE id = ?").run(orderId);
}

const DEFAULT_ORDER_NOTES = {
    vi: '⚠️ Lưu ý quan trọng khi chuyển\n• Để bot tự nhận, hãy chuyển đúng {amount} USDT.\n• Đây là số USDT ví shop cần thực nhận, chưa bao gồm phí. Khách tự tính và bù phí mạng / nơi gửi. Ví on-chain thường trả phí bằng TRX; sàn có thể trừ phí bằng USDT.\n• Chỉ gửi USDT trên mạng TRC20 (Tron) vào địa chỉ này. Chọn sai mạng có thể mất tiền.\nQuét QR lấy địa chỉ, sau đó tự nhập {amount} USDT và chọn đúng mạng TRC20.\nSau khi chuyển, bot tự đọc ví mỗi 30 giây. Có thể bấm Gửi TX hash để kiểm tra nhanh hơn.\nBot chỉ tự giao khi khớp duy nhất một đơn; nhiều đơn trùng tiền cần đối soát.\n⏳ Lệnh thanh toán được giữ {minutes} phút.',
    zh: '⚠️ 付款须知\n• 请确保店铺实际收到准确的 {amount} USDT，手续费另付。链上钱包通常使用 TRX 支付手续费，交易所可能扣除 USDT。\n• 仅支持 TRON（TRC20）网络，选错网络可能导致资产丢失。\n扫码获取地址后，手动输入 {amount} USDT 并选择 TRC20。\n机器人每 30 秒读取到账交易，可提交 TX hash 加快检查。仅唯一匹配订单会自动发货，同金额多订单需核对。\n⏳ 付款有效期 {minutes} 分钟。',
};
function orderNotes() {
    return { vi: settings.get('usdt_order_note_vi', DEFAULT_ORDER_NOTES.vi), zh: settings.get('usdt_order_note_zh', DEFAULT_ORDER_NOTES.zh) };
}
function orderInstructions(micro, minutes, lang = 'vi') {
    return orderNotes()[lang === 'zh' ? 'zh' : 'vi'].replace(/\{amount\}/g, format(micro)).replace(/\{minutes\}/g, String(minutes));
}
function saveOrderNotes(input, actor) {
    const notes = {};
    for (const lang of ['vi', 'zh']) {
        notes[lang] = String(input[lang] || '').trim() || DEFAULT_ORDER_NOTES[lang];
        if (notes[lang].length > 1200 || !notes[lang].includes('{amount}') || /\{(?!amount\}|minutes\})[^}]*\}/.test(notes[lang])) {
            throw new Error('Hướng dẫn tối đa 1200 ký tự, cần có {amount}; hỗ trợ thêm {minutes}.');
        }
    }
    db.transaction(() => {
        for (const lang of ['vi', 'zh']) settings.set('usdt_order_note_' + lang, notes[lang], actor);
    })();
}

// Hash do khách cung cấp chỉ là gợi ý đối chiếu, không phải bằng chứng đã trả tiền.
function submitOrderHash(userId, orderId, raw) {
    const hash = String(raw || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) return 'invalid';
    return db.transaction(() => {
        const order = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(orderId, userId);
        if (!order || order.pay_method !== 'usdt') return 'not_found';
        if (order.usdt_txid) return order.usdt_txid.toLowerCase() === hash ? 'paid' : 'other';
        if (!['pending', 'expired'].includes(order.status)) return 'handled';
        const used = db.prepare('SELECT order_id, result FROM usdt_seen WHERE lower(txid)=?').get(hash);
        if (used?.order_id && used.order_id !== order.id) return 'other';
        if (db.prepare('SELECT 1 FROM orders WHERE lower(usdt_txid)=? AND id<>?').get(hash, order.id)
            || db.prepare('SELECT 1 FROM usdt_topups WHERE lower(txid)=?').get(hash)) return 'other';
        db.prepare('UPDATE orders SET usdt_submitted_txid=? WHERE id=?').run(hash, order.id);
        return used?.result === 'usdt_unmatched' ? 'review' : 'waiting';
    })();
}

/** Ảnh QR chứa địa chỉ ví (ví điện thoại quét là điền sẵn địa chỉ). */
async function qrImage() {
    return require('qrcode').toBuffer(address(), { type: 'png', width: 480, margin: 2, errorCorrectionLevel: 'M' });
}

// Sửa đúng các câu hướng dẫn đơn hàng cũ từng được dùng cho nạp ví;
// chỉ chuẩn hóa khi hiển thị, không ghi lại cấu hình đang lưu.
function topupNote(text) {
    return text.replace('Bot chỉ tự giao khi khớp duy nhất một đơn; nhiều đơn trùng tiền cần đối soát.',
        'Bot chỉ cộng số dư ví sau khi xác minh giao dịch và đúng lệnh nạp; không cộng lại giao dịch đã xử lý.')
        .replace('Lệnh thanh toán được giữ {minutes} phút.', 'Lệnh nạp có hiệu lực {minutes} phút.')
        .replace('⚠️ 付款须知', '⚠️ 充值须知')
        .replace('仅唯一匹配订单会自动发货，同金额多订单需核对。', '核实交易与充值单一致后才会计入钱包余额，已处理的交易不会重复入账。')
        .replace('付款有效期 {minutes} 分钟。', '充值有效期 {minutes} 分钟。');
}
const topupSettings = () => ({
    minutes: Number(settings.get('usdt_topup_minutes', '30')) || 30,
    note: topupNote(settings.get('usdt_topup_note', '⚠️ Lưu ý nạp ví\nChuyển đúng {amount} USDT qua TRC20, phí gửi trả riêng. Sau khi chuyển, bấm Gửi TX hash. Bot xác minh giao dịch trước khi cộng số dư ví, không cộng trùng. Lệnh nạp có hiệu lực {minutes} phút.')),
    noteZh: topupNote(settings.get('usdt_topup_note_zh', '')),
});

function topupInstructions(deposit, lang = 'vi') {
    const configured = topupSettings();
    const note = lang === 'zh' ? configured.noteZh || '⚠️ 充值须知\n请确保实际到账 {amount} USDT，手续费另付。仅支持 TRON（TRC20）网络，选错网络可能导致资产丢失。\n转账后点击提交 TX hash。核实交易与充值单一致后才会计入钱包余额，已处理的交易不会重复入账。充值有效期 {minutes} 分钟。' : configured.note;
    return note.replace(/\{amount\}/g, format(deposit.micro))
        .replace(/\{minutes\}/g, String(Math.ceil((deposit.expires - deposit.opened) / 60000)));
}

function createDeposit(userId, vnd) {
    const wallet = require('./walletService');
    if (!enabled() || !Number.isSafeInteger(vnd) || vnd < wallet.MIN_TOPUP || vnd > wallet.MAX_TOPUP) return null;
    const now = Date.now(), addr = address(), micro = quoteMicro(vnd);
    const existing = db.prepare('SELECT * FROM usdt_topups WHERE user_id=? AND vnd=? AND micro=? AND address=? AND expires>? AND credited=0 ORDER BY id DESC LIMIT 1')
        .get(userId,vnd,micro,addr,now);
    if (existing) return existing;
    const id = db.prepare('INSERT INTO usdt_topups(user_id,vnd,micro,address,opened,expires) VALUES(?,?,?,?,?,?)')
        .run(userId,vnd,micro,addr,now,now + topupSettings().minutes * 60000).lastInsertRowid;
    return db.prepare('SELECT * FROM usdt_topups WHERE id=?').get(id);
}

function settleDeposit(id) {
    return db.transaction(() => {
        const d = db.prepare('SELECT * FROM usdt_topups WHERE id=?').get(id);
        if (!d || d.credited || !d.txid) return false;
        const receipt = db.prepare("SELECT * FROM payment_transactions WHERE message_id=? AND result='deposit_wait' AND credited_user IS NULL").get('tron:'+d.txid);
        if (!receipt || receipt.note !== 'NAP-USDT-'+d.id) return false;
        const wallet = require('./walletService');
        if (!wallet.credit(d.user_id,d.vnd,'topup',{ref:'tron:'+d.txid,note:receipt.note})) return false;
        db.prepare('UPDATE usdt_topups SET credited=1 WHERE id=?').run(d.id);
        db.prepare("UPDATE payment_transactions SET credited_user=?,result='topup' WHERE id=?").run(d.user_id,receipt.id);
        db.prepare("UPDATE usdt_seen SET result='topup' WHERE txid=?").run(d.txid);
        return true;
    })();
}

function submitHash(userId,id,hash) {
    if (!/^[a-f0-9]{64}$/i.test(hash)) return 'invalid';
    const d = db.prepare('SELECT * FROM usdt_topups WHERE id=? AND user_id=?').get(id,userId);
    if (!d) return 'invalid';
    if (d.credited) return 'paid';
    db.prepare('UPDATE usdt_topups SET txid=? WHERE id=?').run(hash.toLowerCase(),id);
    return settleDeposit(id) ? 'paid' : 'waiting';
}

/** Đọc ví, khớp đơn, giao hàng. Trả về { delivered, unmatched }. */
let polling = false;
async function poll(bot) {
    if (polling) return { delivered: 0, unmatched: 0 };
    polling = true;
    try { return await require('./aieraUpdate').gate.run(() => pollOnce(bot), {delivered:0,unmatched:0}); } finally { polling = false; }
}

async function pollOnce(bot) {
    if (!enabled()) return { delivered: 0, unmatched: 0 };
    const addr = address();
    // Chỉ xét giao dịch từ lúc bật / đổi ví (tiền nhận trước đó không phải của khách bot)
    const since = Math.max(Date.now() - LOOKBACK_MS, parseInt(settings.get('usdt_since', '0'), 10) || 0);
    const url = `https://api.trongrid.io/v1/accounts/${addr}/transactions/trc20?only_to=true&only_confirmed=true&limit=50`
        + `&contract_address=${USDT_CONTRACT}&min_timestamp=${since}`;
    const headers = { Accept: 'application/json' };
    const key = settings.get('trongrid_key', '');
    if (key) headers['TRON-PRO-API-KEY'] = key;
    const transfers = [];
    try {
        let cursor = '';
        const visited = new Set();
        do {
            const pageUrl = cursor ? url + '&fingerprint=' + encodeURIComponent(cursor) : url;
            const res = await fetchImpl(pageUrl, { headers, signal: AbortSignal.timeout(15000) });
            const page = JSON.parse(await res.text());
            if (res.ok === false || !Array.isArray(page?.data) || page.success === false)
                throw new Error('TronGrid trả về dữ liệu không hợp lệ');
            transfers.push(...page.data);
            cursor = page.meta?.fingerprint || '';
            if (cursor && visited.has(cursor)) throw new Error('TronGrid lặp lại trang giao dịch');
            visited.add(cursor);
        } while (cursor);
    } catch (e) {
        settings.set('usdt_last_error', e.name === 'TimeoutError' ? 'TronGrid không trả lời (quá thời gian)' : e.message);
        throw e;
    }
    // Tình trạng đọc ví (hiện trên trang Ví USDT)
    settings.set('usdt_last_poll_at', String(Date.now()));
    settings.set('usdt_last_error', '');

    let delivered = 0, unmatched = 0;
    // Cũ trước mới sau: ai trả trước được xử lý trước
    const txs = transfers.sort((a, b) => (a.block_timestamp || 0) - (b.block_timestamp || 0));
    for (const tx of txs) {
        if (!tx || !tx.transaction_id || tx.to !== addr) continue;
        if ((tx.block_timestamp || 0) < since) continue;
        if (!tx.token_info || tx.token_info.address !== USDT_CONTRACT) continue; // chỉ USDT thật, bỏ token giả
        const micro = parseInt(tx.value, 10);
        if (!(micro > 0)) continue;
        // Giành giao dịch: mỗi giao dịch chỉ xử lý 1 lần (kể cả 2 vòng đọc chạy cùng lúc)
        const fresh = db.prepare('INSERT OR IGNORE INTO usdt_seen (txid, amount, from_addr, block_ts) VALUES (?, ?, ?, ?)')
            .run(tx.transaction_id, micro, tx.from || '', tx.block_timestamp || Date.now()).changes;
        const seen = db.prepare('SELECT * FROM usdt_seen WHERE txid = ?').get(tx.transaction_id);
        if (!fresh && seen.result) continue;

        const bound = db.prepare('SELECT * FROM orders WHERE usdt_txid = ?').get(tx.transaction_id);
        const candidates = db.prepare(`
            SELECT DISTINCT o.* FROM usdt_waits w JOIN orders o ON o.id = w.order_id
            WHERE w.amount = ? AND w.opened <= ? AND (w.closed IS NULL OR w.closed >= ?)
        `).all(micro, tx.block_timestamp, tx.block_timestamp);
        const deposits = db.prepare('SELECT * FROM usdt_topups WHERE address=? AND micro=? AND opened<=? AND expires>=?')
            .all(addr,micro,tx.block_timestamp,tx.block_timestamp);
        const reserved = deposits.length === 1 && db.prepare("SELECT 1 FROM payment_transactions WHERE code='USDT' AND note=? AND result IN ('deposit_wait','topup')").get('NAP-USDT-'+deposits[0].id);
        if (!reserved && !bound && deposits.length === 1 && !deposits[0].credited && !candidates.length) {
            const d = deposits[0];
            db.transaction(() => {
                db.prepare("UPDATE usdt_seen SET result='deposit_wait' WHERE txid=?").run(tx.transaction_id);
                require('./transactionService').record({messageId:'tron:'+tx.transaction_id, code:'USDT', amount:d.vnd,
                    result:'deposit_wait',note:'NAP-USDT-'+d.id});
                settleDeposit(d.id);
            })();
            continue;
        }
        const candidate = !deposits.length && candidates.length === 1 && candidates[0];
        const order = bound || (candidate && candidate.pay_method === 'usdt' && !candidate.usdt_txid
            && ['pending', 'expired'].includes(candidate.status) && candidate);
        if (!order) {
            unmatched++;
            await unmatchedPayment(bot, tx, micro);
            continue;
        }
        db.prepare('UPDATE orders SET usdt_txid = ? WHERE id = ?').run(tx.transaction_id, order.id);
        const r = order.status === 'delivered' ? (order.delivery_sent ? 'delivered' : 'delivered_send_failed')
            : order.status === 'paid' || order.status === 'refunded' ? 'paid_no_stock' : await deliver(bot, order);
        db.transaction(() => {
            db.prepare('UPDATE usdt_seen SET order_id = ?, result = ? WHERE txid = ?').run(order.id, r, tx.transaction_id);
            require('./transactionService').record({
                messageId: 'tron:' + tx.transaction_id, code: 'USDT', amount: order.total_price, result: r, orderId: order.id,
                note: `${format(micro)} USDT từ ${tx.from || '?'}`,
            });
        })();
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
    db.transaction(() => {
        db.prepare("UPDATE usdt_seen SET result='usdt_unmatched' WHERE txid=?").run(tx.transaction_id);
        require('./transactionService').record({
        messageId: 'tron:' + tx.transaction_id, code: 'USDT', amount: vnd, result: 'usdt_unmatched',
        note: `${format(micro)} USDT từ ${tx.from || '?'} (không khớp đơn nào)`,
        });
    })();
    const link = `https://tronscan.org/#/transaction/${tx.transaction_id}`;
    if (!bot) return;
    await require('./notifyService').notifyTeam(bot,
        `💵 <b>USDT vào ví nhưng KHÔNG khớp đơn nào</b>\nSố tiền: <b>${format(micro)} USDT</b> (≈ ${new Intl.NumberFormat('vi-VN').format(vnd)}đ)\n` +
        `Từ ví: <code>${tx.from || '?'}</code>\n${link}\n\n` +
        `Có thể khách chuyển sai số lẻ hoặc chuyển sau khi đơn bị hủy. Hỏi ID khách rồi vào trang quản lý → Ví USDT → "Cộng vào ví khách".`,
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
    const where = filter === 'matched' ? 'AND s.order_id IS NOT NULL' : filter === 'unmatched' ? "AND s.result='usdt_unmatched'" : '';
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
    const all = db.prepare(`SELECT amount, result, COALESCE(block_ts, CAST(strftime('%s', created_at) AS INTEGER) * 1000) AS ts FROM usdt_seen`).all();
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
            unmatched: period.filter((r) => r.result === 'usdt_unmatched').length,
        },
        pending,
        status: {
            enabled: enabled(), address: address(),
            lastPollAt: parseInt(settings.get('usdt_last_poll_at', '0'), 10) || null,
            lastError: settings.get('usdt_last_error', '') || null,
        },
    };
}

module.exports = { submitOrderHash, orderNotes, orderInstructions, saveOrderNotes, createDeposit, submitHash, topupSettings, topupInstructions, ledger, validAddress, enabled, address, quoteMicro, useUsdt, useBank, qrImage, poll, format, start, setFetch, USDT_CONTRACT, UNIT };
