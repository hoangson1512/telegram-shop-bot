/**
 * Ngôn ngữ của khách trên bot: Tiếng Việt (vi, mặc định) và Tiếng Trung giản thể (zh).
 * - Khách chọn khi mở bot lần đầu (/start), đổi lại bằng nút "🌐" hoặc lệnh /lang. Lưu ở users.language.
 * - Chỉ dịch tin bot gửi KHÁCH. Tin cho admin/nhân viên và trang quản lý giữ tiếng Việt.
 * - Chữ do shop tự gõ (thông báo hàng loạt, lý do từ chối, tin nhắn riêng) gửi nguyên văn.
 */
const db = require('./database');

const LANGS = { vi: '🇻🇳 Tiếng Việt', zh: '🇨🇳 中文' };

const STATUS = {
    vi: {
        pending: '⏳ Đang chờ thanh toán',
        paid: '💵 Đã thanh toán',
        delivered: '✅ Đã giao hàng',
        expired: '⌛ Hết hạn thanh toán (nếu bạn đã chuyển khoản, hàng vẫn được giao tự động)',
        cancelled: '❌ Đã hủy',
        refunded: '💰 Đã hoàn tiền vào ví',
    },
    zh: {
        pending: '⏳ 等待付款',
        paid: '💵 已付款',
        delivered: '✅ 已发货',
        expired: '⌛ 付款已过期（如果您已转账，仍会自动发货）',
        cancelled: '❌ 已取消',
        refunded: '💰 已退款到钱包',
    },
};

const vi = {
    choose_lang: '🌐 Chọn ngôn ngữ / 请选择语言',
    btn_lang: '🌐 Đổi ngôn ngữ / 切换语言',
    lang_saved: '✅ Đã chọn Tiếng Việt.',
    error: '❌ Đã xảy ra lỗi. Vui lòng thử lại sau.',

    welcome: (v) =>
        `👋 Chào mừng <b>${v.name}</b> đến với <b>${v.shop}</b>!
` +
        `🛒 Chuyên cung cấp tài khoản Premium giá rẻ
` +
        `✅ Thanh toán tự động 24/7 — trả tiền xong nhận hàng ngay`,
    // Menu chính (nút bấm)
    home_balance: (v) => `💰 Số dư của bạn: <b>${v.bal}</b>`,
    home_choose: 'Chọn mục bên dưới 👇',
    home_kb_hint: (v) => `👋 Chào <b>${v.name}</b>!
⌨️ Menu nhanh luôn nằm ở thanh dưới cùng — bấm là đi, khỏi kéo lên tìm.`,
    btn_home_buy: '🛒 Mua hàng',
    btn_home_wallet: '💰 Ví của tôi',
    btn_home_topup: '💵 Nạp tiền',
    btn_home_orders: '🎁 Đơn hàng của tôi',
    btn_home_warranty: '🛡 Bảo hành',
    btn_home_support: '💬 Hỗ trợ',
    btn_home_lang: '🌐 Ngôn ngữ / 语言',
    btn_home_refresh: '🔄 Làm mới menu',
    btn_back_home: '🏠 Về menu',
    kb_buy: '🛒 Mua hàng',
    kb_wallet: '💰 Ví của tôi',
    kb_orders: '🎁 Đơn hàng',
    kb_topup: '💵 Nạp tiền',
    kb_menu: '🏠 Menu',
    kb_support: '💬 Hỗ trợ',
    btn_topup_custom: '✍️ Nhập số tiền khác',
    btn_check_balance: '💰 Kiểm tra số dư ví',
    btn_cancel_action: '❌ Hủy thao tác',
    topup_ask: (v) => `✍️ <b>NHẬP SỐ TIỀN</b>

Nhập số tiền muốn nạp, ví dụ: <code>150000</code>
<i>(từ ${v.min} đến ${v.max})</i>`,
    topup_ask_again: (v) => `❌ Số tiền chưa đúng. Nhập số từ ${v.min} đến ${v.max}, ví dụ: <code>150000</code>`,
    action_cancelled: '❌ Đã hủy thao tác.',
    home_topup: (v) => `💵 <b>Nạp tiền vào ví</b>

Chọn số tiền muốn nạp (tối thiểu ${v.min}), hoặc gõ <code>/nap số_tiền</code>, ví dụ <code>/nap 150000</code>.`,
    account_info: (v) =>
        `👤 <b>Thông tin tài khoản</b>\n\n` +
        `🆔 ID: <code>${v.id}</code>\n` +
        `👤 Tên: ${v.name}\n` +
        `💰 Số dư: <b>${v.balance}</b>\n` +
        `📅 Tham gia: ${v.created}\n\n` +
        `💡 Nạp tiền vào ví: /nap [số tiền], ví dụ /nap 50000`,
    my_id: (v) => `🆔 <b>Telegram ID của bạn:</b>\n<code>${v.id}</code>`,

    // Sản phẩm
    product_header: '👇 👇 👇  Chọn sản phẩm bạn muốn mua bên dưới:',
    choose_category: '👇 👇 👇  Chọn danh mục sản phẩm:',
    category_header: (v) => `${v.name}\n👇 Chọn sản phẩm bạn muốn mua:`,
    category_empty: (v) => `${v.name}\nDanh mục này tạm hết sản phẩm.`,
    category_other: '📦 Khác',
    btn_back_categories: '⬅️ Danh mục',
    no_products: '❌ Hiện tại không có sản phẩm nào.',
    refreshing: '🔄 Đang làm mới...',
    btn_hide_sold_out: 'Ẩn hàng hết',
    buy_amount_prompt: v => `Nhập số lượng muốn mua (số nguyên từ 1 đến ${v.max}).`,
    buy_amount_next: '➡️ Tiếp tục thanh toán',
    btn_custom_quantity: '✏️ Nhập số lượng khác',
    quantity_input_prompt: (v) => `Nhập số lượng muốn đặt trước (số nguyên từ 1 đến ${v.max}). Chưa trừ ví; bot sẽ hiện tổng tiền để bạn xác nhận.`,
    quantity_input_invalid: (v) => `Vui lòng nhập số nguyên từ 1 đến ${v.max}.`,
    btn_show_sold_out: 'Hiện hàng hết',
    btn_refresh: '🔄 Làm mới',
    label_contact: ' — 📬 Liên hệ',
    label_stock: (v) => ` (Còn: ${v.n})`,
    label_sold_out: '🔴 Hết hàng | ',
    select_quantity: (v) =>
        `📦 <b>${v.name}</b>\n` +
        (v.desc ? `📝 ${v.desc}\n` : '') +
        `💰 Giá: ${v.price}/cái\n` +
        `📊 Còn lại: ${v.stock} sản phẩm\n\n` +
        `Chọn số lượng muốn mua:`,
    contact_only: (v) =>
        `📦 <b>${v.name}</b>\n\n` +
        (v.desc ? `📝 ${v.desc}\n` : '') +
        `💰 Giá: ${v.price}\n` +
        (v.promo ? `📋 ${v.promo}\n` : '') +
        `Liên hệ mua ở phía dưới để mình nâng nha các tình yêu\n\n` +
        `💬 Sản phẩm này cần liên hệ trực tiếp để mua.\n` +
        `Bấm nút bên dưới để xem thông tin liên hệ.`,
    btn_contact_buy: '💬 Liên hệ mua',
    btn_zalo_hotline: '📱 Hotline Zalo 24/7',
    btn_back: '↩️ Quay lại',
    btn_cancel: '❌ Hủy',
    product_missing: '❌ Sản phẩm không tồn tại hoặc đã ngừng bán.',
    product_missing_short: '❌ Sản phẩm không tồn tại',
    no_stock: '❌ Rất tiếc, sản phẩm đã hết hàng. Vui lòng thử lại sau.',
    only_left: (v) => `❌ Chỉ còn ${v.n} sản phẩm`,

    // Đặt hàng và thanh toán
    choose_bank: (v) =>
        `📦 <b>${v.name}</b>\n` +
        `📊 Số lượng: ${v.qty}\n` +
        `💵 Tổng tiền: <b>${v.total}</b>\n\n` +
        `🏦 Chọn ngân hàng thanh toán:`,
    creating_order: '⏳ Đang tạo đơn hàng...',
    order_reused: 'ℹ️ Bạn đã có đơn này đang chờ thanh toán, mình gửi lại mã QR (không tạo đơn mới).\n\n',
    too_many_pending: (v) =>
        `⚠️ Bạn đang có khá nhiều đơn chờ thanh toán (${v.n} đơn).\n\n` +
        `• Kiểm tra bằng /checkpay.\n` +
        `• Nếu đặt nhầm, bấm nút bên dưới để hủy hết rồi đặt lại.\n` +
        `• <b>Đã chuyển khoản</b> cho đơn nào thì <b>đừng hủy</b>, hàng sẽ tự giao sau vài chục giây.`,
    btn_cancel_all: '🗑 Hủy hết đơn chờ',
    payment_caption: (v) =>
        `🧾 Mã đơn hàng: <code>#${v.id}</code>\n⏳ <b>Đang chờ thanh toán ${v.total}...</b>\n\n` +
        `Quét mã QR phía trên để chuyển khoản.\n\n` +
        `💰 <b>THANH TOÁN ĐƠN HÀNG #${v.id}</b>\n\n` +
        `📦 Sản phẩm: ${v.name}\n` +
        `📊 Số lượng: ${v.qty}\n` +
        `💵 Tổng tiền: <b>${v.total}</b>\n\n` +
        `━━━━━━━━━━━━━━━━━\n\n` +
        `🏦 Quét mã QR để chuyển khoản\n` +
        `├ Số tiền: <b>${v.total}</b>\n` +
        `└ Nội dung CK: <code>${v.code}</code>\n\n` +
        `⏰ Đơn chờ thanh toán trong <b>${v.minutes} phút</b>\n` +
        `🚫 <b>KHÔNG</b> thay đổi nội dung chuyển khoản\n` +
        `✅ Sau khi CK thành công, hàng sẽ được\ngiao <b>tự động</b> trong vòng dưới 60 giây`,
    btn_pay_wallet: (v) => `💰 Trả bằng số dư (${v.bal})`,
    wallet_note: (v) => `\n\n💰 Ví của bạn có <b>${v.bal}</b> — bấm "Trả bằng số dư" để nhận hàng ngay.`,
    btn_cancel_payment: '❌ Hủy thanh toán',
    btn_order_hash: 'Gửi TX hash',
    order_hash_ask: 'Dán TX hash gồm 64 ký tự của giao dịch USDT cho đơn này. Gõ /cancel để dừng nhập.',
    order_hash_invalid: 'TX hash không hợp lệ. Hãy dán đủ 64 ký tự (0–9, a–f).',
    order_hash_not_found: 'Không tìm thấy đơn USDT của bạn.',
    order_hash_handled: 'Đơn này đã được xử lý. Liên hệ hỗ trợ nếu cần kiểm tra thêm.',
    order_hash_other: 'Hash này đã được ghi nhận cho đơn hoặc lệnh nạp khác. Đơn hiện tại chưa được xác nhận.',
    order_hash_paid: 'Đơn đã được ghi nhận thanh toán. Bot giữ nguyên trạng thái giao hàng, không giao lại do gửi hash.',
    order_hash_review: 'Đã lưu hash để đối soát. Khoản tiền chưa khớp duy nhất một đơn; chưa tự giao hàng.',
    order_hash_waiting: 'Đã lưu hash. Bot đang chờ giao dịch xác nhận vào đúng ví, đúng số tiền và khớp duy nhất một đơn.',
    usdt_only: 'Khách chọn tiếng Trung vui lòng thanh toán bằng USDT (TRC20).',
    usdt_unavailable: 'Thanh toán USDT hiện chưa sẵn sàng. Vui lòng liên hệ hỗ trợ.',
    btn_pay_bank: '🏦 Chuyển khoản ngân hàng (VNĐ)',
    btn_pay_usdt: '💵 Trả bằng USDT (TRC20)',
    usdt_caption: (v) =>
        `✅ <b>Đã tạo đơn hàng #${v.id}</b>\n` +
        `Sản phẩm: ${v.name}\nSố lượng: ${v.qty}\nTổng thanh toán: <b>${v.total}</b>\n\n` +
        `Phương thức: USDT · Mạng TRON (TRC20)\nĐịa chỉ ví (chạm để sao chép):\n<code>${v.address}</code>\n` +
        `Số tiền cần chuyển: <b><code>${v.amount}</code> USDT</b>\n\n` +
        `${v.instructions || ''}`,
    paid_by_wallet: '✅ Đã trả bằng số dư, hàng đang được gửi.',
    wallet_err_not_found: 'Không tìm thấy đơn hàng của bạn.',
    wallet_err_handled: 'Đơn này đã được xử lý.',
    wallet_err_no_stock: 'Sản phẩm vừa hết hàng nên chưa mua được. Ví của bạn KHÔNG bị trừ.',
    wallet_err_insufficient: (v) => `Số dư không đủ (cần ${v.need}, hiện có ${v.have}).`,
    topup_hint: '\n\nNạp thêm bằng lệnh /nap [số tiền], ví dụ: /nap 50000',

    // Hàng về: nhắn riêng cho mọi khách
    restock_dm: (v) => `🔔 <b>HÀNG MỚI VỀ</b>\n\n` +
        `✅ Sản phẩm: <b>${v.name}</b>\n` +
        (v.desc ? `📝 ${v.desc}\n` : '') +
        `🛒 Số lượng vừa nhập: <b>${v.added}</b> ${v.unit}\n` +
        `💲 Giá: <b>${v.price}</b>\n` +
        `📦 Tồn kho hiện tại: ${v.stock}\n\n` +
        `👇 Bấm nút dưới để mua ngay!`,
    btn_buy_now: '🛒 Mua ngay',

    // Đặt trước khi hết hàng (trả bằng ví)
    label_preorder: ' (⏳ Hết — đặt trước)',
    preorder_intro: (v) => `⏳ <b>${v.name}</b> đang hết hàng.\n` + (v.desc ? `📝 ${v.desc}\n` : '') + `💵 Giá: <b>${v.price}</b>\n\n` +
        `Bạn có thể <b>ĐẶT TRƯỚC</b>: trả bằng số dư ví, có hàng là bot tự gửi cho bạn (ai đặt trước nhận trước).\n` +
        `Chưa nhận hàng thì hủy được bất cứ lúc nào, tiền hoàn lại vào ví.\n\n` +
        `👛 Số dư ví: <b>${v.bal}</b> · nạp ví tối thiểu ${v.min}\n\n👇 Chọn số lượng muốn đặt trước:`,
    preorder_summary: (v) => `⏳ Đặt trước <b>${v.name}</b> × ${v.qty} = <b>${v.total}</b>\n\n`,
    preorder_confirm: (v) => `⏳ Đặt trước <b>${v.name}</b> × ${v.qty}\n💰 Trừ ví: <b>${v.total}</b> (số dư hiện có ${v.bal})\n\nCó hàng là bot tự gửi cho bạn. Xác nhận?`,
    btn_preorder_pay: (v) => `✅ Trả ${v.total} từ ví & đặt trước`,
    btn_topup_amount: (v) => `💳 Nạp ${v.amount} vào ví`,
    btn_preorder_cancel: '❌ Hủy đặt trước (hoàn tiền vào ví)',
    preorder_done_short: '✅ Đã đặt trước',
    preorder_done: (v) => `✅ <b>ĐÃ ĐẶT TRƯỚC — Đơn #${v.id}</b>\n\n📦 ${v.name} × ${v.qty}\n💰 Đã trừ ví: <b>${v.total}</b>\n` +
        `🔢 Thứ tự chờ: <b>${v.pos}</b>\n👛 Số dư còn: ${v.bal}\n\nCó hàng là bot tự gửi cho bạn ngay. Muốn đổi ý thì bấm nút dưới để hủy và nhận lại tiền vào ví.`,
    preorder_cancelled: (v) => `↩️ Đã hủy đặt trước đơn #${v.id}. Đã hoàn <b>${v.amount}</b> vào ví.\n👛 Số dư hiện tại: <b>${v.bal}</b>`,
    preorder_cancel_fail: 'Đơn này không hủy được nữa (đã giao hoặc đang được xử lý).',
    preorder_err_off: 'Sản phẩm này hiện không nhận đặt trước.',
    preorder_err_qty: 'Số lượng không hợp lệ.',
    preorder_err_too_many: (v) => `Bạn đang có ${v.n} đơn đặt trước chờ hàng. Đợi nhận hàng hoặc hủy bớt rồi đặt tiếp nhé.`,
    preorder_err_insufficient: (v) => `👛 Ví của bạn còn <b>${v.have}</b>, cần <b>${v.need}</b>.\n` +
        `Nạp thêm vào ví (tối thiểu ${v.min}) rồi bấm đặt trước lại. Bấm nút dưới để nạp ${v.topup}, hoặc gõ /nap [số tiền].`,

    // Hủy đơn
    cancelled_short: '❌ Đã hủy',
    order_cancelled: '❌ Đơn hàng đã bị hủy.',
    order_cancelled_answer: '❌ Đã hủy đơn hàng',
    order_cancelled_by_shop: '❌ Đơn hàng của bạn đã bị hủy. Liên hệ hỗ trợ nếu cần.',
    order_cancelled_by_shop_id: (v) => `❌ Đơn hàng #${v.id} của bạn đã bị hủy. Liên hệ hỗ trợ nếu cần.`,
    cancelled_n: (v) => `🗑 Đã hủy ${v.n} đơn`,
    cancelled_n_long: (v) => `🗑 Đã hủy ${v.n} đơn chờ thanh toán. Bạn có thể đặt lại bằng /product.`,
    cannot_cancel: '⛔ Không thể hủy đơn này',
    cannot_cancel_now: '⚠️ Đơn này không thể hủy nữa',

    // Kiểm tra đơn, giao hàng
    order_missing: '❌ Đơn hàng không tồn tại',
    order_delivered: '✅ Đơn hàng đã được giao',
    order_was_cancelled: '❌ Đơn hàng đã bị hủy',
    payment_pending: '⏳ Chưa nhận được thanh toán. Vui lòng chờ hoặc liên hệ hỗ trợ.',
    paid_no_stock: '✅ Shop đã nhận được thanh toán của bạn. Hàng đang được chuẩn bị, admin sẽ gửi cho bạn sớm nhất.',
    in_dev: '📊 Tính năng đang phát triển...',
    delivered_notify: (v) => `✅ Đã mua thành công ${v.n} sản phẩm! Kiểm tra tin nhắn bên dưới.`,
    delivered_head: (v) => `✅ <b>ĐƠN HÀNG THÀNH CÔNG!</b>\n\n📦 ${v.name} × ${v.qty}\n\n`,
    delivered_order_id: (v) => `Mã đơn: <code>#${v.id}</code>`,
    items_Account: '🔑 <b>Thông tin tài khoản:</b>\n',
    items_Key: '🔑 <b>Mã kích hoạt:</b>\n',
    items_Link: '🔗 <b>Link nâng cấp</b> (chạm để chép, rồi mở bằng trình duyệt đã đăng nhập tài khoản của bạn):\n',
    guide_title: '📖 <b>Hướng dẫn sử dụng:</b>',
    btn_data_main: '📊 Data chính',
    btn_buy_again: '🔄 Mua lại',
    btn_back_list: '📋 Quay lại danh sách',
    btn_warranty: '🛠 Báo lỗi / Bảo hành',
    my_orders_none: '📋 Bạn chưa có đơn nào đã giao. Đơn đang chờ thanh toán xem bằng /checkpay.',
    my_orders_head: (v) => `📦 <b>ĐƠN ĐÃ MUA</b> (${v.n} đơn)\nBấm vào đơn để xem lại tài khoản:`,
    my_orders_btn: (v) => `📦 #${v.id} · ${v.name} · ${v.date}`,
    btn_prev: '⬅️ Trước',
    btn_next: 'Sau ➡️',
    my_order_head: (v) => `📦 <b>Đơn #${v.id}</b> · ${v.name} × ${v.qty}\n📅 Giao lúc ${v.date}\n\n`,
    my_order_warranty_title: '\n🛠 <b>Tài khoản đổi bảo hành:</b>\n',
    my_order_manual: '(Đơn này shop giao tay nên bot không lưu tài khoản. Cần xem lại thì liên hệ admin.)\n',
    my_order_not_found: '❌ Không tìm thấy đơn này trong các đơn của bạn.',
    btn_my_orders: '📋 Đơn khác',
    btn_bought: '📦 Đơn đã mua',
    private_only: '🔒 Để bảo mật, hãy nhắn riêng với bot để xem lại tài khoản đã mua.',
    checkpay_none: '📋 Bạn chưa có đơn hàng nào.',
    checkpay_head: '🔍 <b>ĐƠN HÀNG GẦN ĐÂY</b>\n\n',
    checkpay_item: (v) =>
        `🔍 <b>Trạng thái đơn hàng #${v.id}</b>\n\n` +
        `📦 Sản phẩm: ${v.name}\n` +
        `📊 Số lượng: ${v.qty}\n` +
        `💵 Tổng tiền: ${v.total}\n` +
        `📋 Trạng thái: ${v.status}\n` +
        `📅 Ngày tạo: ${v.created}`,

    // Hỗ trợ
    support_buttons: `🆘 <b>HỖ TRỢ</b>\n\nNếu bạn gặp vấn đề, bấm nút bên dưới để liên hệ:`,
    support_text: (v) => `🆘 <b>HỖ TRỢ</b>\n\nNếu bạn gặp vấn đề, liên hệ:\n👉 ${v.contact}`,
    support_247: `\n\n⏰ Hỗ trợ 24/7`,
    btn_contact_admin: '💬 Liên hệ admin',

    // Ví và nạp tiền
    nap_help: (v) =>
        '💰 <b>NẠP TIỀN VÀO VÍ</b>\n\n' +
        'Cách dùng: /nap [số tiền]\n' +
        'Ví dụ: /nap 50000\n\n' +
        `💡 Nạp từ ${v.min} đến ${v.max}.\n` +
        'Tiền vào ví dùng để mua hàng, bấm "💰 Trả bằng số dư" là nhận hàng ngay.\n' +
        'Xem số dư: /menu',
    nap_range: (v) => `❌ Số tiền nạp phải từ ${v.min} đến ${v.max}.\n\n`,
    nap_caption: (v) =>
        `💰 <b>NẠP TIỀN VÀO VÍ</b>\n\n` +
        `Quét mã QR phía trên để nạp <b>${v.amount}</b>.\n\n` +
        `🏦 Thông tin chuyển khoản\n` +
        `├ Số tiền: <b>${v.amount}</b>\n` +
        `└ Nội dung CK: <code>${v.code}</code>\n\n` +
        `🚫 <b>KHÔNG</b> thay đổi nội dung chuyển khoản\n` +
        `✅ Tiền vào ví <b>tự động</b> sau khoảng 1 phút (cộng đúng số tiền bạn chuyển).\n` +
        `Số dư hiện tại: ${v.bal}`,
    topup_done: (v) =>
        `✅ Đã nạp ${v.amount} vào ví.\nSố dư hiện tại: <b>${v.bal}</b>.\n` +
        `Khi mua hàng, bấm "💰 Trả bằng số dư" để nhận hàng ngay.`,
    overpay: (v) =>
        `💰 Bạn chuyển thừa ${v.over} cho đơn #${v.id}. Phần thừa đã được cộng vào ví.\n` +
        `Số dư hiện tại: <b>${v.bal}</b>.`,
    underpay: (v) =>
        `⚠️ Đơn #${v.id}: shop nhận ${v.amount}, còn <b>thiếu ${v.missing}</b> nên chưa giao hàng.\n` +
        `Số tiền bạn đã chuyển được giữ trong ví — số dư hiện tại: <b>${v.bal}</b>.\n` +
        `Nạp thêm bằng lệnh <code>/nap ${v.suggest}</code>, rồi bấm "💰 Trả bằng số dư".`,
    duplicate: (v) =>
        `💰 Đơn #${v.id} đã được xử lý trước đó, nên khoản chuyển thêm ${v.amount} đã được cộng vào ví của bạn.\n` +
        `Số dư hiện tại: <b>${v.bal}</b> — dùng để mua đơn sau.`,
    btn_pay_order: (v) => `💰 Trả đơn #${v.id} bằng số dư (${v.total})`,
    reclaimed: (v) => `✅ Đơn #${v.id} đã được shop xác nhận và giao. Khoản ${v.amount} bạn chuyển trước đó (đang giữ trong ví) đã được tính vào đơn này.\nSố dư hiện tại: <b>${v.bal}</b>.`,
    order_refunded: (v) => `💰 Đơn #${v.id} không giao được (hết hàng) nên shop đã hoàn ${v.amount} vào ví của bạn.\nSố dư hiện tại: <b>${v.bal}</b> — dùng để mua món khác.`,
    wr_refunded: (v) => `💰 Yêu cầu bảo hành đơn #${v.id}: shop đã hoàn ${v.amount} vào ví của bạn.\nSố dư hiện tại: <b>${v.bal}</b>.`,
    wallet_adjust_plus: (v) => `💰 Ví của bạn vừa được cộng ${v.amount}.\nLý do: ${v.reason}\nSố dư hiện tại: ${v.bal}`,
    wallet_adjust_minus: (v) => `💰 Ví của bạn vừa được trừ ${v.amount}.\nLý do: ${v.reason}\nSố dư hiện tại: ${v.bal}`,

    // Bảo trì, kênh bắt buộc
    maintenance: '🛠️ Shop đang bảo trì, bạn quay lại sau nhé. Đơn đã chuyển khoản vẫn được giao bình thường.',
    join_text: '📢 Bạn cần tham gia kênh/nhóm của shop để sử dụng bot. Tham gia xong bấm "✅ Tôi đã tham gia".',
    btn_join: '📢 Tham gia kênh',
    btn_joined: '✅ Tôi đã tham gia',
    join_ok: '✅ Bạn dùng bot bình thường nhé.',
    join_thanks: '✅ Cảm ơn bạn đã tham gia! Giờ bạn dùng bot bình thường.',
    join_not_yet: 'Bạn chưa tham gia kênh. Hãy bấm "Tham gia kênh" trước nhé.',

    // Bảo hành
    reason_login: 'Không đăng nhập được',
    reason_password: 'Sai mật khẩu',
    reason_expired: 'Bị khóa hoặc hết hạn sớm',
    reason_other: 'Khác',
    wr_ask: (v) =>
        `🛠 Bảo hành đơn #${v.id} · ${v.name}\n` +
        `Còn ${v.days} ngày bảo hành. Bạn gặp lỗi gì?\n\n` +
        'Shop sẽ kiểm tra và phản hồi. Cần gấp thì bấm liên hệ admin bên dưới.',
    wr_sent: (v) => `✅ Đã gửi yêu cầu bảo hành #${v.claim} cho đơn #${v.id}.\nShop sẽ kiểm tra và gửi tài khoản mới hoặc phản hồi cho bạn sớm nhất.`,
    wr_none: 'Bạn chưa có đơn nào còn hạn bảo hành. Cần hỗ trợ thì liên hệ admin nhé.',
    wr_choose: 'Chọn đơn cần bảo hành:',
    wr_btn_order: (v) => `🛠 Đơn #${v.id} · ${v.name} (còn ${v.days} ngày)`,
    wr_describe: '✍️ Hãy gõ mô tả lỗi trong MỘT tin nhắn (ví dụ: báo sai mật khẩu, bị đăng xuất...).',
    wr_err_not_found: 'Không tìm thấy đơn hàng.',
    wr_err_not_yours: 'Đây không phải đơn của bạn.',
    wr_err_not_delivered: 'Đơn này chưa được giao nên chưa bảo hành được.',
    wr_err_no_warranty: 'Sản phẩm này không có bảo hành.',
    wr_err_expired: (v) => `Đơn đã hết hạn bảo hành (${v.days} ngày kể từ lúc giao).`,
    wr_err_open: 'Đơn này đã có yêu cầu bảo hành đang chờ xử lý. Shop sẽ phản hồi sớm.',
    wr_err_used_up: 'Đơn này đã hết lượt đổi bảo hành.',
    wr_err_too_many: 'Bạn đang có nhiều yêu cầu bảo hành chờ xử lý. Vui lòng đợi shop phản hồi.',
    wr_replaced_head: (v) => `🛠 <b>Bảo hành đơn #${v.id} đã được duyệt</b>\n📦 ${v.name}\n\n🔑 <b>Tài khoản mới:</b>\n`,
    wr_rejected: (v) => `❌ Yêu cầu bảo hành đơn #${v.id} chưa được chấp nhận.\nLý do: ${v.why}\n\nNếu cần trao đổi thêm, bạn liên hệ admin nhé.`,
};

const zh = {
    choose_lang: vi.choose_lang,
    btn_lang: vi.btn_lang,
    lang_saved: '✅ 已切换为中文。',
    error: '❌ 出错了，请稍后再试。',

    welcome: (v) =>
        `👋 欢迎 <b>${v.name}</b> 光临 <b>${v.shop}</b>！
` +
        `🛒 专业提供低价 Premium 账号
` +
        `✅ 24/7 自动付款 — 付款后立即发货`,
    home_balance: (v) => `💰 您的余额：<b>${v.bal}</b>`,
    home_choose: '请选择下方菜单 👇',
    home_kb_hint: (v) => `👋 您好 <b>${v.name}</b>！
⌨️ 快捷菜单一直在屏幕最下方 — 点一下即可，无需往上翻找。`,
    btn_home_buy: '🛒 购买商品',
    btn_home_wallet: '💰 我的钱包',
    btn_home_topup: '💵 充值',
    btn_home_orders: '🎁 我的订单',
    btn_home_warranty: '🛡 保修',
    btn_home_support: '💬 客服',
    btn_home_lang: '🌐 语言 / Ngôn ngữ',
    btn_home_refresh: '🔄 刷新菜单',
    btn_back_home: '🏠 返回菜单',
    kb_buy: '🛒 购买',
    kb_wallet: '💰 我的钱包',
    kb_orders: '🎁 我的订单',
    kb_topup: '💵 充值',
    kb_menu: '🏠 主菜单',
    kb_support: '💬 客服',
    btn_topup_custom: '✍️ 输入其他金额',
    btn_check_balance: '💰 查询钱包余额',
    btn_cancel_action: '❌ 取消操作',
    topup_ask: (v) => `✍️ <b>输入金额</b>

请输入充值金额，例如：<code>150000</code>
<i>（${v.min} 至 ${v.max}）</i>`,
    topup_ask_again: (v) => `❌ 金额不正确。请输入 ${v.min} 至 ${v.max} 之间的数字，例如：<code>150000</code>`,
    action_cancelled: '❌ 已取消操作。',
    home_topup: (v) => `💵 <b>充值到钱包</b>

请选择充值金额（最低 ${v.min}），或输入 <code>/nap 金额</code>，例如 <code>/nap 150000</code>。`,
    account_info: (v) =>
        `👤 <b>账户信息</b>\n\n` +
        `🆔 ID: <code>${v.id}</code>\n` +
        `👤 名称: ${v.name}\n` +
        `💰 余额: <b>${v.balance}</b>\n` +
        `📅 注册时间: ${v.created}\n\n` +
        `💡 充值到钱包: /nap [金额]，例如 /nap 50000`,
    my_id: (v) => `🆔 <b>您的 Telegram ID：</b>\n<code>${v.id}</code>`,

    product_header: '👇 👇 👇  请选择您要购买的商品：',
    choose_category: '👇 👇 👇  请选择商品分类：',
    category_header: (v) => `${v.name}\n👇 请选择您要购买的商品：`,
    category_empty: (v) => `${v.name}\n此分类暂时没有商品。`,
    category_other: '📦 其他',
    btn_back_categories: '⬅️ 返回分类',
    no_products: '❌ 目前没有商品。',
    refreshing: '🔄 正在刷新...',
    btn_refresh: '🔄 刷新',
    label_contact: ' — 📬 联系购买',
    label_stock: (v) => ` (库存: ${v.n})`,
    label_sold_out: '🔴 售罄 | ',
    select_quantity: (v) =>
        `📦 <b>${v.name}</b>\n` +
        (v.desc ? `📝 ${v.desc}\n` : '') +
        `💰 价格: ${v.price}/个\n` +
        `📊 库存: ${v.stock} 个\n\n` +
        `请选择购买数量：`,
    contact_only: (v) =>
        `📦 <b>${v.name}</b>\n\n` +
        (v.desc ? `📝 ${v.desc}\n` : '') +
        `💰 价格: ${v.price}\n` +
        (v.promo ? `📋 ${v.promo}\n` : '') +
        `\n💬 此商品需要联系客服购买。\n` +
        `点击下方按钮查看联系方式。`,
    btn_contact_buy: '💬 联系购买',
    btn_zalo_hotline: '📱 Zalo 客服 24/7',
    btn_back: '↩️ 返回',
    btn_cancel: '❌ 取消',
    product_missing: '❌ 商品不存在或已下架。',
    product_missing_short: '❌ 商品不存在',
    no_stock: '❌ 抱歉，商品已售罄，请稍后再试。',
    only_left: (v) => `❌ 仅剩 ${v.n} 个`,

    choose_bank: (v) =>
        `📦 <b>${v.name}</b>\n` +
        `📊 数量: ${v.qty}\n` +
        `💵 总价: <b>${v.total}</b>\n\n` +
        `🏦 请选择付款银行：`,
    creating_order: '⏳ 正在创建订单...',
    order_reused: 'ℹ️ 您已有相同的待付款订单，重新发送二维码（不会创建新订单）。\n\n',
    too_many_pending: (v) =>
        `⚠️ 您的待付款订单较多（${v.n} 个）。\n\n` +
        `• 使用 /checkpay 查看。\n` +
        `• 如果下错单，点击下方按钮全部取消后重新下单。\n` +
        `• <b>已经转账</b>的订单<b>请勿取消</b>，几十秒内会自动发货。`,
    btn_cancel_all: '🗑 取消全部待付款订单',
    payment_caption: (v) =>
        `🧾 订单编号: <code>#${v.id}</code>\n⏳ <b>等待付款 ${v.total}...</b>\n\n` +
        `请扫描上方二维码转账。\n\n` +
        `💰 <b>订单付款 #${v.id}</b>\n\n` +
        `📦 商品: ${v.name}\n` +
        `📊 数量: ${v.qty}\n` +
        `💵 总价: <b>${v.total}</b>\n\n` +
        `━━━━━━━━━━━━━━━━━\n\n` +
        `🏦 扫描二维码转账（越南银行）\n` +
        `├ 金额: <b>${v.total}</b>\n` +
        `└ 转账备注: <code>${v.code}</code>\n\n` +
        `⏰ 订单付款有效期 <b>${v.minutes} 分钟</b>\n` +
        `🚫 <b>请勿</b>修改转账备注\n` +
        `✅ 转账成功后，60 秒内<b>自动</b>发货`,
    btn_pay_wallet: (v) => `💰 余额支付 (${v.bal})`,
    wallet_note: (v) => `\n\n💰 您的钱包有 <b>${v.bal}</b> — 点击“余额支付”立即收货。`,
    btn_cancel_payment: '❌ 取消付款',
    btn_pay_bank: '🏦 改用越南银行转账（VND）',
    btn_pay_usdt: '💵 使用 USDT（TRC20）付款',
    btn_hide_sold_out: '隐藏售罄商品',
    buy_amount_prompt: v => `请输入购买数量（1 到 ${v.max} 的整数）。`,
    buy_amount_next: '➡️ 继续付款',
    btn_custom_quantity: '✏️ 输入其他数量',
    quantity_input_prompt: (v) => `请输入预订数量（1 到 ${v.max} 的整数）。暂不扣款，确认总金额后才会扣款。`,
    quantity_input_invalid: (v) => `请输入 1 到 ${v.max} 的整数。`,
    btn_show_sold_out: '显示售罄商品',
    btn_order_hash: '提交 TX hash',
    order_hash_ask: '请粘贴此订单 USDT 交易的 64 位哈希。输入 /cancel 取消。',
    order_hash_invalid: '哈希格式不正确，请粘贴 64 位十六进制字符。',
    order_hash_not_found: '找不到您的 USDT 订单。',
    order_hash_handled: '此订单已处理，如需查询请联系客服。',
    order_hash_other: '该哈希已用于其他订单或充值，本订单尚未确认付款。',
    order_hash_paid: '订单已确认付款，重复提交哈希不会再次发货。',
    order_hash_review: '已保存哈希等待核对，交易未唯一匹配订单，暂不自动发货。',
    order_hash_waiting: '已保存哈希，等待正确地址、准确金额且唯一匹配订单的已确认交易。',
    usdt_only: '请选择 USDT（TRC20）支付。',
    usdt_unavailable: 'USDT 支付暂不可用，请联系客服。',
    usdt_caption: (v) =>
        `✅ <b>订单已创建 #${v.id}</b>\n` +
        `商品：${v.name}\n数量：${v.qty}\n订单总额：<b>${v.total}</b>\n\n` +
        `付款方式：USDT · TRON（TRC20）\n收款地址（点击复制）：\n<code>${v.address}</code>\n` +
        `应付金额：<b><code>${v.amount}</code> USDT</b>\n\n` +
        `${v.instructions || ''}`,
    paid_by_wallet: '✅ 已用余额支付，正在发货。',
    wallet_err_not_found: '找不到您的订单。',
    wallet_err_handled: '该订单已处理。',
    wallet_err_no_stock: '商品刚刚售罄，购买未成功。您的钱包没有扣款。',
    wallet_err_insufficient: (v) => `余额不足（需要 ${v.need}，当前 ${v.have}）。`,
    topup_hint: '\n\n使用 /nap [金额] 充值，例如：/nap 50000',

    // 新货到货通知
    restock_dm: (v) => `🔔 <b>新货到！</b>\n\n` +
        `✅ 商品：<b>${v.name}</b>\n` +
        (v.desc ? `📝 ${v.desc}\n` : '') +
        `🛒 本次到货：<b>${v.added}</b> 个\n` +
        `💲 价格：<b>${v.price}</b>\n` +
        `📦 当前库存：${v.stock}\n\n` +
        `👇 点击下方按钮立即购买！`,
    btn_buy_now: '🛒 立即购买',

    // 缺货预订（用钱包余额支付）
    label_preorder: '（⏳ 缺货 — 可预订）',
    preorder_intro: (v) => `⏳ <b>${v.name}</b> 暂时缺货。\n` + (v.desc ? `📝 ${v.desc}\n` : '') + `💵 价格：<b>${v.price}</b>\n\n` +
        `您可以<b>预订</b>：用钱包余额支付，到货后机器人自动发货给您（先订先发）。\n` +
        `收货前可随时取消，款项退回钱包。\n\n` +
        `👛 钱包余额：<b>${v.bal}</b> · 最低充值 ${v.min}\n\n👇 请选择预订数量：`,
    preorder_summary: (v) => `⏳ 预订 <b>${v.name}</b> × ${v.qty} = <b>${v.total}</b>\n\n`,
    preorder_confirm: (v) => `⏳ 预订 <b>${v.name}</b> × ${v.qty}\n💰 从钱包扣款：<b>${v.total}</b>（当前余额 ${v.bal}）\n\n到货后机器人自动发货给您。确认吗？`,
    btn_preorder_pay: (v) => `✅ 用钱包支付 ${v.total} 并预订`,
    btn_topup_amount: (v) => `💳 充值 ${v.amount} 到钱包`,
    btn_preorder_cancel: '❌ 取消预订（退款到钱包）',
    preorder_done_short: '✅ 预订成功',
    preorder_done: (v) => `✅ <b>预订成功 — 订单 #${v.id}</b>\n\n📦 ${v.name} × ${v.qty}\n💰 已从钱包扣款：<b>${v.total}</b>\n` +
        `🔢 排队顺序：<b>${v.pos}</b>\n👛 剩余余额：${v.bal}\n\n到货后机器人会立即发货给您。如需取消，请点击下方按钮，款项将退回钱包。`,
    preorder_cancelled: (v) => `↩️ 已取消预订订单 #${v.id}，已退还 <b>${v.amount}</b> 到钱包。\n👛 当前余额：<b>${v.bal}</b>`,
    preorder_cancel_fail: '该订单已无法取消（已发货或正在处理）。',
    preorder_err_off: '该商品目前不接受预订。',
    preorder_err_qty: '数量无效。',
    preorder_err_too_many: (v) => `您已有 ${v.n} 个预订订单在等待到货。请等待收货或取消部分订单后再预订。`,
    preorder_err_insufficient: (v) => `👛 您的钱包余额 <b>${v.have}</b>，需要 <b>${v.need}</b>。\n` +
        `请先充值到钱包（最低 ${v.min}），然后重新预订。点击下方按钮充值 ${v.topup}，或输入 /nap [金额]。`,

    cancelled_short: '❌ 已取消',
    order_cancelled: '❌ 订单已取消。',
    order_cancelled_answer: '❌ 订单已取消',
    order_cancelled_by_shop: '❌ 您的订单已被取消。如有需要请联系客服。',
    order_cancelled_by_shop_id: (v) => `❌ 您的订单 #${v.id} 已被取消。如有需要请联系客服。`,
    cancelled_n: (v) => `🗑 已取消 ${v.n} 个订单`,
    cancelled_n_long: (v) => `🗑 已取消 ${v.n} 个待付款订单。可使用 /product 重新下单。`,
    cannot_cancel: '⛔ 无法取消此订单',
    cannot_cancel_now: '⚠️ 此订单已无法取消',

    order_missing: '❌ 订单不存在',
    order_delivered: '✅ 订单已发货',
    order_was_cancelled: '❌ 订单已被取消',
    payment_pending: '⏳ 尚未收到付款，请稍候或联系客服。',
    paid_no_stock: '✅ 本店已收到您的付款。商品正在准备中，客服会尽快发送给您。',
    in_dev: '📊 功能开发中...',
    delivered_notify: (v) => `✅ 成功购买 ${v.n} 件商品！请查看下方消息。`,
    delivered_head: (v) => `✅ <b>购买成功！</b>\n\n📦 ${v.name} × ${v.qty}\n\n`,
    delivered_order_id: (v) => `订单号：<code>#${v.id}</code>`,
    items_Account: '🔑 <b>账号信息：</b>\n',
    items_Key: '🔑 <b>激活码：</b>\n',
    items_Link: '🔗 <b>升级链接</b>（点击复制，然后在已登录您账号的浏览器中打开）：\n',
    guide_title: '📖 <b>使用说明：</b>',
    btn_data_main: '📊 数据',
    btn_buy_again: '🔄 再次购买',
    btn_back_list: '📋 返回列表',
    btn_warranty: '🛠 报错 / 保修',
    my_orders_none: '📋 您还没有已发货的订单。待付款订单请用 /checkpay 查看。',
    my_orders_head: (v) => `📦 <b>已购订单</b>（共 ${v.n} 个）\n点击订单查看账号信息：`,
    my_orders_btn: (v) => `📦 #${v.id} · ${v.name} · ${v.date}`,
    btn_prev: '⬅️ 上一页',
    btn_next: '下一页 ➡️',
    my_order_head: (v) => `📦 <b>订单 #${v.id}</b> · ${v.name} × ${v.qty}\n📅 发货时间 ${v.date}\n\n`,
    my_order_warranty_title: '\n🛠 <b>保修更换的账号：</b>\n',
    my_order_manual: '（此订单为人工发货，机器人未保存账号。如需查看请联系客服。）\n',
    my_order_not_found: '❌ 在您的订单中找不到此订单。',
    btn_my_orders: '📋 其他订单',
    btn_bought: '📦 已购订单',
    private_only: '🔒 为了安全，请私聊机器人查看已购账号。',
    checkpay_none: '📋 您还没有订单。',
    checkpay_head: '🔍 <b>最近订单</b>\n\n',
    checkpay_item: (v) =>
        `🔍 <b>订单 #${v.id} 状态</b>\n\n` +
        `📦 商品: ${v.name}\n` +
        `📊 数量: ${v.qty}\n` +
        `💵 总价: ${v.total}\n` +
        `📋 状态: ${v.status}\n` +
        `📅 创建时间: ${v.created}`,

    support_buttons: `🆘 <b>客服帮助</b>\n\n如遇问题，请点击下方按钮联系我们：`,
    support_text: (v) => `🆘 <b>客服帮助</b>\n\n如遇问题，请联系：\n👉 ${v.contact}`,
    support_247: `\n\n⏰ 24/7 在线客服`,
    btn_contact_admin: '💬 联系客服',

    nap_help: (v) =>
        '💰 <b>钱包充值</b>\n\n' +
        '用法：/nap [金额]\n' +
        '例如：/nap 50000\n\n' +
        `💡 充值金额 ${v.min} 至 ${v.max}。\n` +
        '钱包余额可用于购物，点击“💰 余额支付”立即收货。\n' +
        '查看余额：/menu',
    nap_range: (v) => `❌ 充值金额须在 ${v.min} 至 ${v.max} 之间。\n\n`,
    nap_caption: (v) =>
        `💰 <b>钱包充值</b>\n\n` +
        `请扫描上方二维码充值 <b>${v.amount}</b>。\n\n` +
        `🏦 转账信息（越南银行）\n` +
        `├ 金额: <b>${v.amount}</b>\n` +
        `└ 转账备注: <code>${v.code}</code>\n\n` +
        `🚫 <b>请勿</b>修改转账备注\n` +
        `✅ 约 1 分钟后<b>自动</b>到账（按实际转账金额入账）。\n` +
        `当前余额：${v.bal}`,
    topup_done: (v) =>
        `✅ 已充值 ${v.amount} 到钱包。\n当前余额：<b>${v.bal}</b>。\n` +
        `购物时点击“💰 余额支付”即可立即收货。`,
    overpay: (v) =>
        `💰 订单 #${v.id} 您多转了 ${v.over}，多出的金额已存入钱包。\n` +
        `当前余额：<b>${v.bal}</b>。`,
    underpay: (v) =>
        `⚠️ 订单 #${v.id}：已收到 ${v.amount}，还<b>差 ${v.missing}</b>，暂未发货。\n` +
        `您转账的金额已存入钱包 — 当前余额：<b>${v.bal}</b>。\n` +
        `请用 <code>/nap ${v.suggest}</code> 补充充值，然后点击“💰 余额支付”。`,
    duplicate: (v) =>
        `💰 订单 #${v.id} 之前已处理，这笔额外转账 ${v.amount} 已存入您的钱包。\n` +
        `当前余额：<b>${v.bal}</b> — 可用于下次购物。`,
    btn_pay_order: (v) => `💰 用余额支付订单 #${v.id} (${v.total})`,
    reclaimed: (v) => `✅ 订单 #${v.id} 已由本店确认并发货。您之前转账的 ${v.amount}（存于钱包）已计入此订单。\n当前余额：<b>${v.bal}</b>。`,
    order_refunded: (v) => `💰 订单 #${v.id} 因缺货无法发货，本店已退还 ${v.amount} 到您的钱包。\n当前余额：<b>${v.bal}</b> — 可用于购买其他商品。`,
    wr_refunded: (v) => `💰 订单 #${v.id} 的保修申请：本店已退还 ${v.amount} 到您的钱包。\n当前余额：<b>${v.bal}</b>。`,
    wallet_adjust_plus: (v) => `💰 您的钱包增加了 ${v.amount}。\n原因：${v.reason}\n当前余额：${v.bal}`,
    wallet_adjust_minus: (v) => `💰 您的钱包扣除了 ${v.amount}。\n原因：${v.reason}\n当前余额：${v.bal}`,

    maintenance: '🛠️ 店铺维护中，请稍后再来。已转账的订单仍会正常发货。',
    join_text: '📢 使用机器人前需要先加入本店的频道/群组。加入后请点击“✅ 我已加入”。',
    btn_join: '📢 加入频道',
    btn_joined: '✅ 我已加入',
    join_ok: '✅ 您可以正常使用机器人。',
    join_thanks: '✅ 感谢加入！现在可以正常使用机器人了。',
    join_not_yet: '您还没有加入频道，请先点击“加入频道”。',

    reason_login: '无法登录',
    reason_password: '密码错误',
    reason_expired: '账号被封或提前过期',
    reason_other: '其他',
    wr_ask: (v) =>
        `🛠 订单 #${v.id} 保修 · ${v.name}\n` +
        `保修还剩 ${v.days} 天。您遇到了什么问题？\n\n` +
        '本店会检查并回复。如需紧急处理，请点击下方联系客服。',
    wr_sent: (v) => `✅ 已提交订单 #${v.id} 的保修申请 #${v.claim}。\n本店会尽快检查并发送新账号或回复您。`,
    wr_none: '您没有仍在保修期内的订单。如需帮助请联系客服。',
    wr_choose: '请选择需要保修的订单：',
    wr_btn_order: (v) => `🛠 订单 #${v.id} · ${v.name}（剩 ${v.days} 天）`,
    wr_describe: '✍️ 请在一条消息中描述问题（例如：密码错误、被退出登录……）。',
    wr_err_not_found: '找不到该订单。',
    wr_err_not_yours: '这不是您的订单。',
    wr_err_not_delivered: '该订单尚未发货，暂不能保修。',
    wr_err_no_warranty: '该商品不提供保修。',
    wr_err_expired: (v) => `该订单已过保修期（发货后 ${v.days} 天）。`,
    wr_err_open: '该订单已有保修申请正在处理中，本店会尽快回复。',
    wr_err_used_up: '该订单的保修更换次数已用完。',
    wr_err_too_many: '您有多个保修申请正在处理中，请等待本店回复。',
    wr_replaced_head: (v) => `🛠 <b>订单 #${v.id} 的保修已通过</b>\n📦 ${v.name}\n\n🔑 <b>新账号：</b>\n`,
    wr_rejected: (v) => `❌ 订单 #${v.id} 的保修申请未通过。\n原因：${v.why}\n\n如需进一步沟通，请联系客服。`,
};

const dict = { vi, zh };

/**
 * Giá cho khách 中文 hiện bằng ĐÔ LA MỸ theo tỷ giá chủ shop đặt (mặc định 1 USD = 27.000đ):
 * - Xem hàng (danh sách, chọn số lượng, nút): chỉ USD, ví dụ "$2.96".
 * - Chỗ tiền thật đi bằng VNĐ (QR chuyển khoản, nạp ví, số dư, hoàn tiền...): USD kèm số VNĐ để chuyển đúng,
 *   ví dụ "$2.96（80,000 VND）". Khách tiếng Việt vẫn thấy "80.000đ" như cũ.
 */
const DEFAULT_USD_RATE = 27000;
function usdRate() {
    try {
        const r = parseInt(require('./services/settingsService').get('usd_rate', String(DEFAULT_USD_RATE)), 10);
        return r >= 1000 && r <= 1000000 ? r : DEFAULT_USD_RATE;
    } catch (e) {
        return DEFAULT_USD_RATE;
    }
}
const usd = (vnd) => '$' + new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(vnd / usdRate());
const MONEY_RE = /(\d{1,3}(?:\.\d{3})+|\d+)đ(?![\p{L}])/gu;
const vndOf = (n) => parseInt(n.replace(/\./g, ''), 10);

/** Đổi mọi "80.000đ" trong câu sang USD; withVnd = kèm số VNĐ (chỗ chuyển tiền thật). */
function moneyZh(text, withVnd = false) {
    return String(text).replace(MONEY_RE, (m, n) => {
        const v = vndOf(n);
        return withVnd ? `${usd(v)}（${n.replace(/\./g, ',')} VND）` : usd(v);
    });
}

// Câu chỉ để XEM giá (không chuyển tiền ngay) → chỉ hiện USD cho gọn
const USD_ONLY_KEYS = new Set(['select_quantity', 'contact_only', 'btn_pay_wallet', 'btn_pay_order', 'only_left', 'my_orders_btn', 'restock_dm']);

/** Dịch một câu. Thiếu bản dịch thì dùng tiếng Việt. */
function t(lang, key, vars = {}) {
    const d = dict[lang] || vi;
    const s = key in d ? d[key] : vi[key];
    if (s === undefined) return key;
    const out = typeof s === 'function' ? s(vars) : s;
    return lang === 'zh' ? moneyZh(out, !USD_ONLY_KEYS.has(key)) : out;
}

const statusText = (lang, status) => (STATUS[lang] || STATUS.vi)[status] || status;

/** Ngôn ngữ khách đã chọn (null nếu chưa chọn). */
function getLang(userId) {
    try {
        const r = db.prepare('SELECT language FROM users WHERE telegram_id = ?').get(Number(userId));
        return r && LANGS[r.language] ? r.language : null;
    } catch (e) {
        return null;
    }
}

function setLang(userId, lang) {
    if (!LANGS[lang]) throw new Error('Ngôn ngữ không hỗ trợ.');
    db.prepare('INSERT OR IGNORE INTO users (telegram_id) VALUES (?)').run(Number(userId));
    db.prepare('UPDATE users SET language = ? WHERE telegram_id = ?').run(lang, Number(userId));
}

/** Đoán ngôn ngữ từ máy của khách (Telegram cài tiếng Trung → zh). */
const detect = (from) => (from && /^zh/i.test(String(from.language_code || '')) ? 'zh' : 'vi');

/**
 * Ngôn ngữ để nói với khách. Nhận ctx (có ctx.from) hoặc ID khách.
 * Đã chọn → dùng cái đã chọn; chưa chọn → đoán theo máy (với ctx) hoặc tiếng Việt.
 */
function langOf(ctxOrId) {
    if (ctxOrId && typeof ctxOrId === 'object') {
        const from = ctxOrId.from;
        return (from && getLang(from.id)) || detect(from);
    }
    return getLang(ctxOrId) || 'vi';
}

/** Tên / hướng dẫn sản phẩm theo ngôn ngữ (chưa nhập tiếng Trung thì dùng tiếng Việt). */
const productName = (p, lang) => (p ? (lang === 'zh' ? (p.display_name_zh || p.name_zh || p.display_name || p.name) : (p.display_name || p.name)) : '');
const productPromotion = (p, lang) => (p ? (lang === 'zh' && p.promotion_zh ? p.promotion_zh : p.promotion) : '');
const productGuide = (p, lang) => (p ? (lang === 'zh' && p.guide_zh ? p.guide_zh : p.guide) || '' : '');
/** Mô tả ngắn khách thấy khi bấm vào sản phẩm (đã escape cho Telegram HTML). */
const productDescription = (p, lang) => {
    const s = p ? (lang === 'zh' && p.description_zh ? p.description_zh : p.description) || '' : '';
    return String(s).trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
};

/** Bàn phím chọn ngôn ngữ. */
function languageKeyboard() {
    const { Markup } = require('telegraf');
    return Markup.inlineKeyboard([[
        Markup.button.callback(LANGS.vi, 'lang_vi'),
        Markup.button.callback(LANGS.zh, 'lang_zh'),
    ]]);
}

/** Danh sách lệnh hiện trong menu Telegram theo ngôn ngữ máy của khách. */
const COMMANDS = {
    vi: [
        { command: 'start', description: '🔄 Bắt đầu / Khởi động lại' },
        { command: 'menu', description: '🏠 Menu chính' },
        { command: 'product', description: '📦 Danh sách sản phẩm' },
        { command: 'nap', description: '💰 Nạp số dư' },
        { command: 'checkpay', description: '🔍 Kiểm tra thanh toán' },
        { command: 'donhang', description: '📦 Đơn đã mua' },
        { command: 'baohanh', description: '🛠 Bảo hành đơn đã mua' },
        { command: 'support', description: '🆘 Hỗ trợ' },
        { command: 'myid', description: '🆔 Lấy ID của bạn' },
        { command: 'lang', description: '🌐 Đổi ngôn ngữ / 切换语言' },
    ],
    zh: [
        { command: 'start', description: '🔄 开始 / 重新启动' },
        { command: 'menu', description: '🏠 主菜单' },
        { command: 'product', description: '📦 商品列表' },
        { command: 'nap', description: '💰 充值余额' },
        { command: 'checkpay', description: '🔍 查询付款' },
        { command: 'donhang', description: '📦 已购订单' },
        { command: 'baohanh', description: '🛠 已购订单保修' },
        { command: 'support', description: '🆘 客服' },
        { command: 'myid', description: '🆔 获取您的 ID' },
        { command: 'lang', description: '🌐 切换语言 / Đổi ngôn ngữ' },
    ],
};

module.exports = { LANGS, dict, t, moneyZh, usd, usdRate, DEFAULT_USD_RATE, statusText, getLang, setLang, langOf, detect, productName, productGuide, productPromotion, productDescription, languageKeyboard, COMMANDS };
