const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// Tạo thư mục của đúng database đã chọn, kể cả khi dữ liệu nằm ngoài mã nguồn.
const dbPath = path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'shop.db'));
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS bot_start_events (
    chat_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    occurred_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_bot_start_time ON bot_start_events(occurred_at);

  CREATE TABLE IF NOT EXISTS users (
    telegram_id INTEGER PRIMARY KEY,
    username TEXT,
    full_name TEXT,
    balance INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    emoji TEXT DEFAULT '📦',
    sort_order INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER,
    name TEXT NOT NULL,
    price INTEGER NOT NULL,
    description TEXT,
    emoji TEXT DEFAULT '📦',
    promotion TEXT,
    contact_only INTEGER DEFAULT 0,
    contact_url TEXT,
    sheet_stock INTEGER DEFAULT 0,
    is_active INTEGER DEFAULT 1,
    FOREIGN KEY (category_id) REFERENCES categories(id)
  );

  CREATE TABLE IF NOT EXISTS stock (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    data TEXT NOT NULL,
    is_sold INTEGER DEFAULT 0,
    sold_to INTEGER,
    sold_at DATETIME,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    total_price INTEGER NOT NULL,
    payment_code TEXT UNIQUE,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    paid_at DATETIME,
    delivered_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(telegram_id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS processed_emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT UNIQUE NOT NULL,
    result TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Safe migrations for existing databases
try { db.exec('ALTER TABLE products ADD COLUMN guide TEXT'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN contact_url TEXT'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN sheet_stock INTEGER DEFAULT 0'); } catch (e) { /* already exists */ }

// Liên kết hàng đã bán với đơn hàng (để giao lại bằng /resend)
try {
  db.exec('ALTER TABLE stock ADD COLUMN order_id INTEGER');
  // Đơn cũ: gắn hàng đã bán vào đơn theo (khách, sản phẩm, thời điểm giao)
  db.exec(`
    UPDATE stock SET order_id = (
      SELECT o.id FROM orders o
      WHERE o.user_id = stock.sold_to AND o.product_id = stock.product_id
        AND o.status = 'delivered' AND o.delivered_at = stock.sold_at
      LIMIT 1)
    WHERE is_sold = 1 AND order_id IS NULL
  `);
} catch (e) { /* already exists */ }

// Đã gửi tin giao hàng cho khách thành công chưa (1 = rồi)
try {
  db.exec('ALTER TABLE orders ADD COLUMN delivery_sent INTEGER DEFAULT 0');
  db.exec("UPDATE orders SET delivery_sent = 1 WHERE status = 'delivered'"); // đơn cũ coi như đã gửi
} catch (e) { /* already exists */ }

// ── CMS: tài khoản đăng nhập, phiên, nhật ký, cài đặt, giao dịch thanh toán ──
db.exec(`
  CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'staff',
    name TEXT,
    telegram_id INTEGER,
    active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_by INTEGER
  );

  CREATE TABLE IF NOT EXISTS cms_sessions (
    token TEXT PRIMARY KEY,
    staff_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at DATETIME DEFAULT CURRENT_TIMESTAMP,
    staff_id INTEGER,
    username TEXT,
    action TEXT NOT NULL,
    detail TEXT
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS payment_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT UNIQUE,
    code TEXT,
    amount INTEGER,
    result TEXT,
    order_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);
// Khởi tạo cả khi bộ đọc USDT chạy trước CMS, kể cả với bảng cũ.
db.transaction(() => {
  const existing = new Set(db.pragma('table_info(payment_transactions)').map(column => column.name));
  for (const [name, type] of Object.entries({ note: 'TEXT', credited_user: 'INTEGER', resolved_at: 'DATETIME', resolved_by: 'INTEGER' })) {
    if (!existing.has(name)) db.exec(`ALTER TABLE payment_transactions ADD COLUMN ${name} ${type}`);
  }
})();
try { db.exec("ALTER TABLE products ADD COLUMN type TEXT DEFAULT 'Account'"); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE orders ADD COLUMN handled_by INTEGER'); } catch (e) { /* already exists */ }

// Ghi thời điểm hủy/hết hạn cho bộ lọc lịch sử. Đơn cũ dùng ngày tạo khi thiếu mốc này.
if (!db.pragma('table_info(orders)').some(column => column.name === 'closed_status_at')) {
  db.exec('ALTER TABLE orders ADD COLUMN closed_status_at DATETIME');
}
db.exec(`CREATE TRIGGER IF NOT EXISTS orders_closed_status_time AFTER UPDATE OF status ON orders
  WHEN NEW.status IN ('cancelled','expired') AND NEW.status IS NOT OLD.status
  BEGIN UPDATE orders SET closed_status_at=CURRENT_TIMESTAMP WHERE id=NEW.id; END`);

// ── Bảo hành: khách gửi yêu cầu, người trong shop duyệt đổi hoặc từ chối ──
db.exec(`
  CREATE TABLE IF NOT EXISTS warranty_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    replaced_count INTEGER NOT NULL DEFAULT 0,
    staff_id INTEGER,
    response TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    resolved_at DATETIME
  );
`);
try { db.exec('ALTER TABLE products ADD COLUMN warranty_days INTEGER DEFAULT 0'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN warranty_max INTEGER DEFAULT 1'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE stock ADD COLUMN claim_id INTEGER'); } catch (e) { /* already exists */ }

// ── Ví khách: sổ cái (mỗi dòng ghi số dư sau giao dịch) + lệnh nạp tiền ──
db.exec(`
  CREATE TABLE IF NOT EXISTS wallet_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    type TEXT NOT NULL,
    ref TEXT,
    balance_after INTEGER NOT NULL,
    note TEXT,
    staff_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_ref ON wallet_transactions(ref) WHERE ref IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_wallet_user ON wallet_transactions(user_id);

  CREATE TABLE IF NOT EXISTS topups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount_requested INTEGER NOT NULL,
    code TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    amount_received INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    paid_at DATETIME
  );
`);

// ── Ngôn ngữ: khách chọn Tiếng Việt / 中文; sản phẩm có thể có tên + hướng dẫn tiếng Trung ──
try { db.exec('ALTER TABLE users ADD COLUMN language TEXT'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN name_zh TEXT'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN guide_zh TEXT'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE categories ADD COLUMN name_zh TEXT'); } catch (e) { /* already exists */ }
// Dịch tự động: *_zh_src = câu tiếng Việt đã dịch (NULL = chủ shop tự gõ bản tiếng Trung)
for (const sql of [
  'ALTER TABLE products ADD COLUMN name_zh_src TEXT',
  'ALTER TABLE products ADD COLUMN guide_zh_src TEXT',
  'ALTER TABLE products ADD COLUMN promotion_zh TEXT',
  'ALTER TABLE products ADD COLUMN promotion_zh_src TEXT',
  'ALTER TABLE products ADD COLUMN description_zh TEXT', // mô tả ngắn tiếng Trung (khách 中文 thấy khi bấm vào sản phẩm)
  'ALTER TABLE products ADD COLUMN description_zh_src TEXT',
  'ALTER TABLE categories ADD COLUMN name_zh_src TEXT',
]) {
  try { db.exec(sql); } catch (e) { /* already exists */ }
}

// Giá vốn & lợi nhuận: giá vốn mỗi sản phẩm; "chụp" giá vốn vào đơn / phiếu bảo hành lúc lấy hàng khỏi kho
try { db.exec('ALTER TABLE products ADD COLUMN cost_price INTEGER'); } catch (e) { /* already exists */ }
try { db.exec("ALTER TABLE products ADD COLUMN source_price_mode TEXT NOT NULL DEFAULT 'auto'"); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN price_usdt_zh INTEGER'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN display_name TEXT'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE products ADD COLUMN display_name_zh TEXT'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE orders ADD COLUMN unit_cost INTEGER'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE warranty_claims ADD COLUMN unit_cost INTEGER'); } catch (e) { /* already exists */ }
// Lô hàng tự nhập: mỗi lần thêm hàng là 1 lô, có giá nhập riêng; mỗi tài khoản nhớ giá nhập của nó
db.exec(`
  CREATE TABLE IF NOT EXISTS stock_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    cost INTEGER,
    added INTEGER NOT NULL DEFAULT 0,
    staff_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_stock_batches_product ON stock_batches(product_id);
`);
// Nút tùy chỉnh trên menu bot (chủ shop tạo): 'info' = bấm hiện nội dung, 'link' = mở đường link
db.exec(`
  CREATE TABLE IF NOT EXISTS menu_buttons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL,
    label_zh TEXT,
    label_zh_src TEXT,
    kind TEXT NOT NULL DEFAULT 'info',
    content TEXT,
    content_zh TEXT,
    content_zh_src TEXT,
    url TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);
// Người hỗ trợ (nhiều người): mỗi người có Telegram và/hoặc Zalo, ghi chú (vd "Hỗ trợ 8h–22h")
db.exec(`
  CREATE TABLE IF NOT EXISTS support_contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    telegram TEXT,
    zalo TEXT,
    note TEXT,
    note_zh TEXT,
    note_zh_src TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);
// Ảnh sản phẩm (lưu trong database để bản sao lưu có luôn ảnh); tg_file_id = mã ảnh Telegram đã gửi, gửi lại không phải tải lên
db.exec(`
  CREATE TABLE IF NOT EXISTS product_images (
    product_id INTEGER PRIMARY KEY,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    tg_file_id TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);
try { db.exec('ALTER TABLE stock ADD COLUMN cost INTEGER'); } catch (e) { /* already exists */ }
try { db.exec('ALTER TABLE stock ADD COLUMN batch_id INTEGER'); } catch (e) { /* already exists */ }

// Ví: giao dịch gắn với đơn nào (để trừ lại tiền chuyển thiếu khi đơn được giao tay, hoàn tiền đơn)
try { db.exec('ALTER TABLE wallet_transactions ADD COLUMN order_id INTEGER'); } catch (e) { /* already exists */ }
// Bảo hành: số tiền đã hoàn vào ví (khi không có hàng để đổi)
try { db.exec('ALTER TABLE warranty_claims ADD COLUMN refund_amount INTEGER'); } catch (e) { /* already exists */ }

// ── Nguồn hàng sỉ qua API (xem src/services/supplierService.js) ──
db.exec(`
  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key TEXT,
    config TEXT NOT NULL,
    markup_type TEXT NOT NULL DEFAULT 'percent',
    markup_value INTEGER NOT NULL DEFAULT 20,
    active INTEGER NOT NULL DEFAULT 1,
    balance INTEGER,
    last_sync_at DATETIME,
    last_error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS supplier_items (
    supplier_id INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    name TEXT,
    price INTEGER,
    stock INTEGER,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (supplier_id, item_id)
  );
  -- Nguồn DỰ PHÒNG của một sản phẩm (nguồn chính nằm ở products.supplier_id / supplier_item_id):
  -- bot mua ở nguồn rẻ nhất còn hàng, nguồn này lỗi thì chuyển nguồn khác
  CREATE TABLE IF NOT EXISTS product_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (product_id, supplier_id, item_id)
  );
`);
for (const sql of [
    'ALTER TABLE products ADD COLUMN supplier_id INTEGER',
    'ALTER TABLE products ADD COLUMN supplier_item_id TEXT',
    'ALTER TABLE products ADD COLUMN markup_type TEXT',
    'ALTER TABLE products ADD COLUMN markup_value INTEGER',
    'ALTER TABLE products ADD COLUMN supplier_price INTEGER',
    'ALTER TABLE products ADD COLUMN supplier_stock INTEGER',
    'ALTER TABLE products ADD COLUMN supplier_synced_at DATETIME',
    'ALTER TABLE orders ADD COLUMN supplier_status TEXT',
    'ALTER TABLE orders ADD COLUMN supplier_order_id TEXT',
    'ALTER TABLE orders ADD COLUMN supplier_error TEXT',
    'ALTER TABLE orders ADD COLUMN supplier_tries INTEGER DEFAULT 0', // số lần nguồn chắc chắn từ chối → đổi mã chống trùng khi thử lại
    'ALTER TABLE orders ADD COLUMN source_supplier_id INTEGER', // nguồn thực sự đã mua (sản phẩm có nhiều nguồn)
    'ALTER TABLE orders ADD COLUMN source_item_id TEXT',
    'ALTER TABLE orders ADD COLUMN supplier_attempt_at INTEGER',
]) {
    try { db.exec(sql); } catch (e) { /* already exists */ }
}

// ── Thanh toán USDT (TRC20) cho khách 中文 ──
for (const sql of [
    'ALTER TABLE orders ADD COLUMN pay_method TEXT',
    'ALTER TABLE orders ADD COLUMN usdt_amount INTEGER',
    'ALTER TABLE orders ADD COLUMN usdt_txid TEXT',
    'ALTER TABLE orders ADD COLUMN usdt_submitted_txid TEXT',
    'ALTER TABLE orders ADD COLUMN preorder INTEGER DEFAULT 0', // đơn đặt trước khi hết hàng (trả bằng ví)
]) {
    try { db.exec(sql); } catch (e) { /* already exists */ }
}
db.exec(`
  CREATE TABLE IF NOT EXISTS usdt_seen (
    txid TEXT PRIMARY KEY,
    amount INTEGER,
    from_addr TEXT,
    order_id INTEGER,
    result TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);
try { db.exec('ALTER TABLE usdt_seen ADD COLUMN block_ts INTEGER'); } catch (e) { /* already exists */ }

db.exec(`
  CREATE TABLE IF NOT EXISTS usdt_topups (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, vnd INTEGER NOT NULL, micro INTEGER NOT NULL,
    address TEXT NOT NULL, opened INTEGER NOT NULL, expires INTEGER NOT NULL, txid TEXT, credited INTEGER DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_usdt_topup_match ON usdt_topups(address,micro,opened);
`);

 // Lưu khoảng thời gian đơn thực sự chờ USDT để đối chiếu cả khi bot đọc ví muộn.
db.transaction(() => {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='usdt_waits'").get()) return;
  db.exec(`
    CREATE TABLE usdt_waits (order_id INTEGER NOT NULL, amount INTEGER NOT NULL, opened INTEGER NOT NULL, closed INTEGER);
    CREATE INDEX usdt_wait_amount ON usdt_waits(amount, opened);
    CREATE INDEX usdt_wait_open ON usdt_waits(order_id) WHERE closed IS NULL;
    INSERT INTO usdt_waits
      SELECT id, usdt_amount, unixepoch(created_at)*1000,
        CASE WHEN pay_method='usdt' AND status='pending' AND usdt_txid IS NULL THEN NULL
             ELSE CAST(unixepoch('subsec')*1000 AS INTEGER) END
      FROM orders WHERE usdt_amount IS NOT NULL;
    CREATE TRIGGER usdt_wait_change AFTER UPDATE OF status, pay_method, usdt_amount, usdt_txid ON orders
    WHEN OLD.status IS NOT NEW.status OR OLD.pay_method IS NOT NEW.pay_method
      OR OLD.usdt_amount IS NOT NEW.usdt_amount OR OLD.usdt_txid IS NOT NEW.usdt_txid
    BEGIN
      UPDATE usdt_waits SET closed=CAST(unixepoch('subsec')*1000 AS INTEGER)
        WHERE order_id=NEW.id AND closed IS NULL;
      INSERT INTO usdt_waits SELECT NEW.id, NEW.usdt_amount, CAST(unixepoch('subsec')*1000 AS INTEGER), NULL
        WHERE NEW.status='pending' AND NEW.pay_method='usdt' AND NEW.usdt_amount IS NOT NULL AND NEW.usdt_txid IS NULL;
    END;
  `);
})();

// Báo sắp hết hàng: mức đã báo (0 = bình thường, 1 = đã báo sắp hết, 2 = đã báo hết)
try { db.exec('ALTER TABLE products ADD COLUMN stock_alert_level INTEGER DEFAULT 0'); } catch (e) { /* already exists */ }

// Dữ liệu mẫu (sản phẩm ChatGPT/Capcut của repo gốc): chỉ tạo khi chạy test hoặc khi đặt SEED_SAMPLE=1.
// Shop mới cài thật bắt đầu với danh sách sản phẩm TRỐNG.
const wantSample = process.env.SEED_SAMPLE === '1' || (process.env.SEED_SAMPLE !== '0' && !!process.env.NODE_TEST_CONTEXT);
const catCount = db.prepare('SELECT COUNT(*) as c FROM categories').get();
if (catCount.c === 0 && wantSample) {
  console.log('📦 Seeding initial data...');

  // Insert categories
  const insertCat = db.prepare('INSERT INTO categories (name, emoji, sort_order) VALUES (?, ?, ?)');
  insertCat.run('ChatGPT', '🤖', 1);
  insertCat.run('Capcut', '🎬', 2);
  insertCat.run('Dịch vụ nâng cấp', '⚡', 3);

  // Insert products
  const insertProd = db.prepare(`
    INSERT INTO products (category_id, name, price, emoji, promotion, contact_only)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  // ChatGPT category (id=1)
  insertProd.run(1, 'ChatGPT Plus 1 tháng bhf', 8000, '📦', '🎁 Mua 10 tặng 2', 0);
  insertProd.run(1, 'ChatGPT Business (5 slot) bhf', 20000, '📦', null, 0);
  insertProd.run(1, 'ChatGPT Plus 1thang full hotmail bhf', 8000, '📦', '🎁 Mua 10 tặng 2', 0);
  insertProd.run(1, 'CHAT GPT GO 1 năm ( KBH )', 55000, '📦', null, 0);
  insertProd.run(1, 'Nâng chính chủ ChatGPT Plus 1 tháng', 15000, '📦', null, 1);
  insertProd.run(1, 'Gia Hạn ChatGPT Plus 1 tháng', 60000, '📦', null, 1);
  insertProd.run(1, 'CDK GPT Plus 12 tháng', 650000, '📦', null, 1);

  // Capcut category (id=2)
  insertProd.run(2, 'Capcut Pro Team 35D bhf', 12000, '📦', null, 0);

  console.log('✅ Seed data created!');
}

module.exports = db;
