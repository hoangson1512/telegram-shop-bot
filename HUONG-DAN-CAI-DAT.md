# Hướng dẫn cài Shop Bot (cho người mới, không cần biết lập trình)

Bot bán hàng tự động trên Telegram: khách chọn sản phẩm → quét QR chuyển khoản → bot **tự xác nhận tiền qua Gmail** và **tự giao hàng**.
Có trang quản lý trên máy để thêm sản phẩm, nhập kho, xem đơn, doanh thu, lợi nhuận, bảo hành, ví khách.

Thời gian cài: khoảng **30–45 phút** lần đầu.

---

## Cần chuẩn bị
- Máy tính **Windows 10/11**, có Internet. Bot chạy khi máy bật (muốn chạy 24/7 thì sau này đưa lên VPS).
- **Telegram** trên điện thoại hoặc máy tính.
- Một **Gmail riêng cho shop** (khuyên dùng Gmail mới, chỉ để nhận email ngân hàng).
- **Tài khoản ngân hàng** có bật **thông báo biến động số dư qua email** (gửi về Gmail ở trên).

---

## Bước 1 — Cài Node.js (1 lần)
1. Vào **https://nodejs.org** → tải bản **LTS** → cài, bấm **Next** đến hết.
2. Giải nén file `ShopBot-....zip` vào một chỗ cố định, ví dụ `D:\ShopBot` (đừng để trong thư mục Downloads tạm).

## Bước 2 — Cài thư viện (1 lần)
Mở thư mục `D:\ShopBot\Dieu khien bot` → bấm đúp **`0. Cai dat lan dau`** → đợi chữ **XONG** (1–3 phút) → bấm phím bất kỳ.

> Máy báo chưa có Node.js: làm lại Bước 1.

## Bước 3 — Tạo bot Telegram
1. Trên Telegram, tìm **@BotFather** → gõ `/newbot`.
2. Đặt **tên bot** (tên này sẽ là tên shop nếu bạn chưa đặt tên khác) và **username** (phải kết thúc bằng `bot`, ví dụ `tenshop_bot`).
3. BotFather gửi **token** dạng `123456789:AAH...`. **Không gửi token cho ai.**
4. Tìm **@userinfobot** → bấm Start → nó cho bạn **ID Telegram** (một dãy số). Đây là ID của **chủ shop**.

## Bước 4 — Cài đặt ban đầu (1 lần)
Bấm đúp **`7. Cai dat ban dau`** → trình duyệt mở trang cài đặt:
- **Token bot**: dán token ở Bước 3.
- **ID Telegram của chủ shop**: dán ID ở Bước 3.
- **Mật khẩu sao lưu** (ít nhất 12 ký tự) — **ghi ra giấy cất kỹ**, mất là không mở được bản sao lưu.

Bấm **Lưu**. Thông tin bí mật được cất riêng (không nằm trong thư mục bot) và chỉ tài khoản Windows của bạn đọc được.

## Bước 5 — Chạy bot
1. Bấm đúp **`1. Chay bot`** → đợi 20 giây.
2. Trên Telegram, mở bot của bạn → bấm **Start** (để bot nhắn được cho bạn).
3. Bấm đúp **`3. Mo trang quan ly`** → nhập **ID Telegram chủ shop** → **Gửi mã qua Telegram** → nhập mã 6 số bot gửi → vào trang quản lý.

## Bước 6 — Cài đặt trên trang quản lý (menu **⚙️ Cài đặt**)
1. **Thông tin shop**: tên shop, Telegram hỗ trợ (vd. `@ten_admin`), link Zalo (nếu có).
2. **Ngân hàng nhận tiền**: chọn ngân hàng, số tài khoản, tên chủ tài khoản → **quét "QR thử" bằng app ngân hàng** để chắc chắn đúng tên bạn.
   Ô **"Email ngân hàng gửi thông báo"**: tên miền email mà ngân hàng gửi báo biến động (vd. `timo.vn`, `vietcombank.com.vn`). Xem trong một email báo biến động bất kỳ, phần người gửi.
3. **Gmail tự xác nhận thanh toán**:
   - Bật **xác minh 2 bước** cho Gmail: https://myaccount.google.com/security
   - Tạo **mật khẩu ứng dụng**: https://myaccount.google.com/apppasswords → đặt tên "Shop Bot" → Google cho 16 chữ cái.
   - Điền địa chỉ Gmail + dán 16 chữ cái đó.
4. **Đọc email ngân hàng**: dán thử một email báo **tiền vào** thật của ngân hàng bạn vào ô **"Thử đọc email"** → bấm **Thử đọc**.
   - Thấy **số tiền đúng** là xong.
   - **"Không đọc được"**: gõ **chữ đứng ngay trước số tiền** trong email đó (vd. `Số tiền GD`) vào ô bên cạnh → Lưu → thử lại.

Các thay đổi quan trọng (ngân hàng, Gmail, ID admin, cách đọc email, điều chỉnh ví khách) phải **xác nhận bằng mã Telegram**: bấm **📱 Gửi mã qua Telegram** rồi nhập mã.

## Bước 7 — Thêm sản phẩm và bán thử
1. Menu **📦 Sản phẩm** → **＋ Thêm sản phẩm**: tên, giá, loại (Tài khoản / Mã kích hoạt / Link nâng cấp), hướng dẫn gửi khách, số ngày bảo hành, giá vốn (để tính lãi).
2. Bấm **Kho** cạnh sản phẩm → dán hàng, **mỗi dòng một tài khoản/mã/link** → Thêm hàng.
3. **Mua thử**: tạo sản phẩm "Hàng test" giá 2.000đ, dùng **một tài khoản Telegram khác** mua → quét QR chuyển khoản → khoảng 1 phút sau khách phải **tự nhận được hàng**.

Chạy đúng là bạn bán được rồi. 🎉

---

## Dùng hằng ngày
Mọi nút nằm trong thư mục **`Dieu khien bot`** — xem file **`0. DOC TRUOC`**. Hướng dẫn chi tiết cho chủ shop: `docs\huong-dan-chu-shop.md`.

- Muốn bot tự chạy khi mở máy: bấm **`4. Bat tu chay khi mo may`**.
- Máy chạy bot **không được ngủ**: Settings → System → Power & sleep → Sleep: **Never**.
- Đặt **mật khẩu đăng nhập Windows** cho máy chạy bot.

## Sự cố thường gặp
| Hiện tượng | Cách xử lý |
|---|---|
| Bot không trả lời | Bấm `1. Chay bot`, đợi 1 phút. Vẫn không được: bấm `6. Xem nhat ky bot`, chụp vài dòng cuối gửi kỹ thuật. |
| Không nhận được mã đăng nhập | Đã bấm **Start** với bot chưa? ID nhập đúng ID chủ shop ở Bước 4 chưa? Bot đang chạy chưa? |
| Khách chuyển khoản mà bot không tự giao | Cài đặt → Đọc email ngân hàng → dán email đó vào "Thử đọc email". Kiểm tra Gmail + "Email ngân hàng gửi thông báo". Tạm thời giao tay: Đơn hàng → đơn đó → **Xác nhận & giao**. |
| Khách quên ghi nội dung chuyển khoản | Bot báo "Tiền vào KHÔNG có mã đơn". Vào **Giao dịch** → nhập ID khách → **Cộng vào ví khách**. |
| Đổi token bot / mật khẩu sao lưu | Bấm `7. Cai dat ban dau`, rồi `2. Dung bot` → `1. Chay bot`. |

## Giấy phép
Phiên bản này do Sơn ([hoangson1512](https://github.com/hoangson1512)) phát triển và quản lý tại [repo riêng của Sơn](https://github.com/hoangson1512/telegram-shop-bot).

Dựa trên mã nguồn mở [telegram-shop-bot](https://github.com/kentzu213/telegram-shop-bot) của kentzu213, giấy phép **MIT** (xem file `LICENSE`).
Được dùng, sửa, chia sẻ tự do; khi chia sẻ phải **giữ nguyên file LICENSE**.
