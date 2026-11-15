const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-')), 'g.db');
process.env.ADMIN_ID = '111';
process.env.BOT_TOKEN = 'x';

const db = require('../src/database');
const messages = require('../src/utils/messages');
const productService = require('../src/services/productService');

// bot giả: ghi lại các handler /command
const handlers = {};
const fakeBot = new Proxy({}, {
  get: (_, prop) => prop === 'command'
    ? (name, ...fns) => { handlers[name] = fns; }
    : () => {},
});
require('../src/handlers/adminActions')(fakeBot);

async function runAdmin(text, fromId = 111) {
  const replies = [];
  const ctx = {
    from: { id: fromId },
    message: { text },
    reply: async (t) => replies.push(t),
    replyWithHTML: async (t) => replies.push(t),
  };
  const [guard, handler] = handlers.setguide;
  await guard(ctx, () => handler(ctx));
  return replies;
}

test('chưa có hướng dẫn -> tin giao hàng không có mục hướng dẫn', () => {
  const p = productService.getById(1);
  const msg = messages.orderSuccess(p, 1, ['a@b.com|pw']);
  assert.ok(!msg.includes('Hướng dẫn'));
  assert.ok(!msg.includes('outlook.com'), 'không còn đoạn hướng dẫn ChatGPT ghi cứng');
});

test('/setguide lưu hướng dẫn nhiều dòng, hiện trong tin giao hàng, có escape', async () => {
  const r = await runAdmin('/setguide 1 Dòng 1: mở link\nDòng 2: dùng <mail> & đăng nhập');
  assert.ok(r[0].includes('Đã lưu'));
  const p = productService.getById(1);
  assert.strictEqual(p.guide, 'Dòng 1: mở link\nDòng 2: dùng <mail> & đăng nhập');
  const msg = messages.orderSuccess(p, 1, ['user@x.com|pa<ss>&word']);
  assert.ok(msg.includes('Hướng dẫn sử dụng'));
  assert.ok(msg.includes('Dòng 2: dùng &lt;mail&gt; &amp; đăng nhập'));
  assert.ok(msg.includes('pa&lt;ss&gt;&amp;word'), 'mật khẩu có ký tự đặc biệt phải được escape');
  assert.ok(!/<mail>/.test(msg));
});

test('/setguide xem, xóa, và sai ID', async () => {
  assert.ok((await runAdmin('/setguide 1'))[0].includes('Dòng 1'));
  assert.ok((await runAdmin('/setguide 1 xoa'))[0].includes('Đã xóa'));
  assert.strictEqual(productService.getById(1).guide, null);
  assert.ok((await runAdmin('/setguide 9999 abc'))[0].includes('không tồn tại'));
  assert.ok((await runAdmin('/setguide'))[0].includes('Cách') || (await runAdmin('/setguide'))[0].includes('Hướng dẫn sau khi mua'));
});

test('người không phải admin không dùng được /setguide', async () => {
  const r = await runAdmin('/setguide 1 hack', 999);
  assert.strictEqual(productService.getById(1).guide, null);
  assert.ok(!r.some((t) => String(t).includes('Đã lưu')));
});
