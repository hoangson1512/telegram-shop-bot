# Hướng dẫn dùng trang quản lý (CMS)

Trang quản lý chạy cùng bot. Bật bot là có trang quản lý, mọi thay đổi trên trang được bot dùng **ngay**.

## 1. Lần đầu: tạo tài khoản chủ shop
Trên máy chạy bot, mở cửa sổ lệnh trong thư mục bot (`D:\Bot_tele`) và chạy:
```
npm run cms:tao-chu-shop
```
Nhập tên đăng nhập và mật khẩu (tối thiểu 10 ký tự; khi gõ mật khẩu chỉ hiện dấu `*`). Không có trang "đăng ký" công khai, nên chỉ người có quyền vào máy mới tạo được chủ shop.

## 2. Mở trang quản lý
Mở trình duyệt **trên máy chạy bot**: <http://127.0.0.1:3100>. Đăng nhập bằng tài khoản vừa tạo.

> Trang chỉ mở được trên máy này. Muốn mở từ điện thoại hay máy khác phải đưa lên web có HTTPS (xem mục 6).

## 3. Các mục trong menu
| Mục | Làm gì | Nhân viên |
|---|---|---|
| **Dashboard** | Đơn đã giao hôm nay, doanh thu, đơn chờ, hàng sắp hết, tình trạng bot | Không thấy doanh thu |
| **Danh mục** | Thêm/sửa/xóa nhóm sản phẩm | Chỉ xem |
| **Sản phẩm** | Sửa tên, giá, loại, bật/tắt bán, hướng dẫn sau khi mua. Nút 📦 để vào kho | Chỉ sửa hướng dẫn |
| **Kho** (nút 📦) | Dán danh sách tài khoản hoặc chọn file `.txt` (mỗi dòng một tài khoản). Dòng trùng tự bỏ qua | Thêm được, **không xem được nội dung** |
| **Người dùng** | Khách: ID Telegram, đã mua gì, số đơn, tổng tiền; nhắn riêng cho khách | Không thấy tổng tiền |
| **Đơn hàng** | Lọc, tìm theo ID khách/mã đơn; **Xác nhận & giao hàng**, **Hủy**, **Gửi lại hàng**; xuất Excel (CSV) | Thấy đơn chờ và đơn mình xử lý |
| **Giao dịch** | Tiền vào khớp từ email ngân hàng, để đối soát | Không |
| **Nhân viên** | Tạo tài khoản, khóa, đặt lại mật khẩu, đổi cấp | Không |
| **Cài đặt** | Tên shop, liên hệ Telegram, link Zalo, thời hạn đơn; **Tạm dừng bán**; **Sao lưu ngay**; **Gửi thông báo cho khách**; nhật ký thao tác | Không |

## 4. Điều khiển bot từ trang quản lý
- **Tạm dừng bán** (Cài đặt): khách bấm mua sẽ thấy lời nhắn bảo trì. Đơn đã chuyển khoản vẫn được giao tự động.
- **Xác nhận đơn** (Đơn hàng → Xem): bot gửi tài khoản cho khách ngay trong Telegram. Chỉ bấm khi đã thấy tiền vào ngân hàng.
- **Gửi lại hàng**: khi khách làm mất tin nhắn hoặc lần gửi trước thất bại.
- **Gửi thông báo cho khách**: soạn → xem trước số người nhận → xác nhận. Bot gửi chậm (20 tin/giây) để không bị Telegram chặn; kết quả báo về Telegram của chủ shop.
- **Sao lưu ngay**: tạo bản sao lưu mã hoá và gửi vào chat sao lưu.

## 5. Thêm nhân viên
1. Nhân viên mở bot, gõ `/myid` để lấy ID Telegram, gửi cho bạn.
2. Vào **Nhân viên** → nhập tên đăng nhập, mật khẩu, ID Telegram → **Tạo tài khoản**.
3. Gửi tên đăng nhập và mật khẩu cho nhân viên qua kênh riêng. Nhân viên có ID Telegram sẽ nhận tin báo đơn mới.
4. Nghỉ việc: bấm **Khóa** → họ bị đăng xuất ngay.

## 6. An toàn
- Mật khẩu được mã hoá; đăng nhập sai 5 lần sẽ bị khóa 15 phút.
- Mọi thao tác quan trọng được ghi **nhật ký** (Cài đặt → Nhật ký), không ghi mật khẩu hay nội dung kho.
- **Khi đưa lên web**: cần VPS, tên miền, HTTPS. **Giữ `CMS_HOST=127.0.0.1`**, cài Caddy hoặc nginx trên cùng máy để nhận HTTPS rồi chuyển vào cổng 3100, sau đó đặt `CMS_BASE_URL=https://...` và `CMS_TRUST_PROXY=1` trong `.env`. Nếu mở ra mạng mà chưa có HTTPS, hoặc bật `CMS_TRUST_PROXY` khi CMS nghe trên địa chỉ công khai, trang quản lý **tự từ chối khởi động**. Trước khi đưa lên web nên cập nhật các thư viện có lỗ hổng (`npm audit fix`) và bật xác minh 2 bước (sẽ làm sau).

## 7. Khi có sự cố
- Không mở được trang: xem bot có đang chạy không và dòng `🖥️ CMS chạy tại http://127.0.0.1:3100` trong log (`bot.log`).
- Quên mật khẩu chủ shop: một chủ shop khác đặt lại ở mục Nhân viên; nếu chỉ có một chủ shop, chạy `npm run cms:tao-chu-shop -- --them` để tạo thêm chủ shop rồi đặt lại.
