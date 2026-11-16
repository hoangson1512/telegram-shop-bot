/**
 * Ngân hàng hỗ trợ VietQR (mã BIN theo NAPAS) — danh sách thường dùng.
 * Ngân hàng không có trong danh sách: chọn "Khác" và nhập mã BIN (tra tại vietqr.io/danh-sach-ngan-hang).
 * Sau khi đổi, luôn quét "QR thử" bằng app ngân hàng để kiểm tra.
 */
const BANKS = [
    { bin: '970436', name: 'Vietcombank' },
    { bin: '970415', name: 'VietinBank' },
    { bin: '970418', name: 'BIDV' },
    { bin: '970405', name: 'Agribank' },
    { bin: '970422', name: 'MB' },
    { bin: '970407', name: 'Techcombank' },
    { bin: '970416', name: 'ACB' },
    { bin: '970432', name: 'VPBank' },
    { bin: '970423', name: 'TPBank' },
    { bin: '970403', name: 'Sacombank' },
    { bin: '970437', name: 'HDBank' },
    { bin: '970441', name: 'VIB' },
    { bin: '970443', name: 'SHB' },
    { bin: '970431', name: 'Eximbank' },
    { bin: '970426', name: 'MSB' },
    { bin: '970448', name: 'OCB' },
    { bin: '970440', name: 'SeABank' },
    { bin: '970449', name: 'LPBank' },
    { bin: '970454', name: 'BVBank' },
    { bin: '963388', name: 'Timo' },
    { bin: '546034', name: 'CAKE by VPBank' },
    { bin: '546035', name: 'Ubank by VPBank' },
    { bin: '970428', name: 'Nam A Bank' },
    { bin: '970425', name: 'ABBANK' },
    { bin: '970409', name: 'Bac A Bank' },
    { bin: '970452', name: 'KienlongBank' },
    { bin: '970412', name: 'PVcomBank' },
    { bin: '970433', name: 'VietBank' },
    { bin: '970419', name: 'NCB' },
];

const nameOf = (bin) => (BANKS.find((b) => b.bin === String(bin)) || {}).name || null;

module.exports = { BANKS, nameOf };
