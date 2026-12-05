#!/usr/bin/env node
/**
 * "Cài đặt ban đầu" cho người không rành kỹ thuật: mở một trang web CHỈ trên máy này để nhập
 *   - Token bot (từ @BotFather), ID Telegram của chủ shop, mật khẩu sao lưu.
 * Thông tin được cất vào file bí mật ngoài thư mục bot (src/secretsFile.js), khóa quyền chỉ người dùng hiện tại đọc.
 * File .env cũ trong thư mục bot (nếu có) được chuyển sang đó rồi xóa.
 *
 * An toàn: chỉ nghe 127.0.0.1, cổng ngẫu nhiên, đường dẫn có mã một lần, kiểm tra Host (chặn DNS rebinding),
 * tự tắt sau khi lưu hoặc sau 20 phút. Không bao giờ in token / mật khẩu ra trang.
 * Chạy: bấm đúp "Dieu khien bot\7. Cai dat ban dau" (hoặc: node scripts/setup.js)
 */
const http = require('http');
const crypto = require('crypto');
const secrets = require('../src/secretsFile');

const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,}$/;
const ID_RE = /^[1-9]\d{0,14}$/;
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function telegramGetMe(token) {
    return telegramRead(token, 'getMe');
}

async function telegramRead(token, method) {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify(method === 'getUpdates' ? {timeout:0,limit:100} : {}),
        signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw Object.assign(new Error('Telegram từ chối yêu cầu.'), {code:j.error_code || r.status});
    return j.result;
}

function page({ key, current, error, values = {} }) {
    const tokenState = current.BOT_TOKEN ? `Đã có (${esc(secrets.mask(current.BOT_TOKEN))}). Để trống = giữ nguyên.` : 'Chưa có — bắt buộc nhập.';
    const backupState = current.BACKUP_PASSPHRASE ? 'Đã có. Để trống = giữ nguyên.' : 'Chưa có (chưa bật sao lưu tự động).';
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cài đặt ban đầu · Shop Bot</title>
<style>
body{font-family:system-ui,Segoe UI,Arial,sans-serif;background:#fbf7f2;color:#2b2118;margin:0;padding:24px}
.card{max-width:620px;margin:0 auto;background:#fff;border:1px solid #eadfd3;border-radius:16px;padding:24px 28px;box-shadow:0 6px 24px #0000000d}
h1{font-size:22px;margin:0 0 4px}p{line-height:1.5}.muted{color:#7a6a5b;font-size:14px}
label{display:block;font-weight:600;margin:18px 0 6px}input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d9cbbd;border-radius:10px;font-size:15px}
.help{font-weight:400;color:#7a6a5b;font-size:13px;margin-top:4px}
button{margin-top:22px;width:100%;padding:12px;border:0;border-radius:10px;background:#e8792b;color:#fff;font-size:16px;font-weight:700;cursor:pointer}
.err{background:#fde8e6;color:#9b2c1f;padding:10px 14px;border-radius:10px;margin-top:12px}
.note{background:#fff5e6;color:#7a4b10;padding:10px 14px;border-radius:10px;margin-top:12px;font-size:14px}
</style></head><body><div class="card">
<h1>🔐 Cài đặt ban đầu</h1>
<p class="muted">Trang này chỉ mở được trên máy này. Thông tin được cất vào chỗ riêng của tài khoản Windows (không nằm trong thư mục bot) và khóa để chỉ bạn đọc được.</p>
${error ? `<div class="err">${esc(error)}</div>` : ''}
<form method="post" action="/${key}" autocomplete="off">
<input type="hidden" name="key" value="${key}">
<label>Token bot
<input name="bot_token" type="password" placeholder="123456789:AAH..." autocomplete="off">
<div class="help">${tokenState}<br>Lấy ở Telegram: mở <b>@BotFather</b> → /mybots → chọn bot → <b>API Token</b>.</div></label>
<label>ID Telegram của chủ shop (admin)
<input name="admin_id" inputmode="numeric" required value="${esc(values.admin_id !== undefined ? values.admin_id : current.ADMIN_ID || '')}">
<div class="help">Người này nhận tin báo đơn, báo cáo và đăng nhập trang quản lý bằng mã.<br>Bot mới chưa chạy: nhập token rồi bấm nút bên dưới. Trang sẽ hướng dẫn mở đúng bot để lấy ID, chưa cần lưu cấu hình. Bot đã chạy: gửi <b>/myid</b> trực tiếp cho bot.</div></label>
<button type="button" id="lookup-id">Lấy ID từ bot mới</button>
<p id="lookup-status" class="help" role="status"></p>
<a id="lookup-link" hidden target="_blank" rel="noopener noreferrer">Mở bot mới và bấm Start</a>
<label>Mật khẩu sao lưu
<input name="backup_pass" type="password" placeholder="Ít nhất 12 ký tự" autocomplete="new-password">
<div class="help">${backupState} Dùng để mã hoá bản sao lưu dữ liệu hằng ngày.</div></label>
<label>Nhập lại mật khẩu sao lưu
<input name="backup_pass2" type="password" autocomplete="new-password"></label>
<div class="note">⚠️ Ghi mật khẩu sao lưu ra giấy và cất kỹ: <b>mất là không mở được bản sao lưu</b>. Đổi mật khẩu thì các bản sao lưu cũ vẫn cần mật khẩu cũ.</div>
<button type="submit">💾 Lưu</button>
</form></div>
<script nonce="${key}">
const lookup=document.getElementById('lookup-id');
lookup.addEventListener('click',async()=>{
  const form=lookup.form, status=document.getElementById('lookup-status'), link=document.getElementById('lookup-link');
  lookup.disabled=true; status.textContent='Đang kiểm tra bot mới…'; link.hidden=true;
  try {
    const body=new URLSearchParams({key:form.elements.key.value,action:'lookup_id',bot_token:form.elements.bot_token.value});
    const response=await fetch(location.pathname,{method:'POST',body});
    const data=await response.json();
    status.textContent=data.message || 'Chưa lấy được ID.';
    if(data.botUrl){link.href=data.botUrl;link.hidden=false;}
    if(data.adminId){form.elements.admin_id.value=data.adminId;}
  }catch(e){status.textContent='Không kết nối được trang cài đặt. Hãy mở lại trang rồi thử lại.';}
  finally{lookup.disabled=false;}
});
</script></body></html>`;
}

function donePage({ file, botName, locked, migrated }) {
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Đã lưu</title>
<style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;background:#fbf7f2;color:#2b2118;padding:24px}.card{max-width:620px;margin:0 auto;background:#fff;border:1px solid #eadfd3;border-radius:16px;padding:24px 28px}code{background:#f3ece4;padding:2px 6px;border-radius:6px}</style>
</head><body><div class="card"><h1>✅ Đã lưu</h1>
${botName ? `<p>Bot: <b>@${esc(botName)}</b></p>` : ''}
<p>Thông tin bí mật được cất ở: <code>${esc(file)}</code>${locked ? ' (chỉ tài khoản Windows của bạn đọc được)' : ''}.</p>
${migrated ? '<p>File <code>.env</code> cũ trong thư mục bot đã được chuyển sang đây và xóa khỏi thư mục bot.</p>' : ''}
<p><b>Bước tiếp:</b> nếu bot đang chạy, bấm <b>2. Dung bot</b> rồi <b>1. Chay bot</b> để dùng thông tin mới. Nếu chưa chạy, bấm <b>1. Chay bot</b>.</p>
<p>Bạn có thể đóng trang này.</p></div></body></html>`;
}

function readBody(req) {
    return new Promise((resolve) => {
        let data = '';
        req.on('data', (c) => { data += c; if (data.length > 20000) req.destroy(); });
        req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(data))));
    });
}

/** Tạo máy chủ cài đặt (chưa listen). Dùng chung cho chạy thật và test. */
/** ID admin cũng có thể đã được đặt trên trang quản lý (được ưu tiên): cập nhật luôn cho thống nhất. */
function syncAdminSettingInDb(adminId) {
    try {
        secrets.load();
        const db = require('../src/database');
        db.prepare("UPDATE settings SET value = ? WHERE key = 'admin_telegram_id'").run(String(adminId));
    } catch (e) { /* chưa có database thì bỏ qua */ }
}

function createSetupServer({
    secret = secrets.secretPath(), project = secrets.projectPath(), getMe = telegramGetMe, onDone = () => {},
    syncAdmin = syncAdminSettingInDb,
    getUpdates = token => telegramRead(token, 'getUpdates'),
    getWebhookInfo = token => telegramRead(token, 'getWebhookInfo'),
} = {}) {
    const key = crypto.randomBytes(24).toString('hex');
    const challenge = 'setup_' + crypto.randomBytes(16).toString('hex');
    let lookupBusy = false;
    const server = http.createServer(async (req, res) => {
        const send = (status, html, json = false) => {
            res.writeHead(status, {
                'Content-Type': json ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
                'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${key}'; connect-src 'self'; form-action 'self'`,
            });
            res.end(html);
        };
        const port = server.address() && server.address().port;
        const okHost = [`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host || ''));
        if (!okHost || req.url !== '/' + key) return send(403, 'Không có quyền. Hãy mở lại bằng nút "7. Cai dat ban dau".');

        const current = secrets.readFile(secret);
        Object.assign(current, Object.fromEntries(Object.entries(secrets.readFile(project)).filter(([k]) => !(k in current))));
        if (req.method === 'GET') return send(200, page({ key, current }));
        if (req.method !== 'POST') return send(405, 'Không hỗ trợ.');

        const b = await readBody(req);
        if (b.key !== key) return send(403, 'Không có quyền.');
        if (b.action === 'lookup_id') {
            const reply = (status, data) => send(status, JSON.stringify(data), true);
            const token = String(b.bot_token || '').trim();
            if (!TOKEN_RE.test(token)) return reply(400, {message:'Nhập token bot mới đúng dạng lấy từ BotFather trước.'});
            if (token === current.BOT_TOKEN || token === process.env.BOT_TOKEN) return reply(400, {message:'Token này đã có trong cấu hình. Để tránh ảnh hưởng bot đang dùng, hãy gửi /myid cho bot đó; nút này chỉ dành cho bot mới chưa cấu hình/chạy.'});
            if (lookupBusy) return reply(409, {message:'Đang lấy ID. Vui lòng chờ rồi thử lại.'});
            lookupBusy = true;
            try {
                const me = await getMe(token);
                if (!/^[A-Za-z0-9_]{5,32}$/.test(me.username || '')) throw new Error('Bot không có username hợp lệ.');
                const webhook = await getWebhookInfo(token);
                if (webhook.url) return reply(409, {message:'Bot này đang dùng webhook. Không thay đổi kết nối; hãy lấy /myid trên bot đang chạy.'});
                const botUrl = `https://t.me/${me.username}?start=${challenge}`;
                const updates = await getUpdates(token);
                const candidates = new Set((Array.isArray(updates) ? updates : []).filter(update => {
                    const m = update.message;
                    return m?.chat?.type === 'private' && !m.from?.is_bot && m.from?.id === m.chat.id &&
                        ID_RE.test(String(m.from?.id)) && m.text === '/start ' + challenge;
                }).map(update => String(update.message.from.id)));
                if (candidates.size > 1) return reply(409, {message:'Có nhiều tài khoản bấm liên kết này. Hãy mở lại trang cài đặt và chỉ dùng tài khoản chủ shop.'});
                if (!candidates.size) return reply(200, {botUrl,message:'Bấm liên kết bên dưới, chọn Start trong bot mới, rồi quay lại bấm Lấy ID từ bot mới lần nữa. Bot chưa chạy nên chưa trả lời là bình thường.'});
                return reply(200, {adminId:[...candidates][0],message:'Đã điền ID từ tài khoản vừa bấm Start qua liên kết này. Kiểm tra lại ID rồi bấm Lưu để hoàn tất.'});
            } catch (error) {
                return reply(400, {message:error.code === 409 ? 'Bot có thể đang được chương trình khác đọc tin. Không chạy đồng thời; dùng /myid trên bot đang chạy.' : error.code === 401 ? 'Token không hợp lệ hoặc đã bị đổi. Kiểm tra lại BotFather.' : 'Chưa đọc được Telegram. Kiểm tra kết nối mạng và token rồi thử lại.'});
            } finally { lookupBusy = false; }
        }
        const fail = (msg) => send(400, page({ key, current, error: msg, values: { admin_id: b.admin_id } }));

        const token = String(b.bot_token || '').trim();
        const adminId = String(b.admin_id || '').trim();
        const pass = String(b.backup_pass || ''), pass2 = String(b.backup_pass2 || '');
        if (!token && !current.BOT_TOKEN) return fail('Cần nhập token bot.');
        if (token && !TOKEN_RE.test(token)) return fail('Token bot không đúng dạng (ví dụ 123456789:AAH...). Hãy chép lại từ @BotFather.');
        if (!ID_RE.test(adminId)) return fail('ID Telegram của chủ shop là một dãy số (ví dụ 123456789).');
        if (pass || pass2) {
            if (pass.length < 12) return fail('Mật khẩu sao lưu cần ít nhất 12 ký tự.');
            if (pass !== pass2) return fail('Hai ô mật khẩu sao lưu không khớp.');
        }
        let botName = null;
        if (token) {
            try {
                botName = (await getMe(token)).username;
            } catch (e) {
                return fail('Telegram không nhận token này (sai token hoặc bot đã bị đổi token). Kiểm tra lại ở @BotFather. Nếu máy mất mạng, hãy kết nối mạng rồi thử lại.');
            }
        }
        let r;
        try {
            r = secrets.save({ BOT_TOKEN: token, ADMIN_ID: adminId, BACKUP_PASSPHRASE: pass }, { secret, project, migrate: true });
        } catch (e) {
            return fail('Không lưu được: ' + e.message);
        }
        syncAdmin(adminId);
        send(200, donePage({ file: r.file, botName, locked: r.locked, migrated: r.migrated }));
        onDone();
    });
    return { server, key };
}

module.exports = { createSetupServer, telegramGetMe };

if (require.main === module) {
    const { server, key } = createSetupServer({
        onDone: () => setTimeout(() => process.exit(0), 3000),
    });
    server.listen(0, '127.0.0.1', () => {
        const url = `http://127.0.0.1:${server.address().port}/${key}`;
        console.log('Mở trang cài đặt:', url);
        const cp = require('child_process');
        if (process.platform === 'win32') cp.exec(`start "" "${url}"`);
        else cp.exec(`xdg-open "${url}"`);
    });
    setTimeout(() => process.exit(0), 20 * 60 * 1000).unref();
}
