const config = require('../config');
const { customAlphabet } = require('nanoid');

const generateId = customAlphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 6);

/** CRC16-CCITT (poly 0x1021, init 0xFFFF) theo chuẩn EMVCo. */
function crc16(str) {
    let crc = 0xffff;
    for (let i = 0; i < str.length; i++) {
        crc ^= str.charCodeAt(i) << 8;
        for (let j = 0; j < 8; j++) {
            crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
        }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
}

const tlv = (tag, value) => `${tag}${String(value.length).padStart(2, '0')}${value}`;

/**
 * Tạo chuỗi VietQR (NAPAS 247, chuyển nhanh tới số tài khoản) có sẵn số tiền + nội dung.
 * Tự tạo cục bộ để không phụ thuộc dịch vụ ảnh bên ngoài (img.vietqr.io hiện trả SVG, Telegram không nhận).
 */
function buildVietQRPayload({ bin, account, amount, content }) {
    const beneficiary = tlv('00', String(bin)) + tlv('01', String(account));
    const merchantInfo =
        tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
    // Nội dung chỉ giữ chữ/số/dấu cơ bản, tối đa 25 ký tự theo chuẩn
    const info = String(content).replace(/[^A-Za-z0-9 \-._]/g, '').slice(0, 25);

    let payload =
        tlv('00', '01') +
        tlv('01', amount ? '12' : '11') + // 12 = mã động (có số tiền)
        tlv('38', merchantInfo) +
        tlv('53', '704') +
        (amount ? tlv('54', String(Math.round(amount))) : '') +
        tlv('58', 'VN') +
        tlv('62', tlv('08', info));
    payload += '6304';
    return payload + crc16(payload);
}

const paymentService = {
    crc16,
    buildVietQRPayload,

    /** Hướng dẫn bổ sung là chữ thường; chỉ thay biến của đúng lệnh đang hiển thị. */
    instructions(kind, { amount, code, minutes }, lang = 'vi') {
        if (!['order', 'topup'].includes(kind)) throw new Error('Loại hướng dẫn VietQR không hợp lệ.');
        const template = require('./settingsService').get(`vietqr_${kind}_note${lang === 'zh' ? '_zh' : ''}`, '');
        const values = { amount, code, minutes: kind === 'topup' ? (lang === 'zh' ? '不限' : 'Không giới hạn') : minutes };
        const plain = template.replace(/\{(amount|code|minutes)\}/g, (_, key) => String(values[key]));
        return require('../utils/messages').esc(plain);
    },

    async sendQRWithInstructions(ctx, photo, options, kind, values, lang) {
        const note = this.instructions(kind, values, lang);
        const combined = options.caption + (note ? '\n\n' + note : '');
        if (!note || combined.length <= 1024) return ctx.replyWithPhoto(photo, { ...options, caption: combined });
        const sent = await ctx.replyWithPhoto(photo, options);
        await ctx.replyWithHTML(note);
        return sent;
    },

    /**
     * Tạo ảnh QR (PNG Buffer) để gửi lên Telegram.
     */
    async generateQRImage(amount, content, bank = null) {
        const QRCode = require('qrcode');
        const b = bank || config.BANK;
        const payload = buildVietQRPayload({
            bin: b.BIN,
            account: b.ACCOUNT,
            amount,
            content,
        });
        return QRCode.toBuffer(payload, { errorCorrectionLevel: 'M', margin: 2, width: 600 });
    },

    /**
     * Get available banks
     */
    getBanks() {
        const banks = [config.BANK];
        if (config.BANK2) banks.push(config.BANK2);
        return banks;
    },

    /**
     * Get bank by index (0 = BANK, 1 = BANK2)
     */
    getBank(index) {
        if (index === 1 && config.BANK2) return config.BANK2;
        return config.BANK;
    },

    /**
     * Generate unique payment code
     */
    generatePaymentCode() {
        return require('../utils/transferCode').newCode(); // TRANOxxxxxx
    },

    /**
     * Generate VietQR image URL
     */
    generateQRUrl(amount, content, bank = null) {
        const b = bank || config.BANK;
        const encodedContent = encodeURIComponent(content);
        const encodedName = encodeURIComponent(b.ACCOUNT_NAME);

        return (
            `https://img.vietqr.io/image/${b.BIN}-${b.ACCOUNT}-compact2.png` +
            `?amount=${amount}` +
            `&addInfo=${encodedContent}` +
            `&accountName=${encodedName}`
        );
    },

    /**
     * Generate full QR payment info
     */
    generatePayment(amount, bankIndex = 0, existingCode = null) {
        const bank = this.getBank(bankIndex);
        // existingCode: gửi lại QR cho đơn đã có (khách bấm lại) thay vì tạo mã mới
        const paymentCode = existingCode || this.generatePaymentCode();
        const qrUrl = this.generateQRUrl(amount, paymentCode, bank);

        return {
            paymentCode,
            qrUrl,
            bank,
            bankName: bank.NAME,
            accountNumber: bank.ACCOUNT,
            accountName: bank.ACCOUNT_NAME,
            amount,
        };
    },
};

module.exports = paymentService;
