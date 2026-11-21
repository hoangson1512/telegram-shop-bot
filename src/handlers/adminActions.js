const config = require('../config');
const orderService = require('../services/orderService');
const productService = require('../services/productService');
const userService = require('../services/userService');
const { deliverOrder } = require('./paymentConfirm');
const { formatPrice } = require('../utils/keyboard');
const messages = require('../utils/messages');
const { Markup } = require('telegraf');
const fs = require('fs');
const path = require('path');

// Admin state per user (for multi-step flows)
const adminState = {};

function isAdmin(ctx) {
    return ctx.from.id === config.ADMIN_ID;
}

function adminOnly(ctx, next) {
    if (!isAdmin(ctx)) {
        return ctx.replyWithHTML('⛔ Bạn không có quyền sử dụng lệnh này.');
    }
    return next();
}

module.exports = (bot) => {

    // ═══════════════════════════════════════
    // /admin - Admin Panel (Main Menu)
    // ═══════════════════════════════════════
    bot.command('admin', adminOnly, (ctx) => {
        const stats = orderService.getStats();
        ctx.replyWithHTML(
            `🔧 <b>ADMIN PANEL — ${messages.esc(config.SHOP_NAME)}</b>\n\n` +
            `📊 <b>Thống kê nhanh:</b>\n` +
            `├ 👥 Users: ${stats.totalUsers}\n` +
            `├ 📦 Đơn hoàn thành: ${stats.totalOrders}\n` +
            `├ 💰 Doanh thu: ${formatPrice(stats.totalRevenue)}\n` +
            `├ ⏳ Đơn chờ: ${stats.pendingOrders}\n` +
            `└ 🏪 Tồn kho: ${stats.totalStock}\n\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `📦 <b>QUẢN LÝ SẢN PHẨM:</b>\n` +
            `/listproduct — Xem tất cả sản phẩm\n` +
            `/addproduct — Thêm sản phẩm mới\n` +
            `/editprice [ID] [giá] — Sửa giá\n` +
            `/editname [ID] [tên] — Sửa tên\n` +
            `/setguide [ID] [nội dung] — Hướng dẫn gửi khách sau khi mua\n` +
            `/baocao — Báo cáo bán hàng hôm nay\n` +
            `/toggleproduct [ID] — Bật/tắt sản phẩm\n` +
            `/deleteproduct [ID] — Xóa sản phẩm\n\n` +
            `📋 <b>QUẢN LÝ KHO:</b>\n` +
            `/addstock [ID] — Thêm tài khoản vào kho\n` +
            `/viewstock [ID] — Xem kho sản phẩm\n` +
            `/clearstock [ID] — Xóa toàn bộ kho (chưa bán)\n\n` +
            `💰 <b>ĐƠN HÀNG & THANH TOÁN:</b>\n` +
            `/pending — Xem đơn chờ thanh toán\n` +
            `/confirm [orderID] — Xác nhận & giao hàng\n` +
            `/cancelorder [orderID] — Hủy đơn\n` +
            `/orders — Xem tất cả đơn hàng\n\n` +
            `🏦 <b>CÀI ĐẶT:</b>\n` +
            `/setbank — Xem thông tin ngân hàng\n` +
            `/setshop — Xem/sửa thông tin shop\n\n` +
            `📊 <b>GOOGLE SHEET & KHÁC:</b>\n` +
            `/sync — 🔄 Đồng bộ sản phẩm từ Google Sheet\n` +
            `/backup — 💾 Sao lưu database mã hoá ngay\n` +
            `/stats — Thống kê chi tiết\n` +
            `/users — Xem danh sách users\n` +
            `/broadcast — Gửi thông báo tới all users`,
            Markup.inlineKeyboard([
                [Markup.button.callback('📦 Sản phẩm', 'adm_products'), Markup.button.callback('⏳ Đơn chờ', 'adm_pending')],
                [Markup.button.callback('🔄 Sync Sheet', 'adm_sync'), Markup.button.callback('📊 Thống kê', 'adm_stats')],
            ])
        );
    });

    // Admin button callbacks
    bot.action('adm_products', (ctx) => { if (isAdmin(ctx)) { ctx.answerCbQuery(); showProductList(ctx); } });
    bot.action('adm_pending', (ctx) => { if (isAdmin(ctx)) { ctx.answerCbQuery(); showPending(ctx); } });
    bot.action('adm_stats', (ctx) => { if (isAdmin(ctx)) { ctx.answerCbQuery(); showStats(ctx); } });
    bot.action('adm_sync', async (ctx) => {
        if (!isAdmin(ctx)) return;
        ctx.answerCbQuery('🔄 Đang sync...');
        await runSync(ctx);
    });

    // /sync - Manual sync from Google Sheet
    bot.command('sync', adminOnly, async (ctx) => {
        await runSync(ctx);
    });

    async function runSync(ctx) {
        const { syncFromSheet, SYNC_INTERVAL } = require('../services/sheetSync');
        if (!process.env.GOOGLE_SHEET_ID) {
            return ctx.replyWithHTML(
                `❌ <b>Chưa cài đặt Google Sheet!</b>\n\n` +
                `Thêm <code>GOOGLE_SHEET_ID</code> vào file .env\n\n` +
                `📋 Hướng dẫn:\n` +
                `1. Mở Google Sheet\n` +
                `2. File → Chia sẻ → Xuất bản lên web → Xuất bản\n` +
                `3. Copy Sheet ID từ URL:\n` +
                `   <code>docs.google.com/spreadsheets/d/<b>[SHEET_ID]</b>/edit</code>\n` +
                `4. Thêm vào .env:\n` +
                `   <code>GOOGLE_SHEET_ID=your_sheet_id</code>\n` +
                `5. Restart bot`
            );
        }

        await ctx.replyWithHTML('🔄 Đang đồng bộ từ Google Sheet...');
        const result = await syncFromSheet();

        if (result && !result.error) {
            ctx.replyWithHTML(
                `✅ <b>Đồng bộ thành công!</b>\n\n` +
                `├ ✏️ Đã cập nhật: ${result.updated} sản phẩm\n` +
                `├ ➕ Đã thêm mới: ${result.added} sản phẩm\n` +
                `└ 📊 Tổng: ${result.total} sản phẩm\n\n` +
                `🔄 Tự động sync mỗi ${SYNC_INTERVAL} phút`
            );
        } else {
            ctx.replyWithHTML(`❌ Lỗi sync: ${result?.error || 'Unknown error'}\n\n💡 Kiểm tra Sheet đã "Xuất bản lên web" chưa.`);
        }
    }

    // ═══════════════════════════════════════
    // QUẢN LÝ SẢN PHẨM
    // ═══════════════════════════════════════

    // /listproduct - List all products with IDs
    bot.command('listproduct', adminOnly, (ctx) => {
        showProductList(ctx);
    });

    // /addproduct - Add new product (interactive)
    bot.command('addproduct', adminOnly, (ctx) => {
        const argsText = ctx.message.text.replace('/addproduct', '').trim();
        const parts = argsText.split('|').map((s) => s.trim());

        if (parts.length < 3 || !parts[0]) {
            const categories = productService.getCategories();
            let catList = categories.map((c) => `  ${c.id}. ${c.emoji} ${c.name}`).join('\n');
            return ctx.replyWithHTML(
                `➕ <b>THÊM SẢN PHẨM</b>\n\n` +
                `Cách dùng:\n` +
                `<code>/addproduct catID | tên | giá</code>\n\n` +
                `Ví dụ:\n` +
                `<code>/addproduct 1 | ChatGPT Plus 3 tháng | 20000</code>\n\n` +
                `📂 <b>Danh mục:</b>\n${catList}\n\n` +
                `💡 Thêm danh mục: <code>/addcategory tên | emoji</code>`
            );
        }

        const [catId, name, priceStr] = parts;
        const price = parseInt(priceStr);
        if (isNaN(price)) return ctx.reply('❌ Giá phải là số.');

        const id = productService.addProduct(parseInt(catId), name, price);
        ctx.replyWithHTML(
            `✅ Đã thêm sản phẩm:\n` +
            `├ ID: <b>#${id}</b>\n` +
            `├ Tên: ${name}\n` +
            `├ Giá: ${formatPrice(price)}\n` +
            `└ Danh mục: #${catId}\n\n` +
            `👉 Thêm kho: <code>/addstock ${id}</code>`
        );
    });

    // /addcategory - Add new category
    bot.command('addcategory', adminOnly, (ctx) => {
        const argsText = ctx.message.text.replace('/addcategory', '').trim();
        const parts = argsText.split('|').map((s) => s.trim());

        if (parts.length < 1 || !parts[0]) {
            return ctx.replyWithHTML('Cách dùng: <code>/addcategory tên | emoji</code>\nVí dụ: <code>/addcategory Netflix | 🎬</code>');
        }

        const name = parts[0];
        const emoji = parts[1] || '📦';
        const db = require('../database');
        const result = db.prepare('INSERT INTO categories (name, emoji, sort_order) VALUES (?, ?, ?)').run(name, emoji, 99);
        ctx.replyWithHTML(`✅ Đã thêm danh mục #${result.lastInsertRowid}: ${emoji} ${name}`);
    });

    // /editprice [ID] [price] - Edit product price
    bot.command('editprice', adminOnly, (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 3) {
            return ctx.replyWithHTML('Cách dùng: <code>/editprice [productID] [giá mới]</code>\nVí dụ: <code>/editprice 1 10000</code>');
        }

        const productId = parseInt(args[1]);
        const newPrice = parseInt(args[2]);
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        const db = require('../database');
        db.prepare('UPDATE products SET price = ? WHERE id = ?').run(newPrice, productId);
        ctx.replyWithHTML(
            `✅ Đã cập nhật giá:\n` +
            `├ Sản phẩm: ${product.name}\n` +
            `├ Giá cũ: ${formatPrice(product.price)}\n` +
            `└ Giá mới: <b>${formatPrice(newPrice)}</b>`
        );
    });

    // /editname [ID] [name] - Edit product name
    bot.command('editname', adminOnly, (ctx) => {
        const match = ctx.message.text.match(/^\/editname\s+(\d+)\s+(.+)$/);
        if (!match) {
            return ctx.replyWithHTML('Cách dùng: <code>/editname [productID] [tên mới]</code>\nVí dụ: <code>/editname 1 ChatGPT Plus 1 tháng mới</code>');
        }

        const productId = parseInt(match[1]);
        const newName = match[2].trim();
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        const db = require('../database');
        db.prepare('UPDATE products SET name = ? WHERE id = ?').run(newName, productId);
        ctx.replyWithHTML(
            `✅ Đã đổi tên:\n` +
            `├ Cũ: ${product.name}\n` +
            `└ Mới: <b>${newName}</b>`
        );
    });

    // /setguide [ID] [nội dung] - Hướng dẫn gửi cho khách sau khi mua (nhiều dòng được)
    bot.command('setguide', adminOnly, (ctx) => {
        const { esc } = require('../utils/messages');
        const match = ctx.message.text.match(/^\/setguide(?:@\w+)?\s+(\d+)(?:\s+([\s\S]+))?$/);
        if (!match) {
            return ctx.replyWithHTML(
                '📖 <b>Hướng dẫn sau khi mua (mỗi sản phẩm một bản)</b>\n\n' +
                '• Đặt: <code>/setguide [ID] [nội dung]</code> (viết nhiều dòng được)\n' +
                '• Xem: <code>/setguide [ID]</code>\n' +
                '• Xóa: <code>/setguide [ID] xoa</code>\n\n' +
                'Ví dụ:\n<code>/setguide 9 Mở link trong tin nhắn, đăng nhập Google rồi bấm Kích hoạt.\nLiên hệ hỗ trợ nếu lỗi.</code>\n\n' +
                '💡 Xem ID bằng /listproduct'
            );
        }

        const productId = parseInt(match[1]);
        const text = (match[2] || '').trim();
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        const db = require('../database');

        if (!text) {
            return ctx.replyWithHTML(
                `📖 <b>Hướng dẫn của "${esc(product.name)}":</b>\n\n` +
                (product.guide ? esc(product.guide) : '<i>(chưa có hướng dẫn)</i>')
            );
        }

        if (/^(xoa|xóa|clear)$/i.test(text)) {
            db.prepare('UPDATE products SET guide = NULL WHERE id = ?').run(productId);
            return ctx.replyWithHTML(`✅ Đã xóa hướng dẫn của <b>${esc(product.name)}</b>.`);
        }

        db.prepare('UPDATE products SET guide = ? WHERE id = ?').run(text, productId);
        ctx.replyWithHTML(
            `✅ Đã lưu hướng dẫn cho <b>${esc(product.name)}</b>. Khách sẽ thấy:\n\n` +
            `📖 <b>Hướng dẫn sử dụng:</b>\n${esc(text)}`
        );
    });

    // /toggleproduct [ID] - Toggle product active/inactive
    bot.command('toggleproduct', adminOnly, (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 2) return ctx.replyWithHTML('Cách dùng: <code>/toggleproduct [productID]</code>');

        const productId = parseInt(args[1]);
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        const newState = product.is_active ? 0 : 1;
        const db = require('../database');
        db.prepare('UPDATE products SET is_active = ? WHERE id = ?').run(newState, productId);
        ctx.replyWithHTML(
            `✅ Sản phẩm <b>${product.name}</b>: ${newState ? '🟢 Đã BẬT' : '🔴 Đã TẮT'}`
        );
    });

    // /deleteproduct [ID] - Delete product
    bot.command('deleteproduct', adminOnly, (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 2) return ctx.replyWithHTML('Cách dùng: <code>/deleteproduct [productID]</code>');

        const productId = parseInt(args[1]);
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        const db = require('../database');
        db.prepare('DELETE FROM stock WHERE product_id = ? AND is_sold = 0').run(productId);
        db.prepare('DELETE FROM products WHERE id = ?').run(productId);
        ctx.replyWithHTML(`🗑️ Đã xóa sản phẩm: <b>${product.name}</b>`);
    });

    // ═══════════════════════════════════════
    // QUẢN LÝ KHO
    // ═══════════════════════════════════════

    // /addstock [ID] - Add stock items
    bot.command('addstock', adminOnly, (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 2) {
            // List products so admin can see IDs
            const products = productService.getAll();
            let list = products.map((p) => `  #${p.id} ${p.name} (kho: ${p.stock_count})`).join('\n');
            return ctx.replyWithHTML(
                `📦 <b>THÊM TÀI KHOẢN VÀO KHO</b>\n\n` +
                `Cách dùng: <code>/addstock [productID]</code>\n\n` +
                `Sau đó gửi danh sách tài khoản (mỗi dòng 1 cái).\n\n` +
                `📋 <b>Sản phẩm:</b>\n${list}`
            );
        }

        const productId = parseInt(args[1]);
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        // Set admin waiting state
        adminState[ctx.from.id] = { action: 'addstock', productId };
        ctx.replyWithHTML(
            `📦 Thêm tài khoản cho: <b>${product.name}</b>\n` +
            `📊 Kho hiện tại: ${product.stock_count}\n\n` +
            `👇 Gửi danh sách tài khoản ngay bây giờ (mỗi dòng 1 cái):\n\n` +
            `<i>Ví dụ:</i>\n` +
            `<code>email1@outlook.com|pass1|chatgpt_pass1\nemail2@outlook.com|pass2|chatgpt_pass2</code>\n\n` +
            `Gõ /cancel để hủy.`
        );
    });

    // /viewstock [ID] - View stock details
    bot.command('viewstock', adminOnly, (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 2) {
            const products = productService.getAll();
            let list = products.map((p) => `  #${p.id} ${p.name} — 📦 ${p.stock_count} sản phẩm`).join('\n');
            return ctx.replyWithHTML(`🏪 <b>TỒN KHO</b>\n\n${list}\n\n💡 Xem chi tiết: <code>/viewstock [ID]</code>`);
        }

        const productId = parseInt(args[1]);
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        const db = require('../database');
        const items = db.prepare('SELECT * FROM stock WHERE product_id = ? AND is_sold = 0 LIMIT 20').all(productId);

        if (items.length === 0) {
            return ctx.replyWithHTML(`📦 <b>${product.name}</b>\n\n❌ Kho trống!`);
        }

        let text = `📦 <b>${product.name}</b> — ${product.stock_count} sản phẩm\n\n`;
        items.forEach((item, i) => {
            text += `${i + 1}. <code>${item.data}</code>\n`;
        });
        if (product.stock_count > 20) {
            text += `\n... và ${product.stock_count - 20} sản phẩm khác`;
        }

        ctx.replyWithHTML(text);
    });

    // /clearstock [ID] - Clear unsold stock
    bot.command('clearstock', adminOnly, (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 2) return ctx.replyWithHTML('Cách dùng: <code>/clearstock [productID]</code>');

        const productId = parseInt(args[1]);
        const product = productService.getById(productId);
        if (!product) return ctx.reply('❌ Sản phẩm không tồn tại');

        const db = require('../database');
        const result = db.prepare('DELETE FROM stock WHERE product_id = ? AND is_sold = 0').run(productId);
        ctx.replyWithHTML(`🗑️ Đã xóa <b>${result.changes}</b> tài khoản chưa bán khỏi <b>${product.name}</b>`);
    });

    // ═══════════════════════════════════════
    // ĐƠN HÀNG
    // ═══════════════════════════════════════

    // /confirm {orderID}
    bot.command('confirm', adminOnly, async (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 2) return ctx.reply('Cách dùng: /confirm [orderID]');

        const orderId = parseInt(args[1]);
        const result = await deliverOrder(bot, orderId, { manual: true });

        if (result.success && result.sent === false) {
            ctx.replyWithHTML(`⚠️ Đơn <b>#${orderId}</b> đã trừ kho nhưng <b>chưa gửi được</b> cho khách. Gõ <code>/resend ${orderId}</code> để gửi lại.`);
        } else if (result.success) {
            ctx.replyWithHTML(`✅ Đơn <b>#${orderId}</b> đã xác nhận & giao hàng thành công!`);
        } else {
            ctx.replyWithHTML(`❌ Lỗi: ${result.error}`);
        }
    });

    // /backup - Sao lưu database mã hoá ngay và gửi ra ngoài máy
    bot.command('backup', adminOnly, async (ctx) => {
        if (!config.BACKUP.PASSPHRASE) {
            return ctx.replyWithHTML('❌ Chưa đặt <code>BACKUP_PASSPHRASE</code> trong .env nên chưa sao lưu được (cần mật khẩu để mã hoá).');
        }
        await ctx.reply('⏳ Đang sao lưu...');
        const { runBackup } = require('../services/backupService');
        const r = await runBackup(bot, 'admin yêu cầu');
        if (!r.ok) return; // lỗi đã được báo riêng
        ctx.replyWithHTML(
            r.sent
                ? `✅ Đã sao lưu và gửi file mã hoá (${Math.max(1, Math.round(r.size / 1024))} KB) vào chat sao lưu.`
                : `⚠️ Đã sao lưu trên máy nhưng chưa gửi ra ngoài được: ${messages.esc(r.error || '')}`
        );
    });

    // /resend [orderID] - Gửi lại hàng đã giao cho khách (khi khách làm mất tin nhắn hoặc lần gửi trước thất bại)
    bot.command('resend', adminOnly, async (ctx) => {
        const m = ctx.message.text.match(/^\/resend(?:@\w+)?\s+(\d+)/);
        if (!m) return ctx.replyWithHTML('Cách dùng: <code>/resend [orderID]</code>');

        const orderId = parseInt(m[1]);
        const order = orderService.getById(orderId);
        if (!order) return ctx.reply('❌ Đơn hàng không tồn tại');
        if (order.status !== 'delivered') {
            return ctx.reply(`❌ Đơn #${orderId} chưa được giao (trạng thái: ${order.status}). Dùng /confirm để giao.`);
        }

        const accounts = productService.getOrderAccounts(orderId);
        if (accounts.length === 0) {
            return ctx.replyWithHTML(
                `❌ Không tìm thấy tài khoản gắn với đơn #${orderId} (đơn cũ trước khi có tính năng này).
` +
                `Hãy xem /viewstock ${order.product_id} hoặc gửi tay cho khách.`
            );
        }

        const { sendDelivery } = require('./paymentConfirm');
        const sent = await sendDelivery(bot, order, accounts);
        orderService.markDeliverySent(orderId, sent.ok);
        if (sent.ok) {
            ctx.replyWithHTML(`✅ Đã gửi lại ${accounts.length} tài khoản của đơn <b>#${orderId}</b> cho khách <code>${order.user_id}</code>.`);
        } else {
            ctx.replyWithHTML(`❌ Vẫn không gửi được: ${messages.esc(sent.error)}
Khách có thể đã chặn bot, hãy liên hệ khách (Zalo/Telegram).`);
        }
    });

    // /pending - View pending orders
    bot.command('pending', adminOnly, (ctx) => {
        showPending(ctx);
    });

    // /cancelorder [ID]
    bot.command('cancelorder', adminOnly, (ctx) => {
        const args = ctx.message.text.split(' ');
        if (args.length < 2) return ctx.replyWithHTML('Cách dùng: <code>/cancelorder [orderID]</code>');

        const orderId = parseInt(args[1]);
        orderService.cancel(orderId);
        ctx.replyWithHTML(`❌ Đã hủy đơn hàng <b>#${orderId}</b>`);
    });

    // /orders - View all orders
    bot.command('orders', adminOnly, (ctx) => {
        const db = require('../database');
        const orders = db.prepare(`
      SELECT o.*, p.name as product_name, u.full_name as user_name
      FROM orders o
      JOIN products p ON o.product_id = p.id
      JOIN users u ON o.user_id = u.telegram_id
      ORDER BY o.created_at DESC
      LIMIT 20
    `).all();

        if (orders.length === 0) return ctx.reply('📋 Chưa có đơn hàng nào.');

        let text = `📋 <b>ĐƠN HÀNG GẦN ĐÂY (${orders.length})</b>\n\n`;
        const statusEmoji = { pending: '⏳', expired: '⌛', paid: '💵', delivered: '✅', cancelled: '❌' };
        orders.forEach((o) => {
            text += `${statusEmoji[o.status] || '❓'} <b>#${o.id}</b> | ${o.user_name}\n`;
            text += `  ${o.product_name} × ${o.quantity} = ${formatPrice(o.total_price)}\n`;
            text += `  📅 ${o.created_at}\n\n`;
        });

        ctx.replyWithHTML(text);
    });

    // ═══════════════════════════════════════
    // CÀI ĐẶT THANH TOÁN / SHOP
    // ═══════════════════════════════════════

    // /setbank - Xem ngân hàng đang dùng (sửa trên trang quản lý → Cài đặt, có nhập lại mật khẩu)
    bot.command('setbank', adminOnly, (ctx) => {
        const e = messages.esc;
        const line = (b) =>
            `├ Ngân hàng: <b>${e(b.NAME)}</b> (BIN <code>${e(b.BIN)}</code>)\n` +
            `├ Số TK: <code>${e(b.ACCOUNT)}</code>\n` +
            `└ Chủ TK: <b>${e(b.ACCOUNT_NAME)}</b>\n`;
        ctx.replyWithHTML(
            `🏦 <b>NGÂN HÀNG NHẬN TIỀN</b>\n\n` + line(config.BANK) +
            (config.BANK2 ? `\n<b>Ngân hàng 2</b>\n` + line(config.BANK2) : '') +
            `\n✅ QR VietQR thanh toán dùng thông tin trên.\n` +
            `✏️ Sửa: trang quản lý → Cài đặt → Ngân hàng nhận tiền.`
        );
    });

    // /setshop - Edit shop name & support
    bot.command('setshop', adminOnly, (ctx) => {
        const argsText = ctx.message.text.replace('/setshop', '').trim();

        if (!argsText) {
            return ctx.replyWithHTML(
                `🏪 <b>THÔNG TIN SHOP</b>\n\n` +
                `├ Tên: <b>${messages.esc(config.SHOP_NAME)}</b>\n` +
                `└ Hỗ trợ: ${messages.esc(config.SUPPORT_CONTACT)}\n\n` +
                `✏️ Để sửa:\n` +
                `<code>/setshop tên shop | @contact_hỗ_trợ</code>`
            );
        }

        const parts = argsText.split('|').map((s) => s.trim());
        const shopName = parts[0];
        const support = parts[1] || config.SUPPORT_CONTACT;

        if (!shopName || shopName.length > 60) return ctx.reply('❌ Tên shop 1–60 ký tự.');

        // Lưu cùng chỗ với trang quản lý (database), không sửa file .env → hai nơi không ghi đè lẫn nhau
        const settings = require('../services/settingsService');
        const actor = { id: null, username: 'telegram:' + ctx.from.id };
        settings.set('shop_name', shopName, actor);
        settings.set('support_contact', support, actor);
        settings.applyToConfig();

        ctx.replyWithHTML(`✅ Đã cập nhật:\n├ Shop: <b>${messages.esc(shopName)}</b>\n└ Hỗ trợ: ${messages.esc(support)}`);
    });

    // ═══════════════════════════════════════
    // THỐNG KÊ & USERS
    // ═══════════════════════════════════════

    // /stats - Detailed stats
    bot.command('stats', adminOnly, (ctx) => {
        showStats(ctx);
    });

    // /users - List users
    bot.command('users', adminOnly, (ctx) => {
        const db = require('../database');
        const users = db.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 20').all();

        let text = `👥 <b>USERS GẦN ĐÂY (${users.length})</b>\n\n`;
        users.forEach((u) => {
            text += `🆔 <code>${u.telegram_id}</code> | ${u.full_name}`;
            if (u.username) text += ` (@${u.username})`;
            text += `\n  💰 ${formatPrice(u.balance)} | 📅 ${u.created_at}\n\n`;
        });

        ctx.replyWithHTML(text);
    });

    // /broadcast - Send message to all users
    bot.command('broadcast', adminOnly, (ctx) => {
        const msg = ctx.message.text.replace('/broadcast', '').trim();

        if (!msg) {
            adminState[ctx.from.id] = { action: 'broadcast' };
            return ctx.replyWithHTML(
                `📢 <b>GỬI THÔNG BÁO</b>\n\n` +
                `Gửi nội dung thông báo ngay bây giờ.\n` +
                `Hỗ trợ HTML formatting.\n\n` +
                `Gõ /cancel để hủy.`
            );
        }

        sendBroadcast(ctx, bot, msg);
    });

    // /cancel - Cancel current admin action
    bot.command('cancel', (ctx) => {
        if (adminState[ctx.from.id]) {
            delete adminState[ctx.from.id];
            ctx.reply('❌ Đã hủy thao tác.');
        }
    });

    // ═══════════════════════════════════════
    // TEXT HANDLER - for multi-step admin flows
    // ═══════════════════════════════════════
    bot.on('text', async (ctx, next) => {
        if (!isAdmin(ctx)) return next();

        const state = adminState[ctx.from.id];
        if (!state) return next();

        // Handle addstock text input
        if (state.action === 'addstock') {
            delete adminState[ctx.from.id];

            const lines = ctx.message.text.split('\n').filter((l) => l.trim());
            if (lines.length === 0) return ctx.reply('❌ Không có dữ liệu.');

            productService.addStock(state.productId, lines);
            // Giao đơn đang chờ hàng trước, rồi mới báo "hàng về" lên kênh (số còn đúng)
            require('./paymentConfirm').deliverWaitingPaid(bot, state.productId)
                .then(() => require('../services/channelService').notifyRestock(bot, state.productId, lines.length).catch(() => {}))
                .then(() => require('../services/stockAlert').check(bot, state.productId))
                .catch((e) => console.error('Không tự giao đơn chờ hàng:', e.message));
            const product = productService.getById(state.productId);

            ctx.replyWithHTML(
                `✅ <b>Đã thêm ${lines.length} tài khoản!</b>\n\n` +
                `├ Sản phẩm: ${product.name}\n` +
                `└ 📦 Tồn kho: <b>${product.stock_count}</b>`
            );
            return;
        }

        // Handle broadcast text input
        if (state.action === 'broadcast') {
            delete adminState[ctx.from.id];
            sendBroadcast(ctx, bot, ctx.message.text);
            return;
        }

        // Handle manual delivery: admin provides account info
        if (state.action === 'deliver_order') {
            delete adminState[ctx.from.id];

            const accountData = ctx.message.text.trim();
            const accounts = accountData.split('\n').filter((l) => l.trim());

            // Mark order as delivered
            orderService.manualDeliver(state.orderId);
            await require('../services/walletService').reclaimUnderpay(bot, state.orderId);

            // Decrease sheet_stock in DB
            const db = require('../database');
            db.prepare('UPDATE products SET sheet_stock = MAX(sheet_stock - ?, 0) WHERE id = (SELECT product_id FROM orders WHERE id = ?)').run(state.quantity, state.orderId);

            // Lưu tài khoản đã giao vào kho (đã bán) để có thể /resend sau này
            const manualOrder = orderService.getById(state.orderId);
            const saveAccount = db.prepare(
                'INSERT INTO stock (product_id, data, is_sold, sold_to, sold_at, order_id) VALUES (?, ?, 1, ?, CURRENT_TIMESTAMP, ?)'
            );
            db.transaction(() => accounts.forEach((acc) => saveAccount.run(manualOrder.product_id, acc.trim(), state.userId, state.orderId)))();

            // Gửi cho khách bằng tin giao hàng chuẩn (có hướng dẫn riêng của sản phẩm)
            const { sendDelivery } = require('./paymentConfirm');
            const sent = await sendDelivery(bot, manualOrder, accounts);
            orderService.markDeliverySent(state.orderId, sent.ok);

            if (sent.ok) {
                ctx.replyWithHTML(
                    `✅ <b>Đã giao hàng đơn #${state.orderId}!</b>

` +
                    `📦 ${messages.esc(state.productName)} × ${state.quantity}
` +
                    `👤 Đã gửi cho khách: <code>${state.userId}</code>`
                );
            } else {
                ctx.replyWithHTML(
                    `❌ Không gửi được cho khách: ${messages.esc(sent.error)}
` +
                    `Tài khoản đã được lưu. Liên hệ khách rồi gõ <code>/resend ${state.orderId}</code>.`
                );
            }
            return;
        }

        return next();
    });

    // ═══════════════════════════════════════
    // HELPER FUNCTIONS
    // ═══════════════════════════════════════

    function showProductList(ctx) {
        const db = require('../database');
        const products = db.prepare(`
      SELECT p.id as product_id, p.name, p.price, p.emoji, p.promotion, p.contact_only, p.is_active, p.category_id,
        c.name as cat_name, c.emoji as cat_emoji,
        (SELECT COUNT(*) FROM stock s WHERE s.product_id = p.id AND s.is_sold = 0) as stock_count
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      ORDER BY p.category_id, p.id
    `).all();

        if (products.length === 0) return ctx.reply('❌ Chưa có sản phẩm nào.');

        let text = `📦 <b>TẤT CẢ SẢN PHẨM</b>\n\n`;
        let currentCat = null;

        products.forEach((p) => {
            if (p.category_id !== currentCat) {
                currentCat = p.category_id;
                text += `\n${p.cat_emoji || '📂'} <b>${p.cat_name || 'Chung'}</b>\n`;
            }

            const status = p.is_active ? '🟢' : '🔴';
            text += `${status} <b>ID:${p.product_id}</b> | ${p.name}\n`;
            text += `     💰 ${formatPrice(p.price)} | 📦 Kho: ${p.stock_count}`;
            if (p.contact_only) text += ` | 💬 Liên hệ`;
            if (p.promotion) text += ` | ${p.promotion}`;
            text += `\n`;
        });

        text += `\n━━━━━━━━━━━━━━━━━━━━━━━━\n`;
        text += `💡 Dùng ID ở trên cho các lệnh:\n`;
        text += `/addstock [ID] | /editprice [ID] [giá]\n`;
        text += `/editname [ID] [tên] | /viewstock [ID]`;

        ctx.replyWithHTML(text);
    }

    function showPending(ctx) {
        const orders = orderService.getAllPending();
        if (orders.length === 0) return ctx.reply('✅ Không có đơn hàng chờ!');

        let text = `⏳ <b>ĐƠN CHỜ THANH TOÁN (${orders.length})</b>\n\n`;
        orders.forEach((o) => {
            text +=
                `📌 <b>#${o.id}</b> | ${o.user_name}\n` +
                `  📦 ${o.product_name} × ${o.quantity}\n` +
                `  💰 ${formatPrice(o.total_price)}\n` +
                `  🔑 <code>${o.payment_code}</code>\n` +
                `  📅 ${o.created_at}\n` +
                `  → <code>/confirm ${o.id}</code>\n\n`;
        });

        ctx.replyWithHTML(text);
    }

    function showStats(ctx) {
        const stats = orderService.getStats();
        const db = require('../database');
        const todayOrders = db.prepare("SELECT COUNT(*) as c, COALESCE(SUM(total_price),0) as s FROM orders WHERE status='delivered' AND date(delivered_at)=date('now')").get();

        ctx.replyWithHTML(
            `📊 <b>THỐNG KÊ CHI TIẾT</b>\n\n` +
            `<b>Tổng quan:</b>\n` +
            `├ 👥 Users: ${stats.totalUsers}\n` +
            `├ 📦 Đơn hoàn thành: ${stats.totalOrders}\n` +
            `├ 💰 Tổng doanh thu: ${formatPrice(stats.totalRevenue)}\n` +
            `├ ⏳ Đơn chờ: ${stats.pendingOrders}\n` +
            `└ 🏪 Tồn kho: ${stats.totalStock}\n\n` +
            `<b>Hôm nay:</b>\n` +
            `├ 📦 Đơn: ${todayOrders.c}\n` +
            `└ 💰 Doanh thu: ${formatPrice(todayOrders.s)}`
        );
    }

    function showBank(ctx) {
        ctx.replyWithHTML(
            `🏦 <b>THÔNG TIN NGÂN HÀNG</b>\n\n` +
            `├ Ngân hàng: <b>${config.BANK.NAME}</b>\n` +
            `├ BIN: <code>${config.BANK.BIN}</code>\n` +
            `├ Số TK: <code>${config.BANK.ACCOUNT}</code>\n` +
            `└ Chủ TK: <b>${config.BANK.ACCOUNT_NAME}</b>\n\n` +
            `✏️ Sửa: <code>/setbank BIN | SốTK | TênCTK | TênNH</code>`
        );
    }

    async function sendBroadcast(ctx, bot, message) {
        const db = require('../database');
        const users = db.prepare('SELECT telegram_id FROM users').all();

        let sent = 0;
        let failed = 0;

        await ctx.reply(`📢 Đang gửi tới ${users.length} users...`);

        for (const user of users) {
            try {
                await bot.telegram.sendMessage(user.telegram_id, message, { parse_mode: 'HTML' });
                sent++;
            } catch (err) {
                failed++;
            }
        }

        ctx.replyWithHTML(`📢 <b>Đã gửi xong!</b>\n├ ✅ Thành công: ${sent}\n└ ❌ Thất bại: ${failed}`);
    }
};

// Export setAdminState so other handlers can set admin state
module.exports.setAdminState = (userId, state) => {
    adminState[userId] = state;
};
