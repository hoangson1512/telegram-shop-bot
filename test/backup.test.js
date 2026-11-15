const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-bak-'));
const PASS = 'mat-khau-test-rat-dai-va-kho-doan-123';
process.env.DB_PATH = path.join(tmp, 'live.db');
process.env.BACKUP_DIR = path.join(tmp, 'backups');
process.env.BACKUP_PASSPHRASE = PASS;
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const Database = require('better-sqlite3');
const config = require('../src/config');
const db = require('../src/database');
const crypto = require('../src/utils/backupCrypto');
const svc = require('../src/services/backupService');

const SECRET = 'khach-hang-secret@mail.com|MatKhauCucKyBiMat';
db.prepare('INSERT INTO stock (product_id, data) VALUES (1, ?)').run(SECRET);

// bot giả
const sentDocs = []; const sentMsgs = []; let failDoc = null;
const telegram = {
  sendDocument: async (chatId, file, opts) => {
    if (failDoc) throw failDoc;
    sentDocs.push({ chatId, file, opts });
  },
  sendMessage: async (chatId, text) => { sentMsgs.push({ chatId, text }); },
};
const bot = { telegram };

test('mã hoá/giải mã đúng; mỗi lần mã hoá ra kết quả khác nhau (salt/iv ngẫu nhiên)', () => {
  const plain = Buffer.from('du lieu bi mat 123');
  const a = crypto.encrypt(plain, PASS), b = crypto.encrypt(plain, PASS);
  assert.ok(!a.equals(b));
  assert.deepStrictEqual(crypto.decrypt(a, PASS), plain);
  assert.ok(!a.includes(Buffer.from('bi mat')), 'bản mã không được chứa chữ rõ');
});

test('sai mật khẩu, file bị sửa, hoặc không phải file sao lưu -> báo lỗi', () => {
  const enc = crypto.encrypt(Buffer.from('abc'), PASS);
  assert.throws(() => crypto.decrypt(enc, 'sai-mat-khau'), /Sai mật khẩu/);
  const tampered = Buffer.from(enc); tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => crypto.decrypt(tampered, PASS), /Sai mật khẩu|hỏng/);
  assert.throws(() => crypto.decrypt(Buffer.from('xin chao the gioi, day khong phai file sao luu dau'), PASS), /không phải file sao lưu/i);
  assert.throws(() => crypto.decrypt(Buffer.alloc(10), PASS), /không phải file sao lưu/i);
});

test('createBackup: file mã hoá, không lộ dữ liệu, giải mã ra database dùng được', async () => {
  const r = await svc.createBackup(new Date(2026, 10, 15, 3, 0, 0));
  assert.strictEqual(r.name, 'shop-20261115-030000.db.gz.enc');
  assert.ok(svc.FILE_RE.test(r.name));
  const raw = fs.readFileSync(r.file);
  assert.ok(!raw.includes(Buffer.from(SECRET)), 'file sao lưu không được chứa tài khoản dạng chữ rõ');
  assert.ok(!raw.includes(Buffer.from('SQLite format')), 'không được chứa header SQLite rõ');

  const plainDb = zlib.gunzipSync(crypto.decrypt(raw, PASS));
  const out = path.join(tmp, 'restored.db');
  fs.writeFileSync(out, plainDb);
  const restored = new Database(out, { readonly: true });
  assert.strictEqual(restored.prepare('SELECT data FROM stock WHERE data = ?').get(SECRET).data, SECRET);
  assert.ok(restored.prepare('SELECT COUNT(*) c FROM products').get().c > 0);
  restored.close();
  // không để lại file tạm
  assert.ok(!fs.readdirSync(config.BACKUP.DIR).some((f) => f.startsWith('.tmp-')));
});

test('createBackup không có BACKUP_PASSPHRASE -> từ chối (không bao giờ sao lưu không mã hoá)', async () => {
  const old = config.BACKUP.PASSPHRASE; config.BACKUP.PASSPHRASE = '';
  try { await assert.rejects(() => svc.createBackup(), /BACKUP_PASSPHRASE/); }
  finally { config.BACKUP.PASSPHRASE = old; }
});

test('pruneOld chỉ xoá bản sao lưu quá hạn, không đụng file khác', () => {
  const dir = config.BACKUP.DIR;
  const oldBak = path.join(dir, 'shop-20260101-030000.db.gz.enc');
  const keepOther = path.join(dir, 'ghi-chu-cua-toi.txt');
  fs.writeFileSync(oldBak, 'x'); fs.writeFileSync(keepOther, 'x');
  const past = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  fs.utimesSync(oldBak, past, past); fs.utimesSync(keepOther, past, past);
  const removed = svc.pruneOld(14);
  assert.strictEqual(removed, 1);
  assert.ok(!fs.existsSync(oldBak));
  assert.ok(fs.existsSync(keepOther), 'file không phải bản sao lưu phải được giữ nguyên');
  assert.ok(fs.existsSync(path.join(dir, 'shop-20261115-030000.db.gz.enc')), 'bản mới còn nguyên');
});

test('lịch: đến giờ và hôm nay chưa sao lưu mới chạy; bot tắt lúc đó thì bù khi bật lại', () => {
  const day = (h) => new Date(2026, 10, 15, h, 0, 0);
  assert.strictEqual(svc.isBackupDue(day(2), null, 3), false, 'chưa tới giờ');
  assert.strictEqual(svc.isBackupDue(day(3), null, 3), true);
  assert.strictEqual(svc.isBackupDue(day(14), '20261114', 3), true, 'bù bản bị lỡ');
  assert.strictEqual(svc.isBackupDue(day(14), '20261115', 3), false, 'hôm nay xong rồi');
  assert.strictEqual(svc.lastBackupDay(), '20261115');
});

test('runBackup gửi file mã hoá vào chat sao lưu, caption không chứa mật khẩu', async () => {
  sentDocs.length = 0; sentMsgs.length = 0;
  const r = await svc.runBackup(bot, 'thử nghiệm');
  assert.strictEqual(r.ok, true); assert.strictEqual(r.sent, true);
  assert.strictEqual(sentDocs.length, 1);
  assert.strictEqual(sentDocs[0].chatId, 111, 'mặc định gửi vào chat riêng của admin');
  assert.ok(sentDocs[0].file.filename.endsWith('.db.gz.enc'));
  assert.ok(!JSON.stringify(sentDocs[0].opts).includes(PASS));
  assert.ok(fs.existsSync(sentDocs[0].file.source));
});

test('BACKUP_CHAT_ID tuỳ chỉnh (nhóm/kênh riêng tư số âm) được dùng làm nơi nhận', async () => {
  const old = config.BACKUP.CHAT_ID; config.BACKUP.CHAT_ID = -1001234567890;
  sentDocs.length = 0;
  try { await svc.runBackup(bot, 'thử nhóm'); assert.strictEqual(sentDocs[0].chatId, -1001234567890); }
  finally { config.BACKUP.CHAT_ID = old; }
});

test('gửi Telegram thất bại: vẫn giữ bản trên máy và báo admin', async () => {
  failDoc = { description: 'Forbidden: bot is not a member of the channel chat' };
  sentMsgs.length = 0;
  try {
    const r = await svc.runBackup(bot, 'thử lỗi');
    assert.strictEqual(r.ok, true); assert.strictEqual(r.sent, false);
    assert.ok(sentMsgs.some((m) => m.chatId === 111 && m.text.includes('KHÔNG gửi được ra ngoài')));
  } finally { failDoc = null; }
});

test('sao lưu thất bại (thiếu mật khẩu) -> báo admin, không ném lỗi làm sập bot', async () => {
  const old = config.BACKUP.PASSPHRASE; config.BACKUP.PASSPHRASE = '';
  sentMsgs.length = 0;
  try {
    const r = await svc.runBackup(bot, 'thử');
    assert.strictEqual(r.ok, false);
    assert.ok(sentMsgs.some((m) => m.text.includes('THẤT BẠI')));
  } finally { config.BACKUP.PASSPHRASE = old; }
});

test('lệnh /backup: chỉ admin, và chạy được', async () => {
  const commands = {};
  const fakeBot = new Proxy({ telegram }, {
    get: (t, p) => (p in t ? t[p] : p === 'command' ? (n, ...f) => { commands[n] = f; } : () => {}),
  });
  require('../src/handlers/adminActions')(fakeBot);
  const run = async (uid) => {
    const replies = []; sentDocs.length = 0;
    const ctx = { from: { id: uid }, message: { text: '/backup' }, reply: async (t) => replies.push(t), replyWithHTML: async (t) => replies.push(t) };
    const [guard, handler] = commands.backup;
    await guard(ctx, () => handler(ctx));
    return replies;
  };
  assert.ok((await run(333))[0].includes('⛔'));
  assert.strictEqual(sentDocs.length, 0, 'người ngoài không kích hoạt được sao lưu');
  const ok = await run(111);
  assert.ok(ok.some((t) => t.includes('Đã sao lưu')));
  assert.strictEqual(sentDocs.length, 1);
});

test('script khôi phục: giải mã đúng, sai mật khẩu thì lỗi và không tạo file, không ghi đè file có sẵn', async () => {
  const bak = (await svc.createBackup(new Date(2026, 10, 16, 3, 0, 0))).file;
  const script = path.resolve(__dirname, '../scripts/restore-backup.js');
  const run = (out, pass) => spawnSync(process.execPath, [script, bak, out],
    { env: { ...process.env, BACKUP_PASSPHRASE: pass }, encoding: 'utf8' });

  const good = path.join(tmp, 'script-out.db');
  let r = run(good, PASS);
  assert.strictEqual(r.status, 0, r.stderr);
  const restored = new Database(good, { readonly: true });
  assert.strictEqual(restored.prepare('SELECT data FROM stock WHERE data = ?').get(SECRET).data, SECRET);
  restored.close();

  const bad = path.join(tmp, 'script-bad.db');
  r = run(bad, 'sai-mat-khau');
  assert.notStrictEqual(r.status, 0);
  assert.ok(r.stderr.includes('Sai mật khẩu'));
  assert.ok(!fs.existsSync(bad));

  r = run(good, PASS); // file đích đã tồn tại
  assert.notStrictEqual(r.status, 0);
  assert.ok(r.stderr.includes('đã tồn tại'));
});
