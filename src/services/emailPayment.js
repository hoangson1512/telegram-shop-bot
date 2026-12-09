/**
 * Tự động xác nhận thanh toán qua email biến động số dư của ngân hàng (Gmail/IMAP).
 *
 * Luồng: bot kiểm tra hộp thư mỗi N giây -> lấy email từ ngân hàng -> tìm mã đơn
 * (PAYxxxxxx) trong nội dung -> kiểm tra số tiền -> giao hàng cho khách.
 * Mỗi email chỉ được xử lý một lần (lưu Message-ID trong bảng processed_emails).
 */
const config = require('../config');
const db = require('../database');
const orderService = require('./orderService');
const wallet = require('./walletService');
const i18n = require('../i18n');

// Mã chuyển khoản: TRANOxxxxxx (đơn hàng hoặc nạp ví — tra trong database), mã cũ PAYxxxxxx / NAPxxxxxx vẫn nhận
const transferCode = require('../utils/transferCode');
const CODE_REGEX = transferCode.CODE_REGEX;

/** Biến HTML thành text thô (khi email không có phần text/plain). */
function htmlToText(html) {
    return String(html || '')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ');
}

/** Tìm mã đơn trong nội dung email. Trả về null nếu không có. */
function extractCode(text) {
    const match = String(text || '').toUpperCase().match(CODE_REGEX);
    return match ? match[1] + match[2] : null;
}

function toInt(numStr) {
    const n = parseInt(String(numStr).replace(/[.,\s]/g, ''), 10);
    return Number.isFinite(n) ? n : null;
}

/**
 * Tìm số tiền giao dịch. Cố ý thận trọng: nếu không chắc chắn thì trả về null
 * (khi đó bot KHÔNG tự giao hàng mà báo admin xử lý tay).
 */
function extractAmount(text, customRegex = '') {
    const t = String(text || '');

    // 1. Regex tự cấu hình trong .env (nhóm bắt đầu tiên là số tiền)
    if (customRegex) {
        try {
            const m = t.match(new RegExp(customRegex, 'i'));
            if (m && m[1]) return toInt(m[1]);
        } catch (e) {
            console.error('⚠️ EMAIL_AMOUNT_REGEX không hợp lệ:', e.message);
        }
    }

    // 2. Mọi số đứng trước "VND / VNĐ / đ"
    const re = /([+\-]?\s?\d{1,3}(?:[.,]\d{3})+|[+\-]?\s?\d{4,})\s*(?:VND|VNĐ|VNĐ|đ|₫)/gi;
    const found = [];
    let m;
    while ((m = re.exec(t)) !== null) {
        found.push({
            raw: m[1].replace(/\s/g, ''),
            before: t.slice(Math.max(0, m.index - 40), m.index).toLowerCase(),
        });
    }

    // 2a. Ưu tiên số có dấu "+" (tiền vào)
    const plus = found.find((f) => f.raw.startsWith('+'));
    if (plus) return toInt(plus.raw);

    // 2a'. Số đứng ngay sau chữ "tăng" (VD Timo: "Tài khoản ... vừa tăng 60.000 VND")
    const inc = found.find((f) => /(tăng|tang|increased?|credited)\s*$/i.test(f.before));
    if (inc) return toInt(inc.raw);

    // 2b. Số đứng ngay sau từ khoá "số tiền / amount / ghi có..." (và không phải số dư)
    const keyed = found.find(
        (f) =>
            /(số tiền|so tien|amount|ghi có|ghi co|credit|giá trị gd|gia tri gd)/.test(f.before) &&
            !/(số dư|so du|balance)/.test(f.before.slice(-18))
    );
    if (keyed) return toInt(keyed.raw);

    return null;
}

/**
 * Chủ shop không rành kỹ thuật chỉ cần gõ "chữ đứng ngay trước số tiền" trong email ngân hàng của họ
 * (vd. "Số tiền GD", "Bien dong", "PS:") → bot tự đổi thành mẫu tìm số tiền.
 */
function phraseToRegex(phrase) {
    const p = String(phrase || '').trim();
    if (!p) return '';
    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return `${escaped}\\s*[:：]?\\s*\\+?\\s*(\\d{1,3}(?:[.,]\\d{3})+|\\d{4,})`;
}

/** Thử đọc một email mẫu (nút "Thử đọc email" trên trang Cài đặt): mã đơn, số tiền, có giống tiền ra không. */
function analyze(text, customRegex = config.EMAIL.AMOUNT_REGEX) {
    const body = String(text || '');
    return {
        code: extractCode(body),
        amount: extractAmount(body, customRegex),
        outgoing: looksOutgoing(body),
    };
}

/**
 * Chống giả mạo: Gmail ghi kết quả kiểm tra chữ ký vào header Authentication-Results.
 * Chỉ chấp nhận khi DKIM = pass và tên miền ký thuộc tên miền ngân hàng đã khai báo.
 */
function isAuthentic(authResults, fromList) {
    const header = Array.isArray(authResults) ? authResults.join(' ') : String(authResults || '');
    const domains = fromList.map((f) => f.toLowerCase().split('@').pop());
    const re = /dkim=pass[^;]*?header\.(?:d|i)=@?([^\s;]+)/gi;
    let m;
    while ((m = re.exec(header)) !== null) {
        const signer = m[1].toLowerCase().replace(/^.*@/, '');
        if (domains.some((d) => signer === d || signer.endsWith('.' + d))) return true;
    }
    return false;
}

/**
 * Email có vẻ là TIỀN RA (chuyển đi, trừ tiền, ghi nợ...) thay vì tiền vào?
 * Cố ý nghiêng về an toàn: nghi ngờ thì KHÔNG giao hàng, chỉ báo admin xem tay.
 */
function looksOutgoing(text) {
    const t = String(text || '');
    // Số tiền mang dấu trừ: "-50,000 VND"
    if (/(^|[\s:(])-\s?\d[\d.,]*\s*(?:VND|VNĐ|đ|₫)/i.test(t)) return true;
    // Từ khoá tiền ra
    return /(số dư giảm|so du giam|ghi nợ|ghi no\b|debit|trừ tiền|tru tien|chuyển đi|chuyen di|rút tiền|rut tien|\bgiảm\b|\bgiam\b)/i.test(t);
}

async function notifyAdmin(bot, text) {
    if (!config.ADMIN_ID) return;
    try {
        await bot.telegram.sendMessage(config.ADMIN_ID, text, { parse_mode: 'HTML' });
    } catch (err) {
        console.error('Không gửi được thông báo cho admin:', err.message);
    }
}

const isProcessed = (messageId) =>
    !!db.prepare('SELECT 1 FROM processed_emails WHERE message_id = ?').get(messageId);

const markProcessed = (messageId, result) =>
    db.prepare('INSERT OR IGNORE INTO processed_emails (message_id, result) VALUES (?, ?)').run(messageId, result);

const fmt = (n) => new Intl.NumberFormat('vi-VN').format(n) + 'đ';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function notifyCustomer(bot, userId, text, keyboard) {
    try {
        await bot.telegram.sendMessage(userId, text, { parse_mode: 'HTML', ...(keyboard ? { reply_markup: keyboard } : {}) });
    } catch (e) {
        /* khách có thể đã chặn bot */
    }
}

/** Nút "Trả bằng số dư" cho đơn chờ mới nhất mà ví khách đã đủ tiền (nếu có). */
function walletPayKeyboard(userId) {
    const bal = wallet.getBalance(userId);
    const o = db.prepare(`
        SELECT id, total_price FROM orders
        WHERE user_id = ? AND status IN ('pending', 'expired') AND total_price <= ?
        ORDER BY id DESC LIMIT 1
    `).get(userId, bal);
    if (i18n.langOf(userId) === 'zh') return null;
    const text = i18n.t(i18n.langOf(userId), 'btn_pay_order', { id: o && o.id, total: o && fmt(o.total_price) });
    return o ? { inline_keyboard: [[{ text, callback_data: `paywallet_${o.id}` }]] } : null;
}

/** Email báo tiền vào cho mã nạp NAPxxxxxx: cộng đúng số tiền thực nhận vào ví. */
async function handleTopup(bot, code, amount, ref) {
    const topup = db.prepare('SELECT * FROM topups WHERE code = ?').get(code);
    if (!topup) {
        await notifyAdmin(bot, `⚠️ <b>Nhận tiền với mã nạp không tồn tại</b>\nMã: <code>${code}</code>\nHãy kiểm tra ngân hàng và xử lý tay.`);
        return 'not_found';
    }
    if (amount === null) {
        await notifyAdmin(bot,
            `⚠️ <b>Không đọc được số tiền trong email nạp ví</b>\nMã: <code>${code}</code> (khách ${topup.user_id}).\n` +
                `Hãy kiểm tra ngân hàng rồi cộng tay trên trang quản lý (Khách hàng → Điều chỉnh ví).`);
        return 'no_amount';
    }
    if (!wallet.creditTopup(topup, amount, ref)) return 'topup'; // email này đã cộng rồi
    const bal = wallet.getBalance(topup.user_id);
    await notifyCustomer(bot, topup.user_id,
        i18n.t(i18n.langOf(topup.user_id), 'topup_done', { amount: fmt(amount), bal: fmt(bal) }),
        walletPayKeyboard(topup.user_id));
    const diff = amount !== topup.amount_requested ? ` (khách đặt nạp ${fmt(topup.amount_requested)})` : '';
    await notifyAdmin(bot, `💰 <b>NẠP VÍ tự động</b>\nKhách <code>${topup.user_id}</code> nạp ${fmt(amount)}${diff} — mã ${code}.\nSố dư mới: ${fmt(bal)}.`);
    return 'topup';
}

/** Đoạn nội dung chuyển khoản (để chủ shop đoán khách nào chuyển khi thiếu mã). */
function excerpt(body) {
    const flat = String(body || '').replace(/\s+/g, ' ').trim();
    const m = flat.match(/(?:mô tả|mo ta|nội dung|noi dung|\bnd\b|description)\s*[:：]?\s*(.{1,160})/i);
    return (m ? m[1] : flat).slice(0, 160);
}

/**
 * Xử lý một email và ghi lại giao dịch để đối soát trên CMS (mọi email tiền vào, kể cả không có mã).
 * Kết quả: no_code (không phải tiền vào / tiền ra) | no_code_money (tiền vào không có mã) | not_found | not_pending
 *   | no_amount | underpaid | delivered | delivered_send_failed | paid_no_stock | topup | outgoing_suspect
 */
async function handleEmail(bot, input) {
    const prior = db.prepare('SELECT result FROM processed_emails WHERE message_id = ?').get(input.messageId);
    if (prior) return prior.result;
    const result = await handleEmailCore(bot, input);
    if (result !== 'no_code') {
        try {
            const body = `${input.subject || ''}\n${input.text || ''}`;
            const code = extractCode(body);
            const order = code ? orderService.getByPaymentCode(code) : null;
            require('./transactionService').record({
                messageId: input.messageId,
                code,
                amount: extractAmount(body, config.EMAIL.AMOUNT_REGEX),
                result,
                orderId: order ? order.id : null,
                note: excerpt(body),
            });
        } catch (e) {
            console.error('Không ghi được giao dịch:', e.message);
        }
    }
    db.prepare('UPDATE processed_emails SET result = ? WHERE message_id = ?').run(result, input.messageId);
    db.prepare('UPDATE payment_transactions SET result = ? WHERE message_id = ?').run(result, input.messageId);
    return result;
}

async function handleEmailCore(bot, { messageId, subject, text }) {
    const body = `${subject || ''}\n${text || ''}`;
    const code = extractCode(body);
    if (!code) {
        // Tiền vào nhưng không có mã: thường là khách quên / ghi sai nội dung → báo chủ shop xử lý
        const amount = looksOutgoing(body) ? null : extractAmount(body, config.EMAIL.AMOUNT_REGEX);
        if (amount === null) return 'no_code';
        await notifyAdmin(
            bot,
            `💰 <b>Tiền vào KHÔNG có mã đơn</b>\nSố tiền: <b>${fmt(amount)}</b>\nNội dung: <i>${esc(excerpt(body))}</i>\n\n` +
                `Nếu là khách quên ghi nội dung: trang quản lý → Giao dịch → "Cộng vào ví khách" (nhập ID khách).`
        );
        return 'no_code_money';
    }

    if (looksOutgoing(body)) {
        await notifyAdmin(
            bot,
            `⚠️ <b>Email có mã đơn nhưng giống GIAO DỊCH TIỀN RA</b>\nMã: <code>${code}</code>\n` +
                `Bot KHÔNG tự giao hàng. Hãy kiểm tra ngân hàng; nếu thật sự là tiền vào, bấm xác nhận tay bằng /confirm.`
        );
        return 'outgoing_suspect';
    }

    const amount = extractAmount(body, config.EMAIL.AMOUNT_REGEX);
    const ref = 'email:' + messageId;

    if (transferCode.isTopup(code)) return handleTopup(bot, code, amount, ref);

    const order = orderService.getByPaymentCode(code);
    if (!order) {
        await notifyAdmin(
            bot,
            `⚠️ <b>Nhận tiền nhưng không có đơn khớp</b>\nMã: <code>${code}</code>\n` +
                `Hãy kiểm tra ngân hàng và xử lý tay.`
        );
        return 'not_found';
    }

    if (!['pending', 'expired'].includes(order.status)) {
        // Chuyển trùng / chuyển sau khi đơn đã xong: tiền vào ví khách, không mất
        const kept = amount !== null && wallet.credit(order.user_id, amount, 'duplicate', { ref, orderId: order.id, note: `Đơn #${order.id} (${code})` });
        if (kept) {
            await notifyCustomer(bot, order.user_id, i18n.t(i18n.langOf(order.user_id), 'duplicate', {
                id: order.id, amount: fmt(amount), bal: fmt(wallet.getBalance(order.user_id)),
            }));
        }
        await notifyAdmin(
            bot,
            `⚠️ <b>Email thanh toán cho đơn không còn chờ</b>\nĐơn #${order.id} (${code}) đang ở trạng thái <b>${order.status}</b>.\n` +
                (kept ? `Đã cộng ${fmt(amount)} vào ví khách (chuyển trùng).` : `Có thể khách chuyển tiền hai lần. Hãy kiểm tra.`)
        );
        return 'not_pending';
    }

    if (amount === null) {
        await notifyAdmin(
            bot,
            `⚠️ <b>Không đọc được số tiền trong email</b>\nĐơn #${order.id} (${code}), cần ${fmt(order.total_price)}.\n` +
                `Hãy kiểm tra ngân hàng và bấm xác nhận tay: /confirm ${order.id}`
        );
        return 'no_amount';
    }

    if (amount < order.total_price) {
        // Chuyển thiếu: chưa giao, số đã chuyển giữ trong ví để khách nạp thêm rồi trả bằng số dư
        const kept = wallet.credit(order.user_id, amount, 'underpay', { ref, orderId: order.id, note: `Đơn #${order.id} (${code})` });
        if (kept) {
            const missing = order.total_price - amount;
            await notifyCustomer(bot, order.user_id, i18n.t(i18n.langOf(order.user_id), 'underpay', {
                id: order.id, amount: fmt(amount), missing: fmt(missing),
                bal: fmt(wallet.getBalance(order.user_id)), suggest: Math.max(missing, wallet.MIN_TOPUP),
            }), walletPayKeyboard(order.user_id));
        }
        await notifyAdmin(
            bot,
            `⚠️ <b>Khách chuyển THIẾU tiền</b>\nĐơn #${order.id} (${code}): nhận ${fmt(amount)}, cần ${fmt(order.total_price)}.\n` +
                `Chưa giao hàng. ${kept ? 'Số đã chuyển đã vào ví khách; khách nạp thêm rồi trả bằng số dư.' : ''}`
        );
        return 'underpaid';
    }

    // Đủ tiền -> giao hàng (dùng chung hàm với nút ✅ của admin)
    const { deliverOrder } = require('../handlers/paymentConfirm');
    // Ghi nhận tiền, phần dư và email cùng lúc. Đơn đã trả vẫn có thể giao lại từ CMS.
    db.transaction(() => {
        orderService.markPaid(order.id);
        markProcessed(messageId, 'paid_no_stock');
        if (amount > order.total_price) wallet.credit(order.user_id, amount - order.total_price, 'overpay',
            { ref, orderId: order.id, note: code });
        require('./transactionService').record({ messageId, code, amount, result: 'paid_no_stock', orderId: order.id });
    })();
    const result = await deliverOrder(bot, order.id);

    // Chuyển thừa: phần dư vào ví (kể cả khi hết hàng — tiền đơn được giữ, phần dư vẫn của khách)
    let extra = '';
    if (amount > order.total_price) {
        const over = amount - order.total_price;
        {
            extra = `\n💡 Khách chuyển dư ${fmt(over)} — đã cộng vào ví khách.`;
            await notifyCustomer(bot, order.user_id, i18n.t(i18n.langOf(order.user_id), 'overpay', {
                id: order.id, over: fmt(over), bal: fmt(wallet.getBalance(order.user_id)),
            }));
        }
    }

    if (result.success) {
        // Đã trừ kho nhưng gửi cho khách thất bại: deliverOrder đã báo admin riêng, không báo "thành công" nữa
        if (result.sent === false) return 'delivered_send_failed';
        await notifyAdmin(
            bot,
            `✅ <b>Tự động giao hàng</b>\nĐơn #${order.id} (${code}) — ${fmt(order.total_price)}${extra}`
        );
        return 'delivered';
    }

    // Hết hàng nhưng tiền đã vào: đánh dấu đã thanh toán, báo admin giao tay
    orderService.markPaid(order.id);
    try {
        await bot.telegram.sendMessage(
            order.user_id,
            i18n.t(i18n.langOf(order.user_id), 'paid_no_stock')
        );
    } catch (e) {
        /* khách có thể đã chặn bot */
    }
    if (!result.alerted) {
        await notifyAdmin(
            bot,
            `❗ <b>ĐÃ NHẬN TIỀN nhưng không giao được</b>\nĐơn #${order.id} (${code}): ${result.error}\n` +
                `Hãy nạp thêm hàng hoặc giao tay cho khách.`
        );
    }
    return 'paid_no_stock';
}

/** Lấy danh sách email gần đây từ Gmail và xử lý các email chưa xử lý. */
async function pollOnce(bot, dependencies = {}) {
    const ImapFlow = dependencies.ImapFlow || require('imapflow').ImapFlow;
    const simpleParser = dependencies.simpleParser || require('mailparser').simpleParser;
    const { USER, APP_PASSWORD, HOST, FROM } = config.EMAIL;

    const client = new ImapFlow({
        host: HOST,
        port: 993,
        secure: true,
        auth: { user: USER, pass: APP_PASSWORD },
        logger: false,
    });
    client.on('error', () => {}); // lỗi được bắt ở try/catch bên dưới

    await client.connect();
    try {
        // Email ngân hàng thường bị bộ lọc Gmail đưa vào nhãn riêng (không nằm ở INBOX),
        // nên mặc định đọc "Tất cả thư" (thư mục đặc biệt \All, tên khác nhau theo ngôn ngữ).
        let mailbox = config.EMAIL.MAILBOX;
        if (!mailbox) {
            const boxes = await client.list();
            mailbox = boxes.find((b) => b.specialUse === '\\All')?.path || 'INBOX';
        }
        const lock = await client.getMailboxLock(mailbox);
        try {
            const since = new Date(Date.now() - 2 * 24 * 3600 * 1000);
            const query = { since };
            if (FROM.length === 1) query.from = FROM[0];

            const uids = await client.search(query, { uid: true });
            for (const uid of uids || []) {
                const msg = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
                if (!msg) continue;

                const messageId = msg.envelope.messageId || `uid-${uid}`;
                if (isProcessed(messageId)) continue;

                const parsed = await simpleParser(msg.source);
                const fromAddr = (parsed.from?.value || []).map((a) => (a.address || '').toLowerCase());
                if (FROM.length > 0 && !FROM.some((f) => fromAddr.some((a) => a.includes(f.toLowerCase())))) {
                    markProcessed(messageId, 'skipped_sender');
                    continue;
                }

                if (!config.EMAIL.SKIP_AUTH_CHECK && !isAuthentic(parsed.headers.get('authentication-results'), FROM)) {
                    markProcessed(messageId, 'failed_auth');
                    await notifyAdmin(
                        bot,
                        `🚨 <b>Email nghi giả mạo bị bỏ qua</b>\nTiêu đề: ${String(parsed.subject || '').slice(0, 80)}\n` +
                            `Người gửi hiển thị là ngân hàng nhưng không qua được kiểm tra DKIM của Gmail.`
                    );
                    continue;
                }

                const text = paymentText(parsed);
                const result = await handleEmail(bot, { messageId, subject: parsed.subject, text });
                markProcessed(messageId, result);
                if (result !== 'no_code') console.log(`📧 Email ${messageId} -> ${result}`);
            }
        } finally {
            lock.release();
        }
    } finally {
        await client.logout().catch(() => {});
    }
}

/**
 * Theo dõi sức khỏe việc đọc Gmail để báo admin:
 *  - lỗi kéo dài (3 lần liên tiếp ≈ 1,5 phút) -> báo 1 lần, nhắc lại mỗi 6 giờ nếu vẫn lỗi
 *  - lỗi đăng nhập (mật khẩu ứng dụng sai/bị thu hồi) -> báo ngay
 *  - hoạt động lại -> báo "đã hồi phục"
 * Nhờ vậy mạng chập chờn thoáng qua không làm phiền, nhưng lỗi thật thì admin biết để xác nhận tay.
 */
function createHealthTracker(notify, now = Date.now) {
    const FAIL_THRESHOLD = 3;
    const REMIND_MS = 6 * 60 * 60 * 1000;
    let fails = 0;
    let alerted = false;
    let lastAlert = 0;

    return {
        async ok() {
            const wasAlerted = alerted;
            fails = 0;
            alerted = false;
            if (wasAlerted) {
                await notify('✅ <b>Đã đọc lại được Gmail</b>. Tự động giao hàng đã hoạt động trở lại.');
            }
        },
        async fail(err) {
            fails++;
            const message = String((err && (err.responseText || err.message)) || err);
            const isAuth = /auth|credential|invalid|login|password/i.test(message) || (err && err.authenticationFailed);
            const threshold = isAuth ? 1 : FAIL_THRESHOLD;
            if (fails >= threshold && (!alerted || now() - lastAlert >= REMIND_MS)) {
                alerted = true;
                lastAlert = now();
                await notify(
                    `⚠️ <b>Bot không đọc được Gmail</b> (${fails} lần liên tiếp)\n` +
                        `Lỗi: <code>${message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').slice(0, 200)}</code>\n\n` +
                        `Trong lúc này đơn sẽ <b>KHÔNG tự giao</b>. Hãy xem /pending và xác nhận tay bằng /confirm.\n` +
                        `Nguyên nhân thường gặp: mật khẩu ứng dụng bị đổi/thu hồi, IMAP bị tắt, hoặc mất mạng.`
                );
            }
        },
    };
}

// Tình trạng đọc Gmail cho CMS: 'off' (chưa bật) | 'ok' | 'error' (lần đọc gần nhất lỗi)
let healthState = 'off';
function getHealth() {
    return healthState;
}

/** Lý do chưa thể đọc Gmail (null = đủ cấu hình). Đọc config lúc gọi để thay đổi từ CMS có hiệu lực ngay. */
function missingConfig() {
    const { USER, APP_PASSWORD, FROM } = config.EMAIL;
    if (!USER || !APP_PASSWORD) return 'Chưa cấu hình Gmail / mật khẩu ứng dụng -> tắt tự động xác nhận qua email (vẫn xác nhận tay được).';
    if (!FROM || FROM.length === 0) return 'Chưa đặt email ngân hàng gửi thông báo -> TẮT tự động xác nhận (bắt buộc để chống giả mạo).';
    return null;
}

/**
 * Bắt đầu vòng lặp kiểm tra email. Vòng lặp luôn chạy; mỗi lần đọc lại cấu hình, nên đặt/đổi Gmail trên CMS
 * là có hiệu lực ngay mà không cần khởi động lại bot.
 * @returns {{tick: () => Promise<void>, stop: () => void}}
 */
function start(bot, { poll = pollOnce } = {}) {
    const health = createHealthTracker((text) => notifyAdmin(bot, text));
    let running = false;
    let lastNote = null;

    const tickCore = async () => {
        if (running) return;
        const missing = missingConfig();
        if (missing) {
            healthState = 'off';
            if (lastNote !== missing) { console.log('📧 ' + missing); lastNote = missing; }
            return;
        }
        if (lastNote !== 'on') {
            console.log(`📧 Bật tự động xác nhận qua Gmail (${config.EMAIL.USER}), kiểm tra mỗi ${config.EMAIL.INTERVAL}s.`);
            lastNote = 'on';
        }
        running = true;
        try {
            await poll(bot);
            healthState = 'ok';
            await health.ok();
        } catch (err) {
            console.error('📧 Lỗi đọc email:', err.message);
            healthState = 'error';
            await health.fail(err);
        } finally {
            running = false;
        }
    };

    const tick = () => require('./aieraUpdate').gate.run(tickCore);
    // Hẹn lần đọc kế tiếp theo tốc độ hiện tại (đổi tốc độ trên CMS có hiệu lực từ lần sau)
    let timer = null;
    let stopped = false;
    const schedule = () => {
        if (stopped) return;
        timer = setTimeout(async () => {
            try { await tick(); } finally { schedule(); }
        }, Math.max(10, config.EMAIL.INTERVAL) * 1000);
        if (timer.unref) timer.unref();
    };
    tick();
    schedule();
    return { tick, stop: () => { stopped = true; clearTimeout(timer); } };
}

/** Bổ sung dữ liệu HTML khi bản chữ thiếu thông tin, giữ lại dấu hiệu tiền ra. */
function paymentText(parsed) {
    const plain = String(parsed.text || '');
    const html = htmlToText(parsed.html);
    if (!html) return plain;
    const prefix = `${parsed.subject || ''}\n`;
    const a = analyze(prefix + plain);
    const b = analyze(prefix + html);
    // Hai bản mâu thuẫn: không ghép mã của giao dịch này với tiền của giao dịch khác.
    if ((a.code && b.code && a.code !== b.code) ||
        (a.amount !== null && b.amount !== null && a.amount !== b.amount)) return plain;
    if (a.code && a.amount !== null) return plain;
    return `${plain}\n${html}`;
}

module.exports = { start, getHealth, handleEmail, extractCode, extractAmount, htmlToText, isAuthentic, looksOutgoing, createHealthTracker, phraseToRegex, analyze, paymentText, pollOnce };
