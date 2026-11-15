# Thiết kế: Quản lý nhiều người (Chủ shop + Nhân viên) và bảng quản lý Google Sheet

Ngày: 2026-11-14 · Trạng thái: **CHỜ BẠN DUYỆT** (chưa viết code)

## 1. Ý định và lý do

Shop sẽ có thêm người cùng làm việc, vì người hợp tác với chủ shop được vào bán tài khoản. Hiện bot chỉ biết **một** quản trị viên (`ADMIN_ID`), nên không thể giao việc mà vẫn giữ được các thứ nhạy cảm (doanh thu, ngân hàng, sao lưu, xóa dữ liệu).

Chủ shop là người không chuyên kỹ thuật, cần một cách quản lý **dễ hiểu, dễ giao quyền, an toàn**, và muốn xem báo cáo doanh thu cùng sửa giá ngay trên bảng tính.

## 2. Mục tiêu / Không làm / Điều phải tránh

**Mục tiêu**
- Có hai cấp: **Chủ shop** (toàn quyền) và **Nhân viên** (làm việc hằng ngày, quyền hạn chế).
- Chủ shop thêm hoặc bớt nhân viên ngay trong Telegram, không cần sửa file.
- Biết **ai đã làm gì** (xác nhận đơn, thêm hàng...) để đối soát.
- Google Sheet có **báo cáo** (đơn, doanh thu theo ngày, tồn kho) và **bảng sản phẩm** để sửa giá, tên.

**Không làm trong dự án này** (đưa vào danh sách "Cập nhật mở rộng", xem `docs/cap-nhat-mo-rong.md`)
- Trang web quản lý riêng (CMS thật).
- Mỗi đối tác một gian hàng riêng (kho và doanh thu tách biệt).
- Bảo hành, khuyến mãi thật, nạp số dư, cảnh báo hết hàng/báo doanh thu hằng ngày, `/donhang`: các dự án riêng, làm sau.

**Điều phải tránh**
- Nhân viên thấy hay mang đi được mật khẩu hàng tồn nhiều hơn mức cần thiết.
- Đưa tài khoản/mật khẩu hàng lên Google Sheet.
- Một nhân viên tự nâng quyền hay thêm người khác.
- Mất quyền chủ shop (không bao giờ khóa chủ shop ra ngoài).

## 3. Ràng buộc

- Giữ SQLite làm cơ sở dữ liệu chính; Google Sheet chỉ là **bảng xem và nhập liệu** (đã bàn ở trước).
- Chưa có VPS, nên **không** mở cổng web; mọi thứ chạy qua Telegram và API Google.
- Bot hiện có 8 chỗ kiểm tra quyền trong `adminActions.js`, 5 trong `quantitySelect.js`, và thông báo gửi về `ADMIN_ID` trong `emailPayment.js`, `paymentConfirm.js`, `backupService.js`, `bot.js`. Tất cả phải đi qua một hàm kiểm tra quyền chung.
- Người dùng không chuyên: lời nhắn trong bot và hướng dẫn thiết lập phải bằng tiếng Việt đơn giản.

## 4. Các cách đã cân nhắc

| Cách | Ưu | Nhược | Kết quả |
|---|---|---|---|
| **1. Quản lý trong Telegram** | Không cần máy chủ, an toàn, nhanh | Xem bảng dài bất tiện | **Chọn** (cho việc hằng ngày) |
| **2. Google Sheet làm bảng quản lý** | Phân quyền bằng chia sẻ Sheet, dễ dùng | Không có nút bấm, không chứa dữ liệu nhạy cảm | **Chọn** (cho báo cáo và sửa giá) |
| **3. Trang web CMS riêng** | Trải nghiệm tốt nhất | Cần tên miền, VPS, HTTPS, đăng nhập 2 bước; mở thêm cổng bị tấn công | **Để sau** (cập nhật mở rộng) |

Phân quyền kiểu "mỗi đối tác một gian hàng" (C) bị loại: quá phức tạp so với nhu cầu hiện tại. Thiết kế dưới đây không chặn đường lên C sau này.

## 5. Thiết kế

### 5.1 Hai cấp quyền

Chủ shop là `ADMIN_ID` trong `.env` (không bao giờ bị xóa hay khóa). Nhân viên được lưu trong database (bảng `staff`: Telegram ID, tên, ngày thêm, ai thêm, còn hoạt động không).

| Việc | Chủ shop | Nhân viên |
|---|---|---|
| Xác nhận đơn, giao hàng, `/resend`, `/confirm` | ✅ | ✅ |
| Xem đơn chờ (`/pending`) | ✅ | ✅ |
| Xem lịch sử đơn, danh sách khách | ✅ (tất cả) | ✅ chỉ đơn **do mình xử lý** và đơn chờ |
| Thêm hàng vào kho, xem số lượng tồn | ✅ | ✅ |
| Xem **nội dung** kho (mật khẩu hàng chưa bán) | ✅ | ❌ |
| Viết hướng dẫn sản phẩm (`/setguide`) | ✅ | ✅ |
| Sửa giá, tên, bật/tắt sản phẩm | ✅ | ❌ |
| Thêm/xóa sản phẩm, xóa kho | ✅ | ❌ |
| Hủy đơn của khách | ✅ | ✅ (đơn đang chờ) |
| Xem doanh thu tổng, thống kê | ✅ | ❌ |
| Ngân hàng, thông tin shop, `/broadcast` | ✅ | ❌ |
| Sao lưu, `/backup` | ✅ | ❌ |
| Thêm/bớt nhân viên (`/addstaff`, `/removestaff`, `/staff`) | ✅ | ❌ |

### 5.2 Thêm và bớt nhân viên (dễ cho người không chuyên)
- Nhân viên mở bot, gõ `/myid` để lấy số ID (đã có sẵn), gửi cho chủ shop.
- Chủ shop gõ `/addstaff 123456789 Tên nhân viên`. Bot báo cho nhân viên "bạn đã được thêm", kèm danh sách việc được làm.
- `/removestaff 123456789` thu hồi quyền ngay. `/staff` xem danh sách.
- Nhân viên **không** tự thêm hay nâng quyền được.

### 5.3 Ai nhận thông báo
- **Đơn mới, hàng giao thất bại, đơn cần giao tay:** chủ shop và **mọi nhân viên đang hoạt động**.
- **Lỗi Gmail, lỗi sao lưu, tin nhắn quyết toán:** chỉ chủ shop.
- Chống trùng việc: khi một người xác nhận đơn, các tin khác của đơn đó được cập nhật thành "đã xử lý bởi ...".

### 5.4 Ghi nhận ai làm gì
- Đơn có thêm cột `handled_by` (người xác nhận/giao).
- Có nhật ký thao tác (`audit_log`): thời gian, người làm, việc gì (xác nhận, hủy, thêm hàng, `/resend`, sửa hướng dẫn...). Chủ shop xem bằng `/nhatky`.
- Nhật ký **không** ghi nội dung mật khẩu.

### 5.5 Google Sheet làm bảng quản lý
Dùng **một bảng tính duy nhất** có các tab, bot truy cập bằng **tài khoản dịch vụ Google** (người dùng chia sẻ Sheet cho nó như chia sẻ cho một người):

| Tab | Ai ghi | Nội dung |
|---|---|---|
| **Sản phẩm** | Chủ shop sửa tay | ID, tên, giá, bật/tắt. Bot đọc mỗi vài phút và cập nhật theo. |
| **Đơn hàng** | Bot ghi | Mã đơn, giờ, sản phẩm, số lượng, tiền, trạng thái, người xử lý. **Không có mật khẩu hay tài khoản.** |
| **Doanh thu** | Bot ghi | Theo ngày: số đơn, tiền thu, theo sản phẩm. |
| **Tồn kho** | Bot ghi | Chỉ **số lượng** còn lại mỗi sản phẩm. |

- Quyền xem do chia sẻ Sheet quyết định: chủ shop sửa, nhân viên/đối tác chỉ cần xem thì chia sẻ quyền xem.
- Khi có Sheet, **giá và tên sản phẩm sửa trên Sheet** là chính; lệnh `/editprice`, `/editname` chỉ chủ shop dùng và bot nhắc "Sheet sẽ ghi đè lần đồng bộ tới".
- Sửa luôn lỗi đồng bộ hiện tại (lệnh khởi động đồng bộ trong `bot.js` nằm sau `bot.launch().then`, có thể không chạy).
- Khóa của tài khoản dịch vụ nằm trong file riêng, được loại khỏi git; hướng dẫn thiết lập từng bước bằng tiếng Việt.

## 6. Việc để người xây tự quyết (không đổi kết quả)
- Tên bảng trong database, định dạng chi tiết lời nhắn, tần suất cập nhật Sheet (gợi ý 5 phút).
- Cách nhóm thông báo để tránh spam khi có nhiều nhân viên.
- Giới hạn tốc độ gọi API Google (gộp ghi theo lô).

## 7. Cách kiểm tra khi làm xong
- Test cho từng lệnh: nhân viên bị chặn đúng việc, chủ shop làm được tất cả, người lạ bị chặn.
- Test: nhân viên không thấy nội dung kho, không tự thêm người, chủ shop không bị khóa.
- Test: Sheet chỉ nhận số liệu, không bao giờ nhận mật khẩu hàng.
- Thử trực tiếp trong Telegram với một tài khoản nhân viên thật.
