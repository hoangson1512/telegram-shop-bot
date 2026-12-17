const db = require('../database');
const productService = require('./productService');

const settings = require('./settingsService');
const visibleHistorySql = "(o.status NOT IN ('cancelled','expired') OR COALESCE(o.closed_status_at,o.created_at) >= datetime('now', ?))";
function historyDays() {
  const days = Number(settings.get('order_history_days', '30'));
  return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : 30;
}
const historyWindow = () => `-${historyDays()} days`;

// Ưu tiên chứng từ nhận tiền; đơn chưa có chứng từ dùng phương thức trên phiếu.
const channelSql = `CASE WHEN o.usdt_txid IS NOT NULL THEN 'usdt'
  WHEN o.preorder=1 OR EXISTS(SELECT 1 FROM wallet_transactions w WHERE w.order_id=o.id AND w.type='purchase') THEN 'wallet'
  WHEN EXISTS(SELECT 1 FROM payment_transactions t WHERE t.order_id=o.id AND t.code <> 'USDT'
    AND t.result IN ('delivered','delivered_send_failed','paid_no_stock')) THEN 'bank'
  ELSE COALESCE(o.pay_method,'bank') END`;
const channelLabels = { bank: 'Ngân hàng VN', usdt: 'USDT (TRC20)', wallet: 'Số dư ví' };

const taskFilters = {
  waiting: { label:'Đã trả tiền, chờ giao', sql:"o.status='paid' AND COALESCE(o.supplier_status,'') NOT IN ('partial','unknown','buying')" },
  partial: { label:'Nguồn giao thiếu', sql:"o.status='paid' AND o.supplier_status='partial'" },
  review: { label:'Nguồn cần đối soát / đang mua', sql:"o.status='paid' AND o.supplier_status IN ('unknown','buying')" },
  unsent: { label:'Đã giao, chưa gửi được hàng', sql:"o.status='delivered' AND COALESCE(o.delivery_sent,0)=0" },
};
const orderService = {
  taskFilters,
  workQueue(staffId=null) {
    return Object.entries(taskFilters).map(([key,filter])=>({key,label:filter.label,count:this.search({task:key,staffId,pageSize:1}).total,href:'/orders?task='+key}));
  },
  channelLabels,
  visibleHistorySql, historyWindow, historyDays,
  /**
   * Create a new order
   */
  create(userId, productId, quantity, totalPrice, paymentCode, pricing = null) {
    const quote = pricing ? productService.quote(productService.getById(productId), quantity, pricing.lang) : null;
    if (quote) totalPrice = quote.total;
    const result = db.prepare(`
      INSERT INTO orders (user_id, product_id, quantity, total_price, payment_code, status, usdt_amount)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)
    `).run(userId, productId, quantity, totalPrice, paymentCode, quote ? quote.micro : null);

    return this.getById(result.lastInsertRowid);
  },

  /**
   * Get order by ID
   */
  getById(id) {
    return db.prepare(`
      SELECT o.*, p.name as product_name, p.name_zh as product_name_zh
      FROM orders o
      JOIN products p ON o.product_id = p.id
      WHERE o.id = ?
    `).get(id);
  },

  /**
   * Get order by payment code
   */
  getByPaymentCode(code) {
    return db.prepare(`
      SELECT o.*, p.name as product_name, p.name_zh as product_name_zh
      FROM orders o
      JOIN products p ON o.product_id = p.id
      WHERE o.payment_code = ?
    `).get(code);
  },

  /**
   * Get user's pending orders
   */
  getPendingByUser(userId) {
    return db.prepare(`
      SELECT o.*, p.name as product_name, p.name_zh as product_name_zh
      FROM orders o
      JOIN products p ON o.product_id = p.id
      WHERE o.user_id = ? AND o.status = 'pending'
      ORDER BY o.created_at DESC
    `).all(userId);
  },

  /**
   * Get user's recent orders
   */
  /** Đơn đã trả tiền nhưng chưa có hàng của một sản phẩm, ai trả trước đứng trước. */
  paidWaiting(productId) {
    return db.prepare("SELECT * FROM orders WHERE product_id = ? AND status = 'paid' ORDER BY paid_at, id").all(productId);
  },

  getRecentByUser(userId, limit = 5) {
    return db.prepare(`
      SELECT o.*, p.name as product_name, p.name_zh as product_name_zh
      FROM orders o
      JOIN products p ON o.product_id = p.id
      WHERE o.user_id = ? AND ${visibleHistorySql}
      ORDER BY o.created_at DESC
      LIMIT ?
    `).all(userId, historyWindow(), limit);
  },

  /**
   * Confirm payment and deliver products
   * Returns { success, accounts, error }
   */
  confirmAndDeliver(orderId) {
    const order = this.getById(orderId);
    if (!order) return { success: false, error: 'Đơn hàng không tồn tại' };
    // 'paid' = khách đã trả tiền nhưng lúc đó hết hàng → nhập hàng xong phải giao được
    if (!['pending', 'expired', 'paid'].includes(order.status)) return { success: false, error: 'Đơn hàng đã được xử lý' };

    // Trừ kho + cập nhật đơn trong MỘT giao dịch: lỗi giữa chừng thì không mất hàng / không giao đôi
    let result;
    db.transaction(() => {
      const stock = productService.getAvailableStock(order.product_id, order.quantity);
      if (stock.length < order.quantity) {
        result = { success: false, error: `Không đủ hàng. Chỉ còn ${stock.length} sản phẩm.` };
        return;
      }

      productService.markSold(stock.map((s) => s.id), order.user_id, orderId);

      // unit_cost: giá vốn lúc bán = giá nhập của đúng lô các tài khoản này (không có thì giá vốn chung);
      // đổi giá vốn sau này không làm sai lãi của đơn cũ
      db.prepare(`
        UPDATE orders SET status = 'delivered', paid_at = CURRENT_TIMESTAMP, delivered_at = CURRENT_TIMESTAMP, unit_cost = ?
        WHERE id = ?
      `).run(productService.unitCostOf(stock, order.product_id), orderId);

      result = { success: true, accounts: stock.map((s) => s.data), order };
    })();

    return result;
  },

  /**
   * Ghi nhận đã gửi (hoặc chưa gửi được) tin giao hàng cho khách
   */
  markDeliverySent(orderId, sent) {
    db.prepare('UPDATE orders SET delivery_sent = ? WHERE id = ?').run(sent ? 1 : 0, orderId);
  },

  /**
   * Mark order as paid (waiting for admin to provide account info)
   */
  markPaid(orderId) {
    const order = this.getById(orderId);
    if (!order) return { success: false, error: 'Đơn hàng không tồn tại' };
    if (!['pending', 'expired'].includes(order.status)) return { success: false, error: 'Đơn hàng đã được xử lý' };

    db.prepare(`
      UPDATE orders SET status = 'paid', paid_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(orderId);

    return { success: true, order };
  },

  /**
   * Manual deliver: admin provides account data as text
   */
  manualDeliver(orderId, accounts) {
    return db.transaction(() => {
      const order = this.getById(orderId);
      if (!order || order.status !== 'paid' || ['buying','unknown','partial','bought'].includes(order.supplier_status)) {
        return {success:false,error:'Đơn đã xử lý hoặc đang chờ đối soát nguồn; không thể giao tay.'};
      }
      if (!Array.isArray(accounts) || accounts.length !== order.quantity || accounts.some(x => typeof x !== 'string' || !x.trim())) {
        return {success:false,error:'Cần nhập đúng ' + order.quantity + ' tài khoản, mỗi tài khoản một dòng.'};
      }
      if (db.prepare('SELECT 1 FROM stock WHERE order_id=?').get(orderId)) return {success:false,error:'Đơn đã có hàng được lưu; hãy kiểm tra trước khi giao.'};
      const changed = db.prepare("UPDATE orders SET status='delivered',delivered_at=CURRENT_TIMESTAMP WHERE id=? AND status='paid'").run(orderId).changes;
      if (!changed) return {success:false,error:'Đơn đã được xử lý.'};
      const insert=db.prepare('INSERT INTO stock(product_id,data,is_sold,sold_to,sold_at,order_id) VALUES(?,?,1,?,CURRENT_TIMESTAMP,?)');
      for (const account of accounts) insert.run(order.product_id,account.trim(),order.user_id,orderId);
      db.prepare('UPDATE products SET sheet_stock=MAX(COALESCE(sheet_stock,0)-?,0) WHERE id=?').run(order.quantity,order.product_id);
      return {success:true,order:this.getById(orderId)};
    })();
  },

  // ─────────────────────────── Dành cho CMS ───────────────────────────

  /**
   * Tìm đơn cho CMS. staffId: nhân viên chỉ thấy đơn cần xử lý (chờ/hết hạn/đã trả tiền) và đơn mình đã xử lý.
   * q: mã đơn, ID khách (số), mã chuyển khoản, @username hoặc tên.
   */
  search({ status = 'all', q = '', page = 1, pageSize = 25, staffId = null, includeHidden = false, channel = null, task = null } = {}) {
    const where = includeHidden ? [] : [visibleHistorySql];
    const params = includeHidden ? [] : [historyWindow()];
    if (Object.hasOwn(taskFilters,task)) where.push('('+taskFilters[task].sql+')');
    if (Object.hasOwn(channelLabels, channel)) { where.push(`(${channelSql}) = ?`); params.push(channel); }
    if (status && status !== 'all') { where.push('o.status = ?'); params.push(status); }
    if (staffId) { where.push("(o.status IN ('pending', 'expired', 'paid') OR o.handled_by = ?)"); params.push(staffId); }
    const s = String(q || '').trim().replace(/^[#@]/, '');
    if (s) {
      if (/^\d+$/.test(s)) {
        where.push('(o.id = ? OR o.user_id = ?)');
        params.push(Number(s), Number(s));
      } else {
        const like = '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
        where.push("(o.payment_code = ? OR u.username = ? OR u.full_name LIKE ? ESCAPE '\\')");
        params.push(s.toUpperCase(), s, like);
      }
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 50000);
    const pg = Math.max(parseInt(page, 10) || 1, 1);
    const from = `
      FROM orders o
      LEFT JOIN products p ON p.id = o.product_id
      LEFT JOIN users u ON u.telegram_id = o.user_id
      LEFT JOIN staff st ON st.id = o.handled_by
      ${whereSql}`;
    const total = db.prepare(`SELECT COUNT(*) AS c ${from}`).get(...params).c;
    const rows = db.prepare(`
      SELECT o.*, ${channelSql} AS channel, COALESCE(p.name, 'SP #' || o.product_id) AS product_name,
        u.full_name AS customer_name, u.username AS customer_username,
        COALESCE(st.name, st.username) AS handled_by_name
      ${from}
      ORDER BY o.id DESC LIMIT ? OFFSET ?
    `).all(...params, size, (pg - 1) * size);
    return { rows, total, page: pg, pageSize: size };
  },

  /** Một đơn kèm tên sản phẩm, khách, người xử lý. */
  getForCms(id) {
    return db.prepare(`
      SELECT o.*, ${channelSql} AS channel, COALESCE(p.name, 'SP #' || o.product_id) AS product_name,
        u.full_name AS customer_name, u.username AS customer_username,
        COALESCE(st.name, st.username) AS handled_by_name
      FROM orders o
      LEFT JOIN products p ON p.id = o.product_id
      LEFT JOIN users u ON u.telegram_id = o.user_id
      LEFT JOIN staff st ON st.id = o.handled_by
      WHERE o.id = ?
    `).get(id);
  },

  claimPaid(orderId, actor) {
    return db.transaction(() => {
      const won = db.prepare("UPDATE orders SET handled_by=? WHERE id=? AND status='paid' AND handled_by IS NULL")
        .run(actor.id, orderId).changes;
      if (won) require('./auditService').log(actor, 'nhan-xu-ly-don', { order_id: orderId });
      return !!won;
    })();
  },

  setHandledBy(orderId, staffId) {
    db.prepare('UPDATE orders SET handled_by = ? WHERE id = ?').run(staffId, orderId);
  },

  /**
   * Chống spam đơn (giới hạn rộng vì khách hay bấm nhầm)
   */
  countPendingByUser(userId) {
    return db.prepare("SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND status = 'pending'").get(userId).c;
  },

  countCreatedByUserSince(userId, minutes) {
    return db.prepare("SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND created_at >= datetime('now', ?)")
      .get(userId, `-${Math.floor(minutes)} minutes`).c;
  },

  /**
   * Đơn đang chờ GIỐNG HỆT (cùng khách, sản phẩm, số lượng) để dùng lại khi khách bấm lại/bấm nhầm
   */
  findReusablePending(userId, productId, quantity) {
    return db.prepare(`
      SELECT * FROM orders
      WHERE user_id = ? AND product_id = ? AND quantity = ? AND status = 'pending'
      ORDER BY id DESC LIMIT 1
    `).get(userId, productId, quantity);
  },

  /**
   * Khách tự hủy tất cả đơn đang chờ của mình. Trả về số đơn đã hủy.
   */
  cancelAllPendingByUser(userId) {
    return db.prepare("UPDATE orders SET status = 'cancelled' WHERE user_id = ? AND status = 'pending'").run(userId).changes;
  },

  /**
   * Chuyển các đơn chờ quá hạn sang 'expired'. Trả về danh sách đơn vừa hết hạn.
   * Đơn hết hạn KHÔNG bị mất: nếu khách vẫn chuyển khoản, bot vẫn giao hàng.
   */
  expireOld(minutes) {
    const cutoff = `-${Math.max(1, Math.floor(minutes))} minutes`;
    const rows = db.prepare(`
      SELECT o.id, o.user_id, o.created_at, p.name as product_name
      FROM orders o JOIN products p ON o.product_id = p.id
      WHERE o.status = 'pending' AND o.created_at < datetime('now', ?)
    `).all(cutoff);
    if (rows.length > 0) {
      db.prepare("UPDATE orders SET status = 'expired' WHERE status = 'pending' AND created_at < datetime('now', ?)").run(cutoff);
    }
    return rows;
  },

  /**
   * Cancel order
   */
  cancel(orderId) {
    db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status IN ('pending', 'expired')").run(orderId);
  },

  /**
   * Get all pending orders (for admin)
   */
  getAllPending() {
    return db.prepare(`
      SELECT o.*, p.name as product_name, p.name_zh as product_name_zh, u.full_name as user_name
      FROM orders o
      JOIN products p ON o.product_id = p.id
      JOIN users u ON o.user_id = u.telegram_id
      WHERE o.status = 'pending'
      ORDER BY o.created_at ASC
    `).all();
  },

  /**
   * Get stats
   */
  getStats() {
    const totalOrders = db.prepare("SELECT COUNT(*) as c FROM orders WHERE status = 'delivered'").get().c;
    const totalRevenue = db.prepare("SELECT COALESCE(SUM(total_price), 0) as s FROM orders WHERE status = 'delivered'").get().s;
    const pendingOrders = db.prepare("SELECT COUNT(*) as c FROM orders WHERE status = 'pending'").get().c;
    const totalStock = db.prepare('SELECT COUNT(*) as c FROM stock WHERE is_sold = 0').get().c;
    const totalUsers = db.prepare('SELECT COUNT(*) as c FROM users').get().c;

    return { totalOrders, totalRevenue, pendingOrders, totalStock, totalUsers };
  },
};

module.exports = orderService;
