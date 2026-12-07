/**
 * Thông tin BÍ MẬT của bot (token bot, ID admin, mật khẩu sao lưu, mật khẩu ứng dụng Gmail...) được CẤT
 * RA NGOÀI thư mục bot, trong thư mục riêng của tài khoản Windows đang dùng:
 *     Windows: %APPDATA%\ShopBot\bot.env      Linux/VPS: ~/.config/shop-bot/bot.env
 * Lý do: thư mục bot hay bị nén gửi cho người khác / chép sang máy khác / đưa lên mạng → không mang theo bí mật.
 * File được khóa quyền: chỉ tài khoản Windows hiện tại đọc được.
 *
 * Bot đọc file cất trước, rồi mới đến file .env cũ trong thư mục bot (nếu còn), không ghi đè lẫn nhau.
 * Đổi chỗ cất: biến môi trường BOT_ENV_FILE hoặc file .env chỉ định BOT_ENV_FILE của riêng thư mục source.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROJECT_ENV = path.join(__dirname, '..', '.env');

function selectedProfile() {
    if (process.env.BOT_ENV_FILE) return process.env.BOT_ENV_FILE;
    // Chỉ đọc đường dẫn profile tại đây, không ghép token/Gmail trong .env với file dùng chung.
    return readFile(PROJECT_ENV).BOT_ENV_FILE || '';
}

function secretPath() {
    const profile = selectedProfile();
    if (profile) return profile;
    if (process.platform === 'win32' && process.env.APPDATA) return path.join(process.env.APPDATA, 'ShopBot', 'bot.env');
    return path.join(os.homedir(), '.config', 'shop-bot', 'bot.env');
}

/** Đọc file KEY=VALUE thành object (bỏ dòng trống, dòng #). */
function parse(text) {
    const out = {};
    for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
        if (!m) continue;
        let v = m[2].trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        else v = v.replace(/\s+#.*$/, ''); // ghi chú cuối dòng (giống dotenv)
        out[m[1]] = v;
    }
    return out;
}

const readFile = (file) => (file && fs.existsSync(file) ? parse(fs.readFileSync(file, 'utf8')) : {});
const projectPath = () => selectedProfile() ? null : PROJECT_ENV;

/** Nạp vào process.env: file cất trước, .env trong thư mục bot sau; biến đã có sẵn không bị ghi đè. */
function load({ secret = secretPath(), project = projectPath() } = {}) {
    const profile = selectedProfile();
    if (profile && secret === secretPath()) {
        if (!path.isAbsolute(profile)) throw new Error('BOT_ENV_FILE phải là đường dẫn tuyệt đối của riêng shop.');
        if (!fs.existsSync(secret)) throw new Error('Không tìm thấy file BOT_ENV_FILE của shop. Kiểm tra đường dẫn cấu hình trước khi chạy.');
        process.env.BOT_ENV_FILE = profile;
    }
    for (const file of [secret, project]) {
        for (const [k, v] of Object.entries(readFile(file))) {
            if (process.env[k] === undefined) process.env[k] = v;
        }
    }
}

/** Khóa quyền file: chỉ người dùng hiện tại đọc/ghi. Không làm được thì bỏ qua (bot vẫn chạy). */
function lockPermissions(file) {
    try {
        if (process.platform === 'win32') {
            const user = process.env.USERNAME;
            if (!user) return false;
            require('child_process').execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { stdio: 'ignore' });
        } else {
            fs.chmodSync(file, 0o600);
        }
        return true;
    } catch (e) {
        return false;
    }
}

/**
 * Ghi các giá trị vào file cất (gộp với giá trị đang có; giá trị rỗng = giữ nguyên).
 * migrate=true: gộp luôn .env cũ trong thư mục bot rồi XÓA file đó (đã chuyển hết sang chỗ cất).
 */
function save(values, { secret = secretPath(), project = projectPath(), migrate = true } = {}) {
    const merged = { ...(migrate ? readFile(project) : {}), ...readFile(secret) };
    for (const [k, v] of Object.entries(values)) {
        if (v !== undefined && v !== null && String(v) !== '') merged[k] = String(v);
    }
    for (const [k, v] of Object.entries(merged)) {
        if (/[\r\n]/.test(v)) throw new Error(`Giá trị ${k} không được xuống dòng.`);
    }
    fs.mkdirSync(path.dirname(secret), { recursive: true });
    const body = '# Thông tin bí mật của Shop Bot — KHÔNG gửi file này cho ai.\n' +
        '# Sửa bằng nút "7. Cai dat ban dau" trong thư mục "Dieu khien bot".\n' +
        Object.entries(merged).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
    const tmp = secret + '.tmp';
    fs.writeFileSync(tmp, body, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, secret);
    const locked = lockPermissions(secret);
    let migrated = false;
    if (migrate && project && fs.existsSync(project)) {
        // Chỉ xóa .env cũ khi file cất đã có đủ mọi khóa của nó
        const check = readFile(secret);
        if (Object.keys(readFile(project)).every((k) => k in check)) {
            fs.unlinkSync(project);
            migrated = true;
        }
    }
    return { file: secret, locked, migrated, values: readFile(secret) };
}

/** Hiện bí mật dạng che: "••••AbCd". */
const mask = (v) => (v ? '••••' + String(v).slice(-4) : '');

module.exports = { secretPath, parse, readFile, load, save, lockPermissions, mask, projectPath, PROJECT_ENV };
