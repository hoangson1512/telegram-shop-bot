const productService = require('../services/productService');
const orderService = require('../services/orderService');
const paymentService = require('../services/paymentService');
const userService = require('../services/userService');
const wallet = require('../services/walletService');
const messages = require('../utils/messages');
const config = require('../config');
const { Markup } = require('telegraf');
const { formatPrice } = require('../utils/keyboard');
const i18n = require('../i18n');
const usdt = require('../services/usdtPayment');

/** Khách 中文 + shop bật USDT → mặc định trả bằng USDT (TRC20). */
const prefersUsdt = (lang) => lang === 'zh';

module.exports = (bot) => {
    bot.action(/^buyamount_(\d+)$/, async ctx => {
        const lang = i18n.langOf(ctx);
        const product = productService.getById(Number(ctx.match[1]));
        if (!product?.is_active || product.contact_only) return ctx.answerCbQuery(i18n.t(lang, 'product_missing_short'));
        const max = product.display_stock ?? product.stock_count ?? 0;
        if (max < 1) return ctx.answerCbQuery(i18n.t(lang, 'no_stock'));
        await ctx.answerCbQuery();
        ctx.session ??= {};
        ctx.session.buyQuantity = { productId: product.id, expiresAt: Date.now() + 300000 };
        return ctx.reply(i18n.t(lang, 'buy_amount_prompt', { max }),
            Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_cancel'), 'refresh_products')]]));
    });

    // Handle quantity selection: qty_{productId}_{quantity}
    bot.action(/^qty_(\d+)_(\d+)$/, async (ctx) => {
        const productId = parseInt(ctx.match[1]);
        const quantity = parseInt(ctx.match[2]);
        const product = productService.getById(productId);
        const lang = i18n.langOf(ctx);

        if (!product?.is_active || product.contact_only) {
            return ctx.answerCbQuery(i18n.t(lang, 'product_missing_short'));
        }

        // Check stock availability (display_stock includes sheet_stock fallback)
        const availableStock = product.display_stock ?? product.stock_count ?? 0;
        if (!Number.isSafeInteger(quantity) || quantity < 1 || availableStock < quantity) {
            return ctx.answerCbQuery(i18n.t(lang, 'only_left', { n: availableStock }));
        }

        const banks = paymentService.getBanks();

        if (banks.length > 1 && !prefersUsdt(lang)) {
            // Multiple banks → show bank selection
            ctx.answerCbQuery();
            const totalPrice = productService.quote(product, quantity, lang).total;
            const bankButtons = banks.map((b, i) =>
                [Markup.button.callback(`🏦 ${b.NAME}`, `bank_${productId}_${quantity}_${i}`)]
            );
            bankButtons.push([Markup.button.callback(i18n.t(lang, 'btn_cancel'), 'cancel_order')]);

            ctx.replyWithHTML(
                i18n.t(lang, 'choose_bank', { name: i18n.productName(product, lang), qty: quantity, total: formatPrice(totalPrice) }),
                Markup.inlineKeyboard(bankButtons)
            );
        } else {
            // Single bank → create order directly
            ctx.answerCbQuery(i18n.t(lang, 'creating_order'));
            await createOrderAndPay(ctx, bot, product, quantity, 0);
        }
    });

    // Handle bank selection: bank_{productId}_{quantity}_{bankIndex}
    bot.action(/^bank_(\d+)_(\d+)_(\d+)$/, async (ctx) => {
        const productId = parseInt(ctx.match[1]);
        const quantity = parseInt(ctx.match[2]);
        const bankIndex = parseInt(ctx.match[3]);
        const product = productService.getById(productId);
        const lang = i18n.langOf(ctx);

        if (!product?.is_active || product.contact_only) {
            return ctx.answerCbQuery(i18n.t(lang, 'product_missing_short'));
        }

        const availableStock = product.display_stock ?? product.stock_count ?? 0;
        if (!Number.isSafeInteger(quantity) || quantity < 1 || availableStock < quantity) {
            return ctx.answerCbQuery(i18n.t(lang, 'only_left', { n: availableStock }));
        }

        ctx.answerCbQuery(i18n.t(lang, 'creating_order'));
        await createOrderAndPay(ctx, bot, product, quantity, bankIndex);
    });

    // ════════════════════════════════════
    // Shared: Create order + send QR + notify admin
    // ════════════════════════════════════
    async function createOrderAndPay(ctx, bot, product, quantity, bankIndex) {
        userService.findOrCreate(ctx.from);
        const lang = i18n.langOf(ctx);
        if (lang === 'zh' && !usdt.enabled()) return ctx.reply(i18n.t(lang, 'usdt_unavailable'));

        // ── Chống bấm nhầm / bấm lại: đã có đơn chờ GIỐNG HỆT thì gửi lại đúng QR đó, không tạo đơn mới ──
        const existing = orderService.findReusablePending(ctx.from.id, product.id, quantity);
        if (existing) {
            if (lang === 'zh' || existing.pay_method === 'usdt') {
                await sendUsdtPayment(ctx, existing, product, i18n.t(lang, 'order_reused'));
                return;
            }
            const again = paymentService.generatePayment(existing.total_price, bankIndex, existing.payment_code);
            await sendPaymentQR(ctx, existing, product, again, i18n.t(lang, 'order_reused'));
            return;
        }

        // ── Giới hạn rộng: chỉ chặn khi quá nhiều (admin không bị giới hạn) ──
        if (ctx.from.id !== config.ADMIN_ID) {
            const pending = orderService.countPendingByUser(ctx.from.id);
            const recent = orderService.countCreatedByUserSince(ctx.from.id, 10);
            if (pending >= config.ORDER_MAX_PENDING_PER_USER || recent >= config.ORDER_MAX_PER_10MIN) {
                return ctx.replyWithHTML(
                    i18n.t(lang, 'too_many_pending', { n: pending }),
                    Markup.inlineKeyboard([[Markup.button.callback(i18n.t(lang, 'btn_cancel_all'), 'cancel_all_pending')]])
                );
            }
        }

        const totalPrice = productService.quote(product, quantity, lang).total;
        const payment = paymentService.generatePayment(totalPrice, bankIndex);

        const order = orderService.create(
            ctx.from.id,
            product.id,
            quantity,
            totalPrice,
            payment.paymentCode,
            { lang }
        );

        // 1. Gửi cách thanh toán cho khách: khách 中文 trả USDT (nếu shop bật), còn lại chuyển khoản ngân hàng
        if (prefersUsdt(lang)) await sendUsdtPayment(ctx, order, product, '');
        else await sendPaymentQR(ctx, order, product, payment, '');

        // 2. Notify Admin
        await notifyAdminNewOrder(ctx, bot, orderService.getById(order.id), product, quantity, totalPrice, payment);
    }

    // Gửi ảnh QR + thông tin thanh toán cho khách
    async function sendPaymentQR(ctx, order, product, payment, note) {
        const totalPrice = order.total_price;
        const quantity = order.quantity;
        const lang = i18n.langOf(ctx);
        const caption = note + i18n.t(lang, 'payment_caption', {
            id: order.id,
            total: formatPrice(totalPrice),
            name: messages.esc(i18n.productName(product, lang)),
            qty: quantity,
            code: payment.paymentCode,
            minutes: config.ORDER_EXPIRE_MINUTES,
        });

        // Ví đủ tiền → thêm nút trả bằng số dư (nhận hàng ngay, không cần chuyển khoản)
        const balance = wallet.getBalance(order.user_id);
        const rows = [];
        let walletNote = '';
        if (balance >= totalPrice) {
            rows.push([Markup.button.callback(i18n.t(lang, 'btn_pay_wallet', { bal: formatPrice(balance) }), `paywallet_${order.id}`)]);
            walletNote = i18n.t(lang, 'wallet_note', { bal: formatPrice(balance) });
        }
        if (usdt.enabled()) rows.push([Markup.button.callback(i18n.t(lang, 'btn_pay_usdt'), `payusdt_${order.id}`)]);
        rows.push([Markup.button.callback((lang==='zh'?'订单状态 / 支持 #':'Trạng thái / hỗ trợ đơn #')+order.id,'orderstatus_'+order.id)]);
        rows.push([Markup.button.callback(i18n.t(lang, 'btn_cancel_payment'), `cancel_order_${order.id}`)]);

        const qrImage = await paymentService.generateQRImage(totalPrice, payment.paymentCode, payment.bank);
        await paymentService.sendQRWithInstructions(ctx, { source: qrImage }, {
            caption: caption + walletNote,
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard(rows),
        }, 'order', { amount: formatPrice(totalPrice), code: payment.paymentCode, minutes: config.ORDER_EXPIRE_MINUTES }, lang);
    }

    // Thanh toán USDT (TRC20): QR địa chỉ ví + số USDT riêng của đơn (bot tự nhận ra khi tiền vào)
    async function sendUsdtPayment(ctx, order, product, note) {
        const lang = i18n.langOf(ctx);
        if (!usdt.enabled()) return ctx.reply(i18n.t(lang, 'usdt_unavailable'));
        const amount = usdt.useUsdt(order.id);
        if (!amount) return ctx.reply(i18n.t(lang, 'usdt_unavailable'));
        const caption = note + i18n.t(lang, 'usdt_caption', {
            name: messages.esc(i18n.productName(product, lang)),
            qty: order.quantity,
            id: order.id, total: usdt.format(amount) + ' USDT',
            amount: usdt.format(amount),
            address: usdt.address(),
            minutes: config.ORDER_EXPIRE_MINUTES,
            instructions: messages.esc(usdt.orderInstructions(amount, config.ORDER_EXPIRE_MINUTES, lang)),
        });
        const rows = [[Markup.button.callback(i18n.t(lang, 'btn_order_hash'), `orderhash_${order.id}`)]];
        const balance = wallet.getBalance(order.user_id);
        if (balance >= order.total_price) {
            rows.push([Markup.button.callback(i18n.t(lang, 'btn_pay_wallet', { bal: formatPrice(balance) }), `paywallet_${order.id}`)]);
        }
        if (lang !== 'zh') rows.push([Markup.button.callback(i18n.t(lang, 'btn_pay_bank'), `paybank_${order.id}`)]);
        rows.push([Markup.button.callback((lang==='zh'?'订单状态 / 支持 #':'Trạng thái / hỗ trợ đơn #')+order.id,'orderstatus_'+order.id)]);
        rows.push([Markup.button.callback(i18n.t(lang, 'btn_cancel_payment'), `cancel_order_${order.id}`)]);
        if (caption.replace(/<[^>]+>/g, '').length <= 1024) {
            await ctx.replyWithPhoto({ source: await usdt.qrImage() }, { caption, parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) });
        } else {
            await ctx.replyWithPhoto({ source: await usdt.qrImage() });
            await ctx.replyWithHTML(caption, Markup.inlineKeyboard(rows));
        }
    }

    bot.action(/^orderhash_(\d+)$/, async (ctx) => {
        const lang = i18n.langOf(ctx);
        const order = orderService.getById(Number(ctx.match[1]));
        if (!order || order.user_id !== ctx.from.id || order.pay_method !== 'usdt') return ctx.answerCbQuery(i18n.t(lang, 'order_hash_not_found'));
        await ctx.answerCbQuery();
        if (!['pending', 'expired'].includes(order.status)) return ctx.reply(i18n.t(lang, 'order_hash_handled'));
        ctx.session ??= {};
        ctx.session.depositId = null;
        ctx.session.awaitTopup = false;
        ctx.session.warrantyNote = null;
        ctx.session.orderHashId = order.id;
        return ctx.reply(i18n.t(lang, 'order_hash_ask'));
    });
    bot.on('text', async (ctx, next) => {
        if (!ctx.session?.orderHashId) return next();
        const lang = i18n.langOf(ctx);
        const text = String(ctx.message?.text || '').trim();
        if (text.startsWith('/')) {
            delete ctx.session.orderHashId;
            if (/^\/cancel(?:@\w+)?$/.test(text)) return ctx.reply(i18n.t(lang, 'action_cancelled'));
            return next();
        }
        const orderId = ctx.session.orderHashId;
        let result = usdt.submitOrderHash(ctx.from.id, orderId, text);
        if (result === 'invalid') return ctx.reply(i18n.t(lang, 'order_hash_invalid'));
        delete ctx.session.orderHashId;
        if (result === 'waiting') {
            try { await usdt.poll(bot); } catch (error) { /* giữ hash để vòng đọc ví sau đối chiếu */ }
            result = usdt.submitOrderHash(ctx.from.id, orderId, text);
        }
        return ctx.reply(i18n.t(lang, 'order_hash_' + result));
    });

    // Đổi cách trả của một đơn đang chờ: USDT ↔ chuyển khoản ngân hàng (chỉ chủ đơn)
    async function switchPay(ctx, method) {
        const lang = i18n.langOf(ctx);
        const order = orderService.getById(parseInt(ctx.match[1], 10));
        try { await ctx.answerCbQuery(); } catch (e) { /* bỏ qua */ }
        if (!order || order.user_id !== ctx.from.id) return ctx.reply(i18n.t(lang, 'order_missing'));
        if (!['pending', 'expired'].includes(order.status)) return ctx.reply(i18n.t(lang, 'cannot_cancel_now'));
        const product = productService.getById(order.product_id);
        if (method === 'usdt') {
            if (!usdt.enabled()) return ctx.reply(i18n.t(lang, 'order_missing'));
            return sendUsdtPayment(ctx, order, product, '');
        }
        if (lang === 'zh') return ctx.reply(i18n.t(lang, 'usdt_only'));
        usdt.useBank(order.id);
        const payment = paymentService.generatePayment(order.total_price, 0, order.payment_code);
        return sendPaymentQR(ctx, order, product, payment, '');
    }
    bot.action(/^paybank_(\d+)$/, (ctx) => switchPay(ctx, 'bank'));
    bot.action(/^payusdt_(\d+)$/, (ctx) => switchPay(ctx, 'usdt'));

    // Trả đơn bằng số dư ví: trừ ví + giao hàng cùng lúc (hết hàng thì ví không bị trừ)
    bot.action(/^paywallet_(\d+)$/, async (ctx) => {
        const orderId = parseInt(ctx.match[1]);
        const lang = i18n.langOf(ctx);
        const r = await wallet.payOrder(bot, orderId, ctx.from.id);
        if (r.ok) {
            await ctx.answerCbQuery(i18n.t(lang, 'paid_by_wallet'));
            return;
        }
        const error = r.code ? i18n.t(lang, 'wallet_err_' + r.code, r.vars) : r.error;
        await ctx.answerCbQuery(error.slice(0, 190), { show_alert: true });
        const hint = r.code === 'insufficient' ? i18n.t(lang, 'topup_hint') : '';
        await ctx.reply('❌ ' + error + hint);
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
            (order.pay_method === 'usdt' ? `💵 USDT (TRC20): ${usdt.format(order.usdt_amount)} USDT\n\n` :
            `🏦 Bank: <b>${payment.bankName}</b>\n` +
            `🔑 Mã CK: <code>${payment.paymentCode}</code>\n\n`) +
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

        if (product.supplier_id || realStock.length >= order.quantity) {
            // ── AUTO DELIVERY: Has stock entries → deliver automatically ──
            ctx.answerCbQuery('⏳ Đang xử lý...');
            const { deliverOrder } = require('./paymentConfirm');
            const result = await deliverOrder(bot, orderId, { manual: true });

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
            bot.telegram.sendMessage(order.user_id, i18n.t(i18n.langOf(order.user_id), 'order_cancelled_by_shop')).catch(() => { });
        }
    });

    // Handle cancel order (customer side)
    bot.action('cancel_order', (ctx) => {
        const lang = i18n.langOf(ctx);
        ctx.answerCbQuery(i18n.t(lang, 'cancelled_short'));
        ctx.editMessageText(i18n.t(lang, 'order_cancelled'));
    });

    // Khách hủy tất cả đơn chờ của chính mình (khi lỡ bấm nhầm nhiều lần)
    bot.action('cancel_all_pending', (ctx) => {
        const lang = i18n.langOf(ctx);
        const n = orderService.cancelAllPendingByUser(ctx.from.id);
        ctx.answerCbQuery(i18n.t(lang, 'cancelled_n', { n }));
        ctx.reply(i18n.t(lang, 'cancelled_n_long', { n }));
    });

    bot.action(/^cancel_order_(\d+)$/, (ctx) => {
        const orderId = parseInt(ctx.match[1]);
        const order = orderService.getById(orderId);
        const lang = i18n.langOf(ctx);
        // Chỉ chủ đơn (hoặc admin) mới được hủy; tránh hủy đơn của người khác bằng cách đoán số đơn
        if (!order || (order.user_id !== ctx.from.id && ctx.from.id !== config.ADMIN_ID)) {
            return ctx.answerCbQuery(i18n.t(lang, 'cannot_cancel'));
        }
        if (order.status !== 'pending') {
            return ctx.answerCbQuery(i18n.t(lang, 'cannot_cancel_now'));
        }
        orderService.cancel(orderId);
        ctx.answerCbQuery(i18n.t(lang, 'order_cancelled_answer'));
        ctx.reply(i18n.t(lang, 'order_cancelled'));
    });
};

module.exports.quantityInput = async (ctx, next) => {
    const pending = ctx.session?.buyQuantity;
    if (!pending) return next();
    const text = String(ctx.message?.text || '').trim();
    if (ctx.callbackQuery || text.startsWith('/') || Date.now() > pending.expiresAt) {
        delete ctx.session.buyQuantity;
        return next();
    }
    if (!ctx.message?.text) return next();
    const lang = i18n.langOf(ctx);
    const product = productService.getById(pending.productId);
    const max = product?.display_stock ?? product?.stock_count ?? 0;
    if (!product?.is_active || product.contact_only || max < 1) {
        delete ctx.session.buyQuantity;
        return ctx.reply(i18n.t(lang, !product?.is_active || product.contact_only ? 'product_missing' : 'no_stock'));
    }
    const qty = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > max) {
        return ctx.reply(i18n.t(lang, 'quantity_input_invalid', { max }));
    }
    delete ctx.session.buyQuantity;
    const summary = i18n.productName(product, lang) + ' × ' + qty + ' = ' + productService.priceText(product, lang, qty);
    return ctx.reply(summary, Markup.inlineKeyboard([
        [Markup.button.callback(i18n.t(lang, 'buy_amount_next'), 'qty_' + product.id + '_' + qty)],
        [Markup.button.callback(i18n.t(lang, 'btn_cancel'), 'refresh_products')],
    ]));
};
