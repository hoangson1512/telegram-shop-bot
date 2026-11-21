const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopbot-')), 'p.db');
process.env.BANK_BIN = '963388';
process.env.BANK_ACCOUNT = '0123456789';
process.env.BANK_ACCOUNT_NAME = 'NGUYEN VAN A';
process.env.BANK_NAME = 'TIMO';

const ps = require('../src/services/paymentService');

// Đọc chuỗi TLV thành object {tag: value}
const parseTLV = (s) => {
  const out = {};
  for (let i = 0; i < s.length; ) {
    const tag = s.slice(i, i + 2), len = parseInt(s.slice(i + 2, i + 4), 10);
    out[tag] = s.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
};

test('CRC16-CCITT đúng vector chuẩn', () => {
  assert.strictEqual(ps.crc16('123456789'), '29B1');
});

test('chuỗi VietQR đúng cấu trúc và CRC', () => {
  const p = ps.buildVietQRPayload({ bin: '963388', account: '0123456789', amount: 8000, content: 'PAYABC123' });
  assert.strictEqual(ps.crc16(p.slice(0, -4)), p.slice(-4));
  const top = parseTLV(p);
  assert.strictEqual(top['00'], '01');
  assert.strictEqual(top['01'], '12');
  assert.strictEqual(top['53'], '704');
  assert.strictEqual(top['54'], '8000');
  assert.strictEqual(top['58'], 'VN');
  const merchant = parseTLV(top['38']);
  assert.strictEqual(merchant['00'], 'A000000727');
  assert.strictEqual(merchant['02'], 'QRIBFTTA');
  const bene = parseTLV(merchant['01']);
  assert.strictEqual(bene['00'], '963388');
  assert.strictEqual(bene['01'], '0123456789');
  assert.strictEqual(parseTLV(top['62'])['08'], 'PAYABC123');
});

test('ảnh QR là PNG và quét ngược ra đúng chuỗi', async () => {
  const { PNG } = require('pngjs');
  const jsQR = require('jsqr');
  const buf = await ps.generateQRImage(8000, 'PAYABC123');
  assert.strictEqual(buf[0], 0x89); assert.strictEqual(buf[1], 0x50); // chữ ký PNG
  const img = PNG.sync.read(buf);
  const res = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
  assert.ok(res, 'không quét được QR');
  assert.strictEqual(res.data, ps.buildVietQRPayload({ bin: '963388', account: '0123456789', amount: 8000, content: 'PAYABC123' }));
});

test('generatePayment trả về bank và mã TRANO', () => {
  const p = ps.generatePayment(8000, 0);
  assert.match(p.paymentCode, /^TRANO[A-Z0-9]{6}$/);
  assert.strictEqual(p.bank.BIN, '963388');
});
