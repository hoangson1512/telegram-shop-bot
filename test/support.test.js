const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-')), 's.db');
process.env.BOT_TOKEN = 'x';
process.env.SUPPORT_CONTACT = '@shop_support';
process.env.ZALO_URL = 'https://zalo.me/0912345678';

const config = require('../src/config');
const messages = require('../src/utils/messages');
const setup = require('../src/commands/support');

function runSupport() {
  let handler; const out = [];
  setup({ command: (n, fn) => { handler = fn; } });
  handler({ replyWithHTML: async (t, extra) => out.push({ t, extra }) });
  return out[0];
}

test('/support chỉ có nút bấm: KHÔNG in số điện thoại hay link ra chữ', () => {
  const r = runSupport();
  assert.ok(!r.t.includes('zalo.me'), 'không được in link Zalo');
  assert.ok(!r.t.includes('0912345678'), 'không được in số điện thoại');
  assert.ok(!r.t.includes('@shop_support'));
  const btns = r.extra.reply_markup.inline_keyboard[0];
  assert.deepStrictEqual(btns.map((b) => b.text), ['💬 Telegram', '💬 Zalo']);
  assert.deepStrictEqual(btns.map((b) => b.url), ['https://t.me/shop_support', 'https://zalo.me/0912345678']);
});

test('không đặt ZALO_URL -> chỉ còn Telegram', () => {
  config.ZALO_URL = '';
  const r = runSupport();
  assert.ok(!r.t.includes('Zalo'));
  assert.deepStrictEqual(r.extra.reply_markup.inline_keyboard[0].map((b) => b.text), ['💬 Telegram']);
  assert.strictEqual(r.extra.reply_markup.inline_keyboard[0].length, 1);
});

test('link Zalo sai định dạng -> không tạo nút lỗi', () => {
  config.ZALO_URL = 'zalo 0912345678';
  const r = runSupport();
  assert.strictEqual(r.extra.reply_markup.inline_keyboard[0].length, 1);
});

test('đổi SUPPORT_CONTACT lúc chạy (như /setshop) thì tin nhắn cập nhật theo', () => {
  config.SUPPORT_CONTACT = '@nguoi_moi';
  assert.strictEqual(messages.supportLinks().telegram, 'https://t.me/nguoi_moi');
});

test('không có nút hợp lệ nào -> mới in liên hệ ra chữ để khách vẫn liên hệ được', () => {
  config.SUPPORT_CONTACT = 'abc';
  config.ZALO_URL = '';
  assert.ok(messages.supportInfo.includes('abc'));
});
