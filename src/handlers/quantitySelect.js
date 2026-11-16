const productService = require('../services/productService');
const orderService = require('../services/orderService');
const paymentService = require('../services/paymentService');
const userService = require('../services/userService');
const wallet = require('../services/walletService');
const messages = require('../utils/messages');
const config = require('../config');
const { Markup } = require('telegraf');
const { formatPrice } = require('../utils/keyboard');

module.exports = (bot) => {
    // Handle quantity selection: qty_{productId}_{quantity}
    bot.action(/^qty_(\d+)_(\d+)$/, async (ctx) => {
        const productId = parseInt(ctx.match[1]);
        const quantity = parseInt(ctx.match[2]);
        const product = productService.getById(productId);

        if (!product) {
            return ctx.answerCbQuery('❌ Sản phẩm không tồn tại');
        }

        // Check stock availability (display_stock includes sheet_stock fallback)
        const availableStock = product.display_stock || product.stock_count;
        if (availableStock < quantity) {
            return ctx.answerCbQuery(`❌ Chỉ còn ${availableStock} sản phẩm`);
        }

        const banks = paymentService.getBanks();

        if (banks.length > 1) {
            // Multiple banks → show bank selection
            ctx.answerCbQuery();
            const totalPrice = product.price * quantity;
            const bankButtons = banks.map((b, i) =>
                [Markup.button.callback(`🏦 ${b.NAME}`, `bank_${productId}_${quantity}_${i}`)]
            );
            bankButtons.push([Markup.button.callback('❌ Hủy', 'cancel_order')]);

            ctx.replyWithHTML(
                `📦 <b>${product.name}</b>\n` +
                `📊 Số lượng: ${quantity}\n` +
                `💵 Tổng tiền: <b>${formatPrice(totalPrice)}</b>\n\n` +
                `🏦 Chọn ngân hàng thanh toán:`,
                Markup.inlineKeyboard(bankButtons)
            );
        } else {
            // Single bank → create order directly
            ctx.answerCbQuery('⏳ Đang tạo đơn hàng...');
            await createOrderAndPay(ctx, bot, product, quantity, 0);
        }
    });

    // Handle bank selection: bank_{productId}_{quantity}_{bankIndex}
    bot.action(/^bank_(\d+)_(\d+)_(\d+)$/, async (ctx) => {
        const productId = parseInt(ctx.match[1]);
        const quantity = parseInt(ctx.match[2]);
        const bankIndex = parseInt(ctx.match[3]);
        const product = productService.getById(productId);

        if (!product) {
            return ctx.answerCbQuery('❌ Sản phẩm không tồn tại');
        }

        const availableStock = product.display_stock || product.stock_count;
        if (availableStock < quantity) {
            return ctx.answerCbQuery(`❌ Chỉ còn ${availableStock} sản phẩm`);
        }

        ctx.answerCbQuery('⏳ Đang tạo đơn hàng...');
        await createOrderAndPay(ctx, bot, product, quantity, bankIndex);
    });

    // ════════════════════════════════════
    // Shared: Create order + send QR + notify admin
    // ════════════════════════════════════
    async function createOrderAndPay(ctx, bot, product, quantity, bankIndex) {
        userService.findOrCreate(ctx.from);

        // ── Chống bấm nhầm / bấm lại: đã có đơn chờ GIỐNG HỆT thì gửi lại đúng QR đó, không tạo đơn mới ──
        const existing = orderService.findReusablePending(ctx.from.id, product.id, quantity);
        if (existing) {
            const again = paymentService.generatePayment(existing.total_price, bankIndex, existing.payment_code);
            await sendPaymentQR(ctx, existing, product, again, 'ℹ️ Bạn đã có đơn này đang chờ thanh toán, mình gửi lại mã QR (không tạo đơn mới).\n\n');
            return;
        }

        // ── Giới hạn rộng: chỉ chặn khi quá nhiều (admin không bị giới hạn) ──
        if (ctx.from.id !== config.ADMIN_ID) {
            const pending = orderService.countPendingByUser(ctx.from.id);
            const recent = orderService.countCreatedByUserSince(ctx.from.id, 10);
            if (pending >= config.ORDER_MAX_PENDING_PER_USER || recent >= config.ORDER_MAX_PER_10MIN) {
                return ctx.replyWithHTML(
                    `⚠️ Bạn đang có khá nhiều đơn chờ thanh toán (${pending} đơn).\n\n` +
                        `• Kiểm tra bằng /checkpay.\n` +
                        `• Nếu đặt nhầm, bấm nút bên dưới để hủy hết rồi đặt lại.\n` +
                        `• <b>Đã chuyển khoản</b> cho đơn nào thì <b>đừng hủy</b>, hàng sẽ tự giao sau vài chục giây.`,
                    Markup.inlineKeyboard([[Markup.button.callback('🗑 Hủy hết đơn chờ', 'cancel_all_pending')]])
                );
            }
        }

        const totalPrice = product.price * quantity;
        const payment = paymentService.generatePayment(totalPrice, bankIndex);

        const order = orderService.create(
            ctx.from.id,
            product.id,
            quantity,
            totalPrice,
            payment.paymentCode
        );

        // 1. Send QR code to customer
        await sendPaymentQR(ctx, order, product, payment, '');

        // 2. Notify Admin
        await notifyAdminNewOrder(ctx, bot, order, product, quantity, totalPrice, payment);
    }

    // Gửi ảnh QR + thông tin thanh toán cho khách
    async function sendPaymentQR(ctx, order, product, payment, note) {
        const totalPrice = order.total_price;
        const quantity = order.quantity;
        const caption =
            note +
            `⏳ <b>Đang chờ thanh toán ${formatPrice(totalPrice)}...</b>\n\n` +
            `Quét mã QR phía trên để chuyển khoản.\n\n` +
            `💰 <b>THANH TOÁN ĐƠN HÀNG</b>\n\n` +
            `📦 Sản phẩm: ${messages.esc(product.name)}\n` +
            `📊 Số lượng: ${quantity}\n` +
            `💵 Tổng tiền: <b>${formatPrice(totalPrice)}</b>\n\n` +
            `━━━━━━━━━━━━━━━━━\n\n` +
            `🏦 Quét mã QR để chuyển khoản\n` +
            `├ Số tiền: <b>${formatPrice(totalPrice)}</b>\n` +
            `└ Nội dung CK: <code>${payment.paymentCode}</code>\n\n` +
            `⏰ Đơn chờ thanh toán trong <b>${config.ORDER_EXPIRE_MINUTES} phút</b>\n` +
            `🚫 <b>KHÔNG</b> thay đổi nội dung chuyển khoản\n` +
            `✅ Sau khi CK thành công, hàng sẽ được\ngiao <b>tự động</b> trong vòng dưới 60 giây`;

        // Ví đủ tiền → thêm nút trả bằng số dư (nhận hàng ngay, không cần chuyển khoản)
        const balance = wallet.getBalance(order.user_id);
        const rows = [];
        let walletNote = '';
        if (balance >= totalPrice) {
            rows.push([Markup.button.callback(`💰 Trả bằng số dư (${formatPrice(balance)})`, `paywallet_${order.id}`)]);
            walletNote = `\n\n💰 Ví của bạn có <b>${formatPrice(balance)}</b> — bấm "Trả bằng số dư" để nhận hàng ngay.`;
        }
        rows.push([Markup.button.callback('❌ Hủy thanh toán', `cancel_order_${order.id}`)]);

        const qrImage = await paymentService.generateQRImage(totalPrice, payment.paymentCode, payment.bank);
        await ctx.replyWithPhoto({ source: qrImage }, {
            caption: caption + walletNote,
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard(rows),
        });
    }

    // Trả đơn bằng số dư ví: trừ ví + giao hàng cùng lúc (hết hàng thì ví không bị trừ)
    bot.action(/^paywallet_(\d+)$/, async (ctx) => {
        const orderId = parseInt(ctx.match[1]);
        const r = await wallet.payOrder(bot, orderId, ctx.from.id);
        if (r.ok) {
            await ctx.answerCbQuery('✅ Đã trả bằng số dư, hàng đang được gửi.');
            return;
        }
        await ctx.answerCbQuery(r.error.slice(0, 190), { show_alert: true });
        const hint = /không đủ/.test(r.error) ? '\n\nNạp thêm bằng lệnh /nap [số tiền], ví dụ: /nap 50000' : '';
        await ctx.reply('❌ ' + r.error + hint);
    });

    // Báo admin có đơn mới (escape tên khách/sản phẩm để Telegram không từ chối tin vì ký tự < > &)
    async function notifyAdminNewOrder(ctx, bot, order, product, quantity, totalPrice, payment) {
        if (require('../services/settingsService').get('notify_new_order', '1') === '0') return; // chủ shop tắt trong CMS
        const userName = messages.esc([ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' '));
        const adminMsg =
            `🔔 <b>ĐƠN HÀNG MỚI #${order.id}</b>\n\n` +
            `👤 Khách: <b>${userName}</b> (<code>${ctx.from.id}</code>)\n` +
            (ctx.from.username ? `📱 @${messages.esc(ctx.from.username)}\n` : '') +
            `\n` +
            `📦 Sản phẩm: <b>${messages.esc(product.name)}</b>\n` +
            `📊 Số lượng: ${quantity}\n` +
            `💰 Tổng tiền: <b>${formatPrice(totalPrice)}</b>\n` +
            `🏦 Bank: <b>${payment.bankName}</b>\n` +
            `🔑 Mã CK: <code>${payment.paymentCode}</code>\n\n` +
            `━━━━━━━━━━━━━━━━━\n` +
            `✅ Xác nhận & giao hàng:\n` +
            `<code>/confirm ${order.id}</code>`;

        // Chủ shop nhận nút xác nhận ngay trong Telegram; nhân viên xác nhận trên trang quản lý
        const staffMsg = adminMsg.replace(/✅ Xác nhận & giao hàng:[\s\S]*$/, '✅ Xác nhận trên trang quản lý → mục Đơn hàng');
        await require('../services/notifyService').notifyTeam(bot, adminMsg, {
            ownerExtra: {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [
                        Markup.button.callback(`✅ Xác nhận #${order.id}`, `admin_confirm_${order.id}`),
                        Markup.button.callback(`❌ Hủy #${order.id}`, `admin_cancel_${order.id}`),
                    ],
                ]),
            },
            staffExtra: { parse_mode: 'HTML' },
            staffText: staffMsg,
        });
    }

    // ════════════════════════════════════
    // Admin quick-action buttons on order notification
    // ════════════════════════════════════
    bot.action(/^admin_confirm_(\d+)$/, async (ctx) => {
        if (ctx.from.id !== config.ADMIN_ID) return ctx.answerCbQuery('⛔');

        const orderId = parseInt(ctx.match[1]);
        const order = orderService.getById(orderId);
        if (!order) return ctx.answerCbQuery('❌ Đơn hàng không tồn tại');
        if (!['pending', 'expired'].includes(order.status)) return ctx.answerCbQuery('⚠️ Đơn đã xử lý');

        // Check if product has real stock entries in stock table
        const product = productService.getById(order.product_id);
        const realStock = productService.getAvailableStock(order.product_id, order.quantity);

        if (realStock.length >= order.quantity) {
            // ── AUTO DELIVERY: Has stock entries → deliver automatically ──
            ctx.answerCbQuery('⏳ Đang xử lý...');
            const { deliverOrder } = require('./paymentConfirm');
            const result = await deliverOrder(bot, orderId);

            if (result.success) {
                ctx.editMessageText(
                    ctx.callbackQuery.message.text + '\n\n✅ ĐÃ XÁC NHẬN & GIAO HÀNG TỰ ĐỘNG!',
                    { parse_mode: 'HTML' }
                );
            } else {
                ctx.reply(`❌ Lỗi đơn #${orderId}: ${result.error}`);
            }
        } else {
            // ── MANUAL DELIVERY: No stock entries → ask admin to provide account info ──
            ctx.answerCbQuery('📝 Cần cung cấp tài khoản...');
            orderService.markPaid(orderId);

            // Store state for admin to reply with account info
            const { setAdminState } = require('./adminActions');
            setAdminState(ctx.from.id, {
                action: 'deliver_order',
                orderId: orderId,
                userId: order.user_id,
                productName: product.name,
                quantity: order.quantity,
            });

            ctx.editMessageText(
                ctx.callbackQuery.message.text + '\n\n💳 ĐÃ XÁC NHẬN THANH TOÁN',
                { parse_mode: 'HTML' }
            );

            ctx.replyWithHTML(
                `📝 <b>GIAO HÀNG THỦ CÔNG — Đơn #${orderId}</b>\n\n` +
                `📦 SP: <b>${product.name}</b>\n` +
                `📊 SL: ${order.quantity}\n\n` +
                `👇 Gửi thông tin tài khoản ngay bây giờ:\n\n` +
                `<i>Ví dụ:</i>\n` +
                `<code>email@outlook.com|passmail|passchatgpt</code>\n\n` +
                `Bot sẽ tự động chuyển cho khách.\n` +
                `Gõ /cancel để hủy.`
            );
        }
    });

    bot.action(/^admin_cancel_(\d+)$/, (ctx) => {
        if (ctx.from.id !== config.ADMIN_ID) return ctx.answerCbQuery('⛔');

        const orderId = parseInt(ctx.match[1]);
        orderService.cancel(orderId);
        ctx.answerCbQuery('❌ Đã hủy');
        ctx.editMessageText(
            ctx.callbackQuery.message.text + '\n\n❌ ĐÃ HỦY ĐƠN HÀNG',
            { parse_mode: 'HTML' }
        );

        // Notify customer
        const order = orderService.getById(orderId);
        if (order) {
            bot.telegram.sendMessage(order.user_id, '❌ Đơn hàng của bạn đã bị hủy. Liên hệ hỗ trợ nếu cần.').catch(() => { });
        }
    });

    // Handle cancel order (customer side)
    bot.action('cancel_order', (ctx) => {
        ctx.answerCbQuery('❌ Đã hủy');
        ctx.editMessageText('❌ Đơn hàng đã bị hủy.');
    });

    // Khách hủy tất cả đơn chờ của chính mình (khi lỡ bấm nhầm nhiều lần)
    bot.action('cancel_all_pending', (ctx) => {
        const n = orderService.cancelAllPendingByUser(ctx.from.id);
        ctx.answerCbQuery(`🗑 Đã hủy ${n} đơn`);
        ctx.reply(`🗑 Đã hủy ${n} đơn chờ thanh toán. Bạn có thể đặt lại bằng /product.`);
    });

    bot.action(/^cancel_order_(\d+)$/, (ctx) => {
        const orderId = parseInt(ctx.match[1]);
        const order = orderService.getById(orderId);
        // Chỉ chủ đơn (hoặc admin) mới được hủy; tránh hủy đơn của người khác bằng cách đoán số đơn
        if (!order || (order.user_id !== ctx.from.id && ctx.from.id !== config.ADMIN_ID)) {
            return ctx.answerCbQuery('⛔ Không thể hủy đơn này');
        }
        if (order.status !== 'pending') {
            return ctx.answerCbQuery('⚠️ Đơn này không thể hủy nữa');
        }
        orderService.cancel(orderId);
        ctx.answerCbQuery('❌ Đã hủy đơn hàng');
        ctx.reply('❌ Đơn hàng đã bị hủy.');
    });
};
