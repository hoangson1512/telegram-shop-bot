<p align="center">
  <img src="https://img.icons8.com/fluency/96/telegram-app.png" alt="Telegram Shop Bot" width="96"/>
</p>

<h1 align="center">🤖 Telegram Shop Bot</h1>

<p align="center">
  <strong>Bot bán hàng tự động trên Telegram với thanh toán QR VietQR</strong><br/>
  <em>Auto-selling Telegram bot with VietQR payment, stock management & Google Sheet sync</em>
</p>

<p align="center">
  <b>🇻🇳 Tiếng Việt</b> | <a href="README_EN.md">🇬🇧 English</a>
</p>

<p align="center">
  <a href="#-cài-đặt-nhanh"><img src="https://img.shields.io/badge/Cài_đặt-3_phút-brightgreen?style=for-the-badge" alt="Setup"/></a>
  <a href="https://github.com/hoangson1512/telegram-shop-bot/stargazers"><img src="https://img.shields.io/github/stars/hoangson1512/telegram-shop-bot?style=for-the-badge&color=yellow" alt="Stars"/></a>
  <a href="https://github.com/hoangson1512/telegram-shop-bot/blob/main/LICENSE"><img src="https://img.shields.io/github/license/hoangson1512/telegram-shop-bot?style=for-the-badge&color=blue" alt="License"/></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-24_LTS-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js"/>
  <img src="https://img.shields.io/badge/Telegraf-4.x-229ED9?style=flat-square&logo=telegram&logoColor=white" alt="Telegraf"/>
  <img src="https://img.shields.io/badge/SQLite-3-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite"/>
  <img src="https://img.shields.io/badge/VietQR-Payment-FF6B35?style=flat-square" alt="VietQR"/>
  <img src="https://img.shields.io/badge/Google_Sheets-Sync-34A853?style=flat-square&logo=googlesheets&logoColor=white" alt="Google Sheets"/>
</p>

---

## ✨ Tính năng nổi bật

| Tính năng | Mô tả |
|-----------|--------|
| 🛒 **Bán hàng tự động** | Khách chọn sản phẩm → thanh toán → nhận hàng tự động |
| 💳 **QR VietQR** | Tạo mã QR thanh toán tức thì, hỗ trợ 40+ ngân hàng VN |
| 🏦 **2 ngân hàng** | Cho phép khách chọn ngân hàng khi thanh toán |
| 📦 **Quản lý kho** | Thêm/xem/xóa kho hàng, giao tài khoản tự động |
| 📊 **Google Sheet Sync** | Đồng bộ sản phẩm từ Google Sheet (tự động mỗi 5 phút) |
| 🔧 **Admin Panel** | Quản lý đơn hàng, sản phẩm, thống kê doanh thu |
| 📢 **Broadcast** | Gửi thông báo tới tất cả khách hàng |
| 🔄 **Giao hàng thủ công** | Admin cung cấp tài khoản trực tiếp cho sản phẩm hết kho |

## 🔄 Flow mua hàng

```
Khách: /product → Chọn SP → Chọn SL → Chọn Bank
                        ↓
              Bot tạo QR VietQR → Khách quét mã
                        ↓
            Admin nhấn ✅ Xác nhận (hoặc /confirm)
                        ↓
           Bot tự động gửi tài khoản cho khách ✅
```

## ⚡ Cài đặt nhanh

### Yêu cầu
- [Node.js](https://nodejs.org/) 24 LTS
- Telegram Bot Token (từ [@BotFather](https://t.me/BotFather))
- Tài khoản ngân hàng (hỗ trợ [VietQR](https://vietqr.io/))

### 1️⃣ Clone & cài đặt

```bash
git clone https://github.com/hoangson1512/telegram-shop-bot.git
cd telegram-shop-bot
npm ci
```

### 2️⃣ Tạo Bot Telegram

1. Mở Telegram → tìm [@BotFather](https://t.me/BotFather) → gửi `/newbot`
2. Đặt tên bot → nhận **Bot Token**
3. Gửi `/myid` cho [@userinfobot](https://t.me/userinfobot) → nhận **Telegram ID**

### 3️⃣ Cấu hình

```bash
cp .env.example .env
```

Mở `.env` và điền thông tin:

```env
# Token từ @BotFather
BOT_TOKEN=1234567890:ABCdefGhIjKlMnOpQrS

# Telegram ID của admin
ADMIN_ID=123456789

# Ngân hàng (tra mã BIN: https://www.vietqr.io/danh-sach-ngan-hang)
BANK_BIN=970422
BANK_ACCOUNT=1234567890
BANK_ACCOUNT_NAME=NGUYEN VAN A
BANK_NAME=MB

# Thông tin shop
SHOP_NAME=My Shop
SUPPORT_CONTACT=@your_username
```

### 4️⃣ Chạy bot

```bash
npm start
```

> 💡 Dev mode (auto-restart): `npm run dev`

## 📋 Danh sách lệnh

<details>
<summary><b>👤 Lệnh người dùng</b></summary>

| Lệnh | Mô tả |
|-------|--------|
| `/start` | 🔄 Bắt đầu / Khởi động lại |
| `/menu` | 👤 Thông tin tài khoản |
| `/product` | 📦 Danh sách sản phẩm |
| `/nap [số tiền]` | 💰 Nạp số dư |
| `/checkpay` | 🔍 Kiểm tra thanh toán |
| `/support` | 🆘 Hỗ trợ |
| `/myid` | 🆔 Lấy Telegram ID |

</details>

<details>
<summary><b>🔧 Lệnh Admin</b></summary>

| Lệnh | Mô tả |
|-------|--------|
| `/admin` | 📊 Admin panel tổng quan |
| **Sản phẩm** | |
| `/listproduct` | Xem tất cả sản phẩm |
| `/addproduct catID \| tên \| giá` | Thêm sản phẩm mới |
| `/editprice ID giá` | Sửa giá |
| `/editname ID tên` | Sửa tên |
| `/toggleproduct ID` | Bật/tắt sản phẩm |
| `/deleteproduct ID` | Xóa sản phẩm |
| `/addcategory tên \| emoji` | Thêm danh mục |
| **Kho hàng** | |
| `/addstock ID` | Thêm tài khoản vào kho |
| `/viewstock ID` | Xem kho sản phẩm |
| `/clearstock ID` | Xóa kho chưa bán |
| **Đơn hàng** | |
| `/confirm orderID` | ✅ Xác nhận & giao hàng |
| `/pending` | Xem đơn chờ |
| `/cancelorder orderID` | Hủy đơn |
| `/orders` | Đơn hàng gần đây |
| **Khác** | |
| `/stats` | Thống kê chi tiết |
| `/users` | Danh sách users |
| `/broadcast` | Gửi thông báo all users |
| `/sync` | Đồng bộ Google Sheet |
| `/setbank` | Xem thông tin ngân hàng |
| `/setshop` | Xem/sửa thông tin shop |

</details>

## 📦 Thêm hàng vào kho

```bash
# Bước 1: Gửi lệnh với product ID
/addstock 1

# Bước 2: Gửi danh sách tài khoản (mỗi dòng 1 cái)
email1@example.com|password1|extra_info1
email2@example.com|password2|extra_info2
```

## 📊 Google Sheet Sync (tùy chọn)

Đồng bộ danh sách sản phẩm tự động từ Google Sheet:

| Cột | Nội dung |
|-----|----------|
| A | ID |
| B | Tên sản phẩm |
| C | Giá bán |
| D | Đơn vị |
| E | Số lượng trong kho |
| F | Còn hàng (TRUE/FALSE) |
| G | Link liên hệ (Zalo...) |
| H | Ghi chú / Khuyến mãi |

**Cách setup:**
1. **File → Chia sẻ → Xuất bản lên web → Xuất bản**
2. Copy Sheet ID từ URL: `docs.google.com/spreadsheets/d/[SHEET_ID]/edit`
3. Thêm vào `.env`:
```env
GOOGLE_SHEET_ID=your_sheet_id
SHEET_SYNC_INTERVAL=5
```

## 🏦 Hỗ trợ 2 ngân hàng

Thêm ngân hàng thứ 2 vào `.env` để khách được chọn:

```env
BANK2_BIN=970436
BANK2_ACCOUNT=9876543210
BANK2_ACCOUNT_NAME=NGUYEN VAN A
BANK2_NAME=VCB
```

## 🛠 Tech Stack

| Công nghệ | Mô tả |
|-----------|--------|
| [Node.js](https://nodejs.org/) | Runtime JavaScript |
| [Telegraf v4](https://github.com/telegraf/telegraf) | Telegram Bot Framework |
| [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) | SQLite database |
| [VietQR API](https://vietqr.io/) | Tạo mã QR thanh toán |
| [nanoid](https://github.com/ai/nanoid) | Tạo mã thanh toán unique |

## 📁 Cấu trúc dự án

```
telegram-shop-bot/
├── .env.example          # Mẫu cấu hình (copy → .env)
├── package.json          # Dependencies
├── LICENSE               # MIT License
├── data/                 # SQLite database (tự tạo)
└── src/
    ├── bot.js            # 🚀 Entry point
    ├── config.js         # ⚙️ Load cấu hình từ .env
    ├── database.js       # 💾 Schema + seed data
    ├── commands/          # 📋 Lệnh user
    │   ├── start.js
    │   ├── menu.js
    │   ├── product.js
    │   ├── nap.js
    │   ├── checkpay.js
    │   ├── support.js
    │   └── myid.js
    ├── handlers/          # ⚡ Xử lý callback & admin
    │   ├── adminActions.js
    │   ├── paymentConfirm.js
    │   ├── productSelect.js
    │   └── quantitySelect.js
    ├── services/          # 🔧 Business logic
    │   ├── orderService.js
    │   ├── paymentService.js
    │   ├── productService.js
    │   ├── sheetSync.js
    │   └── userService.js
    └── utils/             # 🎨 Keyboard & messages
        ├── keyboard.js
        └── messages.js
```

## 📞 Liên hệ & Hỗ trợ

Nếu cần hỗ trợ cài đặt, tùy chỉnh, hoặc có câu hỏi:

| Kênh | Liên hệ |
|------|---------|
| 💬 **Telegram** | [@Sooson03](https://t.me/Sooson03) |
| 📱 **Zalo** | [Liên hệ Sơn](https://zalo.me/0866090529) |
| 🐛 **Bug Report** | [Mở Issue](https://github.com/hoangson1512/telegram-shop-bot/issues) |

## 🤝 Đóng góp

Pull requests luôn được chào đón! Với thay đổi lớn, vui lòng mở issue trước.

## 📄 License

[MIT](LICENSE). Phiên bản này do Sơn ([hoangson1512](https://github.com/hoangson1512)) phát triển và quản lý.

Dựa trên mã nguồn gốc của [kentzu213](https://github.com/kentzu213/telegram-shop-bot). Thông báo bản quyền được giữ trong `LICENSE`.

---

<p align="center">
  Nếu project hữu ích, hãy ⭐ <b>star</b> repo nhé!<br/>
  💬 Liên hệ: <a href="https://t.me/Sooson03">@Sooson03</a> | 📱 <a href="https://zalo.me/0866090529">Zalo của Sơn</a>
</p>


## Triển khai VPS Linux

Bản mã nguồn này được kiểm thử bằng Node.js 24 LTS. Hai shop chạy hai tiến trình, mỗi shop có file cấu hình, database, tài khoản CMS, kho, ví nhận tiền và sao lưu riêng. Thay đổi trên `main` chỉ được áp dụng cho VPS sau khi triển khai và khởi động lại dịch vụ của shop đó.

### Chuẩn bị máy chủ

Chuẩn bị Node.js 24 LTS, Git và Caddy trên VPS Linux có systemd. Dùng deploy key GitHub chỉ đọc để clone repo riêng tư vào `/opt/shop-bot`, checkout đúng phiên bản đã kiểm thử rồi chạy `npm ci --omit=dev`. Cài thêm Python 3 và bộ công cụ biên dịch nếu thư viện SQLite cần biên dịch tại máy chủ. Tài khoản chạy bot cần đọc được mã nguồn và thư viện trong `/opt/shop-bot`.

Các bước bên dưới là mẫu cho shop `pikapu`. Shop `aiera` dùng tên người dùng, file cấu hình và thư mục dữ liệu tương ứng. Nếu hai shop cùng một máy, dùng cổng CMS và cổng khóa khác nhau.

### Cấu hình và dữ liệu riêng

Tạo tài khoản dịch vụ `shopbot-pikapu` có nhóm cùng tên, thư mục dữ liệu `/var/lib/shop-bot/pikapu`, thư mục nhật ký `/var/log/shop-bot/pikapu` và file `/etc/shop-bot/pikapu.env`. Chủ sở hữu file cấu hình là `root`, nhóm `shopbot-pikapu`, quyền `640`. Hai thư mục dữ liệu và nhật ký thuộc `shopbot-pikapu`, quyền `700`.

Điền token thật và các giá trị riêng trực tiếp trên VPS. Mẫu tối thiểu được đặt trong file cấu hình riêng.

```dotenv
BOT_TOKEN=DIEN_TOKEN_BOT_CUA_SHOP
ADMIN_ID=DIEN_ID_CHU_SHOP
SHOP_NAME=Shop Pikapu
DB_PATH=/var/lib/shop-bot/pikapu/shop.db
BACKUP_DIR=/var/lib/shop-bot/pikapu/backups
BOT_LOG=/var/log/shop-bot/pikapu/bot.log
BACKUP_PASSPHRASE=your_unique_backup_passphrase
CMS_HOST=127.0.0.1
CMS_PORT=3100
CMS_BASE_URL=https://cms.example.com
CMS_TRUST_PROXY=1
BOT_LOCK_PORT=3199
SEED_SAMPLE=0
TZ=Asia/Ho_Chi_Minh
NODE_ENV=production
```

`BOT_ENV_FILE` được đặt khi chạy tiến trình. Nếu thiếu file, đường dẫn dữ liệu không rõ ràng hoặc cổng bị cấu hình sai, bot sẽ báo lỗi. Cấu hình profile không đọc bổ sung `.env` của mã nguồn chung.

Với shop mới, tạo tài khoản CMS bằng lệnh dưới đây sau khi đã tạo thư mục dữ liệu. Nhập mật khẩu khi được hỏi.

```bash
cd /opt/shop-bot
sudo -u shopbot-pikapu env BOT_ENV_FILE=/etc/shop-bot/pikapu.env node scripts/cms-create-owner.js
```

Với shop đang bán hàng, chuyển đúng bản sao lưu đã xác minh sang VPS trong lúc bot nguồn đã dừng, phục hồi vào đường dẫn `DB_PATH`, rồi kiểm tra tài khoản CMS và cấu hình hiện có. Mật khẩu giải mã lấy từ cấu hình shop qua `BOT_ENV_FILE`. Mỗi token chỉ chạy ở một nơi tại một thời điểm.

### Dịch vụ tự khởi động

Lưu mẫu sau thành `/etc/systemd/system/shop-bot@.service`. Kiểm tra `command -v node` và sửa `ExecStart` theo đường dẫn Node.js thực tế trên VPS.

```ini
[Unit]
Description=Telegram shop bot %i
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=shopbot-%i
Group=shopbot-%i
WorkingDirectory=/opt/shop-bot
Environment=BOT_ENV_FILE=/etc/shop-bot/%i.env
EnvironmentFile=/etc/shop-bot/%i.env
ExecStart=/usr/bin/node /opt/shop-bot/src/bot.js
Restart=on-failure
RestartSec=10
RestartPreventExitStatus=2
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/shop-bot/%i /var/log/shop-bot/%i

[Install]
WantedBy=multi-user.target
```

Sau khi kiểm tra cấu hình và dữ liệu, bật riêng shop được triển khai.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now shop-bot@pikapu
sudo systemctl status shop-bot@pikapu
sudo journalctl -u shop-bot@pikapu -n 50 --no-pager
```

### Domain và HTTPS

Trỏ DNS của domain CMS về VPS, mở cổng 80/443 cho Caddy. Cổng 3100 của CMS và 3199 của khóa bot chỉ nghe nội bộ. Thêm nội dung sau vào Caddyfile, thay domain mẫu bằng domain thực.

```caddyfile
cms.example.com {
    reverse_proxy 127.0.0.1:3100
}
```

Kiểm tra cấu hình Caddy rồi reload dịch vụ Caddy. Mở CMS qua HTTPS, kiểm tra đăng nhập, cài đặt thanh toán, sao lưu và mục Kiểm thử bot với tài khoản thử.

### Cập nhật phiên bản

1. Kiểm thử bản sửa bằng `npm ci` và `npm test` trên máy phát triển. Ghi lại commit mới và commit đang chạy của từng VPS.
2. Trên shop cần cập nhật, bật bảo trì để ngừng đơn mua mới, đợi tác vụ đang xử lý hoàn tất và sao lưu dữ liệu.
3. Dừng đúng dịch vụ của shop. Khi hai shop dùng chung thư mục mã nguồn trên cùng máy, dừng cả hai trước khi thay mã hoặc thư viện; cập nhật ở thời điểm đã thống nhất.
4. Checkout đúng commit đã duyệt, chạy `npm ci --omit=dev`, rồi bật lại dịch vụ.
5. Kiểm tra nhật ký, đăng nhập CMS, số tiền và trạng thái các đơn chờ, thử menu rồi mở bán lại.

Khi cần quay lại phiên bản trước, kiểm tra sự tương thích của database sau nâng cấp. Bản sao lưu trước cập nhật và commit trước cập nhật cần được giữ để có thể phục hồi đúng cặp. Các nút `.vbs` trong thư mục Điều khiển bot phục vụ Windows; VPS Linux dùng dịch vụ systemd ở trên.

Tài liệu tham khảo chính thức [Node.js](https://nodejs.org/en/about/previous-releases), [dịch vụ systemd](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) và [reverse proxy Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy).


## Thông báo phiên bản mới cho CMS và Telegram

Tính năng kiểm tra bản phát hành chính thức của nhánh `main` và nhánh riêng đúng shop đã cấu hình, hiển thị trên CMS cho tài khoản chủ shop và gửi Telegram tới các chủ shop đang hoạt động đã gắn ID. Nhân viên và khách hàng không nhận thông báo này. Bot kiểm tra sau 30 giây khởi động và mỗi 6 giờ; chủ shop có thể bấm Cài đặt → Phiên bản và cập nhật → Kiểm tra phiên bản ngay.

### Bật kiểm tra trên từng shop

Tạo fine-grained token GitHub cho đúng repo, cấp quyền **Contents → Read-only**, rồi đặt `RELEASE_GITHUB_TOKEN` trong file cấu hình riêng của shop. Token này dùng cho API đọc bản phát hành; deploy key SSH đang dùng để clone mã nguồn phục vụ một chức năng khác. Chọn thời hạn và lưu token theo từng VPS để dễ thu hồi khi cần. CMS chỉ hiện trạng thái cấu hình, không hiện token.

`RELEASE_REPOSITORY` mặc định là `hoangson1512/telegram-shop-bot`. Phiên bản đang chạy được đọc một lần từ `package.json` khi tiến trình khởi động. `APP_VERSION` là phiên bản chung đã gộp vào bản đang chạy, dạng `1.2.3`; mặc định lấy từ `package.json`. Bản riêng giữ số phiên bản độc lập trong `RELEASE_SHOP_VERSION`.

Cấu hình nhận diện ở mỗi VPS.

| Shop | RELEASE_SHOP | Luồng nhận thông báo |
|---|---|---|
| Pikapu | `shop-pikapu` | `main` và `shop-pikapu` |
| Aiera | `shop-aiera` | `main` và `shop-aiera` |
| Chưa đặt | Để trống | `main` |

Đặt `RELEASE_SHOP_VERSION=0.0.0` nếu chưa triển khai Release riêng nào. Sau khi triển khai bản riêng, đặt đúng phiên bản riêng đã cài trong cấu hình VPS. Các giá trị này được đọc khi tiến trình khởi động. CMS hiển thị cả phiên bản chung và phiên bản riêng để kiểm tra.

### Phát hành bản chung đã kiểm thử

1. Hoàn tất sửa đổi chung trên `main`. Tăng phiên bản trong `package.json` và `package-lock.json`, ví dụ bằng `npm version patch --no-git-tag-version`.
2. Chạy `npm test` trên đúng bản sẽ phát hành. Kiểm tra các luồng liên quan và ghi rõ thay đổi trong ghi chú.
3. Commit, push lên `main`, rồi tạo GitHub Release với tag đúng phiên bản, ví dụ `v1.0.1`, Target chọn `main`.
4. Đặt dấu `[shop-bot-tested]` trong ghi chú phát hành sau khi đã kiểm thử. Chọn bản chính thức, bỏ chọn pre-release, rồi Publish release.

Mẫu ghi chú phát hành để Sơn chỉnh theo thay đổi thực tế.

```text
[shop-bot-tested]
Phiên bản 1.0.1
- Các thay đổi đã hoàn tất.
- Phạm vi đã kiểm thử và lưu ý trước khi triển khai.
```

Bản chung dùng tag `v1.2.3` / `1.2.3` và Target `main`.

### Phát hành bản riêng đã kiểm thử

Sửa và kiểm thử trên nhánh riêng được chọn. Giữ phiên bản chung trong `package.json` theo bản `main` đã gộp, tăng số phiên bản riêng qua tag của shop.

| Loại | Target | Tag mẫu |
|---|---|---|
| Chung | `main` | `v1.0.1` |
| Riêng Pikapu | `shop-pikapu` | `shop-pikapu-v1.0.1` |
| Riêng Aiera | `shop-aiera` | `shop-aiera-v1.0.1` |

Ghi chú bản riêng cũng cần `[shop-bot-tested]`. Tag phải có đúng tên shop tương ứng với Target. Tên tag có tiền tố giúp hai shop phát hành cùng số phiên bản mà không trùng tag trong repo.

Sau khi chủ shop chọn triển khai, `RELEASE_SHOP_VERSION` phản ánh bản riêng đã cài. Nếu trước đây nhánh riêng đã đổi số phiên bản trong `package.json` sang một hệ thống đánh số khác, đặt thêm `APP_VERSION` đúng phiên bản chung đã gộp để vẫn nhận được bản chung mới. Việc tải mã, gộp nhánh và triển khai vẫn do người vận hành thực hiện.

Bot chỉ xét Release đã Publish, không phải draft/pre-release và có dấu xác nhận trên; Target phải là `main` hoặc đúng `RELEASE_SHOP`, và tag phải theo bảng tương ứng. Bản chung và bản riêng được so sánh riêng với phiên bản đã cài, hiển thị riêng trên CMS và ghi nhận thông báo riêng. Dấu này xác nhận việc Sơn đã kiểm thử thủ công, không thay thế kết quả kiểm thử. Đẩy commit mới hoặc lưu bản nháp sẽ không kích hoạt thông báo phiên bản mới.

Mỗi chủ shop được ghi nhận riêng sau khi Telegram chấp nhận tin; cùng phiên bản sẽ không bị nhắc lại ở các lần kiểm tra bình thường hoặc khi khởi động lại. Nếu Telegram từ chối, CMS báo lỗi và thử lại ở lần kiểm tra sau. Lỗi GitHub được hiển thị trên CMS, metadata đã đọc trước đó vẫn được giữ để tham khảo. Một sự cố xảy ra ngay giữa lúc gửi Telegram và ghi nhận kết quả vẫn có thể khiến thông báo được gửi lại.

Tính năng đọc metadata bản phát hành và lưu trạng thái thông báo. Nó không tải source, đổi nhánh, cài thư viện hoặc khởi động lại dịch vụ. Chủ shop quyết định thời điểm cập nhật theo quy trình VPS ở trên. Tham khảo quyền API tại [GitHub Releases](https://docs.github.com/en/rest/releases/releases#list-releases).
