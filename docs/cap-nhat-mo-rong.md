# Cập nhật mở rộng (làm sau)

Danh sách các việc đã bàn nhưng **chưa làm ngay**. Cập nhật lần cuối: 2026-11-14.

## A. Trang web quản lý riêng (CMS thật)
> **Cập nhật 2026-11-15:** quyết định làm CMS ngay, chạy trên máy (localhost) trước, đưa lên web sau. Xem `docs/superpowers/specs/2026-11-15-cms-quan-ly-design.md`. Phần còn lại dưới đây là việc khi đưa lên web (VPS, HTTPS, xác minh 2 bước).

- **Là gì:** trang web có đăng nhập, bảng đẹp, biểu đồ doanh thu, quản lý đơn, kho, nhân viên.
- **Điều kiện cần trước:** có VPS, tên miền, HTTPS, đăng nhập có xác minh 2 bước.
- **Vì sao để sau:** mở thêm cổng vào mà kẻ xấu có thể thử tấn công, cần làm kỹ phần bảo mật. Hiện bot chưa chạy trên VPS.
- **Đã chuẩn bị sẵn:** dữ liệu và hai cấp quyền (Chủ shop, Nhân viên) trong dự án "Quản lý nhiều người" sẽ dùng lại được.

## B. Mỗi đối tác một gian hàng riêng
- Mỗi người chỉ thấy kho, đơn và doanh thu của chính họ (kiểu bán qua chợ).
- Quyết định "làm hai cấp trước" để đơn giản; thiết kế vẫn chừa đường lên cấp này.

## C. Hạ tầng
- Chạy bot trên VPS với `pm2` (tự khởi động lại khi lỗi).
- Sao lưu thêm lên Google Drive (file đã mã hoá), đề phòng cả máy và Telegram cùng mất.

## D. Tính năng bán hàng (đã bàn, ưu tiên vừa)
1. Cảnh báo sắp hết hàng; báo doanh thu hằng ngày cho chủ shop.
2. Khách xem lại tài khoản đã mua (`/donhang`).
3. Bảo hành: khách báo lỗi kèm mã đơn, nhân viên nhận phiếu và thay hàng.
4. Khuyến mãi thật ("Mua 10 tặng 2" hiện chỉ là chữ).
5. Nạp số dư `/nap` (hiện chỉ tạo QR, chưa cộng tiền).

## E. Dọn dẹp và an toàn
1. Lưu code vào git riêng (private); hiện thay đổi chưa commit.
2. Xử lý các lỗ hổng thư viện mà `npm audit` báo.
3. Dùng Gmail riêng chỉ để nhận email ngân hàng.
4. Đổi tên "Starizzi Shop", xóa dữ liệu mẫu còn sót.

## Thứ tự dự kiến
1. **Quản lý nhiều người + Google Sheet** (đang thiết kế, xem `docs/superpowers/specs/`).
2. Nhóm D (1, 2), rồi D (3, 4, 5).
3. Nhóm E.
4. Nhóm C khi có VPS, rồi A và B.
