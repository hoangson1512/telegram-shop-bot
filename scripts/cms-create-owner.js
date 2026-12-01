#!/usr/bin/env node
/**
 * Tạo tài khoản CHỦ SHOP đầu tiên cho CMS (không có trang đăng ký công khai).
 *
 *   npm run cms:tao-chu-shop            hỏi tên đăng nhập và mật khẩu (mật khẩu được ẩn khi gõ)
 *   npm run cms:tao-chu-shop -- --them  thêm một chủ shop nữa khi đã có
 *
 * Dùng cho tự động hóa/test: đặt CMS_OWNER_USERNAME và CMS_OWNER_PASSWORD thì không hỏi.
 */
const readline = require('readline');
require('../src/config'); // nạp đúng cấu hình shop trước khi mở database
const staffService = require('../src/services/staffService');

function ask(question, hidden) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
        process.stdout.write(question);
        if (hidden && process.stdin.isTTY) {
            rl._writeToOutput = (s) => { if (s.includes('\n') || s.includes('\r')) process.stdout.write('\n'); else process.stdout.write('*'); };
        }
        rl.question('', (answer) => { rl.close(); resolve(answer); });
    });
}

async function main() {
    const allowMore = process.argv.includes('--them');
    if (staffService.ownerExists() && !allowMore) {
        console.error('CMS này đã có chủ shop. Muốn thêm chủ shop nữa, chạy: npm run cms:tao-chu-shop -- --them');
        process.exit(1);
    }

    const username = process.env.CMS_OWNER_USERNAME || (await ask('Tên đăng nhập chủ shop: ', false));
    const password = process.env.CMS_OWNER_PASSWORD || (await ask('Mật khẩu (tối thiểu 10 ký tự): ', true));

    const owner = staffService.create({ username, password, role: 'owner', name: 'Chủ shop' });
    console.log(`Đã tạo chủ shop "${owner.username}". Mở trang quản lý và đăng nhập bằng tài khoản này.`);
    process.exit(0);
}

main().catch((err) => {
    console.error('Lỗi: ' + err.message);
    process.exit(1);
});
