const orderService = require('../../services/orderService');
const productService = require('../../services/productService');
const audit = require('../../services/auditService');
const { deliverOrder, sendDelivery } = require('../../handlers/paymentConfirm');
const { toCsv } = require('../csv');
const { dt, statusOf } = require('../viewHelpers');
const { wrap, requireRole } = require('../middleware');

const STATUSES = ['all', 'pending', 'paid', 'delivered', 'expired', 'cancelled', 'refunded'];
const ACTIVE = ['pending', 'expired', 'paid'];

const MESSAGES = {
    claimed: { type:'ok', text:'Bạn đã nhận xử lý đơn này.' },
    unavailable: { type:'warn', text:'Đơn đã có người phụ trách hoặc không còn chờ giao.' },
    delivered: { type: 'ok', text: 'Đã giao hàng cho khách.' },
    unsent: { type: 'warn', text: 'Đã trừ kho nhưng CHƯA gửi được cho khách (khách có thể đã chặn bot). Bấm "Gửi lại hàng" sau khi liên hệ khách.' },
    handled: { type: 'warn', text: 'Đơn này đã được xử lý trước đó (có thể bởi người khác).' },
    nostock: { type: 'bad', text: 'Không đủ hàng trong kho. Thêm hàng rồi xác nhận lại.' },
    failed: { type: 'bad', text: 'Không giao được đơn này. Hãy thử lại.' },
    cancelled: { type: 'ok', text: 'Đã hủy đơn và báo cho khách.' },
    notpending: { type: 'warn', text: 'Chỉ hủy được đơn đang chờ thanh toán hoặc đã hết hạn.' },
    resent: { type: 'ok', text: 'Đã gửi lại hàng cho khách.' },
    resendfail: { type: 'bad', text: 'Gửi lại không được (khách có thể đã chặn bot).' },
    noaccounts: { type: 'bad', text: 'Không có dữ liệu tài khoản gắn với đơn này (đơn cũ). Hãy gửi tay cho khách.' },
    notdelivered: { type: 'warn', text: 'Đơn chưa được giao nên chưa gửi lại được.' },
    refunded: { type: 'ok', text: 'Đã hủy đơn và hoàn tiền vào ví khách, khách đã được báo.' },
    supplier_ok: { type: 'ok', text: 'Đã lấy hàng từ nguồn và giao cho khách.' },
    supplier_fail: { type: 'bad', text: 'Nguồn vẫn chưa giao được — xem lý do bên dưới.' },
    notpaid: { type: 'warn', text: 'Chỉ hoàn tiền được đơn "Đã trả tiền, chờ giao".' },
};

const canSee = (user, order) => user.role === 'owner' || ACTIVE.includes(order.status) || order.handled_by === user.id;

/**
 * forAction: khi nhân viên bấm xác nhận/hủy một đơn mà người khác vừa xử lý xong (bấm cùng lúc),
 * báo "đã được xử lý" thay vì "không có quyền".
 */
function load(req, res, { forAction = false } = {}) {
    const id = parseInt(req.params.id, 10);
    const order = Number.isSafeInteger(id) ? orderService.getForCms(id) : null;
    if (!order) {
        res.status(404).render('error', { title: 'Không tìm thấy', message: 'Không tìm thấy đơn hàng.' });
        return null;
    }
    if (forAction && order.status === 'paid' && order.handled_by && order.handled_by !== req.user.id && req.user.role !== 'owner') {
        res.redirect(302, '/orders?msg=unavailable');
        return null;
    }
    if (!canSee(req.user, order) && forAction) {
        res.redirect(302, '/orders?msg=handled');
        return null;
    }
    if (!canSee(req.user, order)) {
        res.status(403).render('error', { title: 'Không có quyền', message: 'Bạn chỉ xem được đơn đang chờ và đơn mình đã xử lý.' });
        return null;
    }
    return order;
}

const back = (res, id, msg) => res.redirect(302, `/orders/${id}?msg=${msg}`);

function registerOrders(app, { bot } = {}) {
    const getBot = (req) => bot || req.app.locals.bot;
    const filters = (req) => ({
        status: STATUSES.includes(req.query.status) ? req.query.status : 'all',
        channel: Object.hasOwn(orderService.channelLabels, req.query.channel) ? req.query.channel : '',
        q: String(req.query.q || '').slice(0, 100),
        task: Object.hasOwn(orderService.taskFilters,req.query.task) ? req.query.task : '',
    });

    app.post('/orders/history-days', requireRole('owner'), wrap(async (req, res) => {
        const days = Number(req.body.days);
        if (!Number.isInteger(days) || days < 1 || days > 3650) return res.status(400).send('Nhập số ngày từ 1 đến 3650.');
        require('../../services/settingsService').set('order_history_days', String(days));
        res.redirect('/orders');
    }));

    app.get('/orders', wrap(async (req, res) => {
        const f = filters(req);
        const result = orderService.search({
            ...f,
            page: req.query.page,
            staffId: req.user.role === 'owner' ? null : req.user.id,
        });
        res.render('orders', { title: 'Đơn hàng', taskFilters:orderService.taskFilters, channelLabels: orderService.channelLabels, historyDays: orderService.historyDays(), ...result, ...f, isOwner: req.user.role === 'owner', flash: MESSAGES[req.query.msg] || null });
    }));

    app.get('/orders/export.csv', requireRole('owner'), wrap(async (req, res) => {
        const f = filters(req);
        const max = registerOrders.limits.EXPORT_MAX;
        const { rows, total } = orderService.search({ ...f, pageSize: max, includeHidden: true });
        if (total > max) {
            return res.status(400).render('error', {
                title: 'Quá nhiều đơn để xuất',
                message: `Có ${total.toLocaleString('vi-VN')} đơn, vượt giới hạn ${max.toLocaleString('vi-VN')} đơn mỗi lần xuất. Hãy lọc theo trạng thái hoặc tìm kiếm để xuất từng phần.`,
            });
        }
        const data = rows.map((o) => ({
            ...o,
            channel_text: orderService.channelLabels[o.channel],
            payment_code: o.channel === 'bank' ? o.payment_code : '',
            created: dt(o.created_at),
            status_text: statusOf(o.status).text,
            username: o.customer_username || '', // không thêm @ ở đầu để Excel khỏi hiểu là công thức
        }));
        const csv = toCsv(data, [
            { key: 'id', label: 'Mã đơn' },
            { key: 'created', label: 'Thời gian' },
            { key: 'user_id', label: 'ID khách' },
            { key: 'customer_name', label: 'Tên khách' },
            { key: 'username', label: 'Username' },
            { key: 'product_name', label: 'Sản phẩm' },
            { key: 'quantity', label: 'Số lượng' },
            { key: 'total_price', label: 'Tiền (đ)' },
            { key: 'status_text', label: 'Trạng thái' },
            { key: 'channel_text', label: 'Kênh thanh toán' },
            { key: 'usdt_txid', label: 'TX hash USDT' },
            { key: 'payment_code', label: 'Mã chuyển khoản' },
            { key: 'handled_by_name', label: 'Người xử lý' },
        ]);
        audit.log(req.user, 'xuat-csv-don', { status: f.status, rows: rows.length });
        const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="don-hang-${day}.csv"`);
        res.send(csv);
    }));

    app.get('/orders/:id', wrap(async (req, res) => {
        const order = load(req, res);
        if (!order) return;
        res.render('order', {
            title: 'Đơn #' + order.id, order, flash: MESSAGES[req.query.msg] || null,
            held: require('../../services/walletService').heldFor(order.id),
            isOwner: req.user.role === 'owner',
        });
    }));

    // Xác nhận & giao hàng — dùng đúng chức năng giao hàng của bot
    app.post('/orders/:id/claim', wrap(async (req,res) => {
        const order = load(req,res,{ forAction:true });
        if (!order) return;
        back(res,order.id,orderService.claimPaid(order.id,req.user) ? 'claimed' : 'unavailable');
    }));

    app.post('/orders/:id/confirm', wrap(async (req, res) => {
        const order = load(req, res, { forAction: true });
        if (!order) return;
        const result = await deliverOrder(getBot(req), order.id, { manual: true });
        if (!result.success) {
            const msg = /Không đủ hàng/.test(result.error) ? 'nostock' : /đã được xử lý/.test(result.error) ? 'handled' : 'failed';
            return back(res, order.id, msg);
        }
        orderService.setHandledBy(order.id, req.user.id);
        audit.log(req.user, 'xac-nhan-don', { order_id: order.id, sent: result.sent });
        back(res, order.id, result.sent === false ? 'unsent' : 'delivered');
    }));

    app.post('/orders/:id/supplier-rejected', requireRole('owner'), wrap(async (req,res) => {
        const order=load(req,res,{forAction:true});
        if (!order) return;
        const changed=require('../../database').prepare("UPDATE orders SET supplier_status='failed',supplier_tries=COALESCE(supplier_tries,0)+1,supplier_error='Chủ shop đối soát: nguồn xác nhận chưa mua, không trừ tiền' WHERE id=? AND status='paid' AND supplier_status='unknown'").run(order.id).changes;
        if (changed) audit.log(req.user,'doi-soat-nguon-chua-mua',{order_id:order.id,source:order.source_supplier_id});
        back(res,order.id,changed ? 'claimed' : 'unavailable');
    }));

    // Hàng nguồn sỉ: thử mua lại bên nguồn (sau khi nạp tiền / nguồn có hàng lại)
    app.post('/orders/:id/supplier-retry', requireRole('owner'), wrap(async (req, res) => {
        const order = load(req, res, { forAction: true });
        if (!order) return;
        const r = await deliverOrder(getBot(req), order.id, { manual: true });
        audit.log(req.user, 'thu-lai-nguon-si', { order_id: order.id, ok: !!r.success });
        back(res, order.id, r.success ? 'supplier_ok' : 'supplier_fail');
    }));

    // Đơn đã trả tiền nhưng hết hàng: chủ shop hủy và hoàn tiền vào ví khách (một lần)
    app.post('/orders/:id/refund', requireRole('owner'), wrap(async (req, res) => {
        const order = load(req, res, { forAction: true });
        if (!order) return;
        const r = await require('../../services/walletService').refundOrder(getBot(req), order.id, req.user);
        back(res, order.id, r.ok ? 'refunded' : 'notpaid');
    }));

    app.post('/orders/:id/cancel', wrap(async (req, res) => {
        const order = load(req, res, { forAction: true });
        if (!order) return;
        if (!['pending', 'expired'].includes(order.status)) return back(res, order.id, 'notpending');
        orderService.cancel(order.id);
        orderService.setHandledBy(order.id, req.user.id);
        audit.log(req.user, 'huy-don', { order_id: order.id });
        try {
            const i18n = require('../../i18n');
            await getBot(req).telegram.sendMessage(order.user_id, i18n.t(i18n.langOf(order.user_id), 'order_cancelled_by_shop_id', { id: order.id }));
        } catch (e) { /* khách có thể đã chặn bot */ }
        back(res, order.id, 'cancelled');
    }));

    app.post('/orders/:id/resend', wrap(async (req, res) => {
        const order = load(req, res);
        if (!order) return;
        if (order.status !== 'delivered') return back(res, order.id, 'notdelivered');
        const accounts = productService.getOrderAccounts(order.id);
        if (!accounts.length) return back(res, order.id, 'noaccounts');
        const sent = await sendDelivery(getBot(req), order, accounts);
        orderService.markDeliverySent(order.id, sent.ok);
        audit.log(req.user, 'gui-lai-hang', { order_id: order.id, ok: sent.ok });
        back(res, order.id, sent.ok ? 'resent' : 'resendfail');
    }));
}

// Giới hạn xuất CSV (đổi được trong test)
registerOrders.limits = { EXPORT_MAX: 50000 };
module.exports = registerOrders;
