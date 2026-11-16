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

## F. Ý tưởng từ Altivox (đã xem dashboard 2026-11-16, chỉ đọc)
Đã làm: tùy chọn bot (ẩn hết hàng, báo đơn), kênh/nhóm (hàng về + Mua ngay, bắt buộc tham gia, gửi kèm broadcast), bảo hành có người duyệt, giao diện sáng/tối, biểu đồ doanh thu, khách giá trị cao.

Còn lại (theo thứ tự nên làm):
1. **Khuyến mãi sản phẩm**: mua tặng, giảm %, giá theo số lượng (không bán dưới giá mong muốn); mã giảm giá.
2. ~~**Ví khách + nạp tiền tự động**~~ — **đã làm 2026-11-16**: `/nap`, trả bằng số dư, tiền thừa/thiếu/trùng vào ví, lịch sử ví và điều chỉnh tay trên CMS. Còn lại: chương trình khuyến mãi nạp ví (nạp X tặng Y).
3. **Giá vốn & lợi nhuận**: "chi phí nội bộ" mỗi sản phẩm → báo cáo doanh thu/lợi nhuận theo kỳ (hôm nay, tuần, tháng, tùy chọn), lãi 7/30/90 ngày.
4. **Thông báo hàng loạt nâng cao**: lên lịch, lặp lại hằng ngày/tuần, đính kèm ảnh, lưu nháp, lịch sử chiến dịch.
5. **Sản phẩm "nâng cấp chính chủ"**: thu thông tin khách (email, SĐT, username) thay vì giao tài khoản kho; nút Hoàn tất/Hủy cho admin.
6. **Thuộc tính sản phẩm**: ảnh, đặt trước khi hết hàng, lưu trữ (ẩn nhưng giữ lịch sử), lời nhắn khi thanh toán thành công cho hàng giao tay.
7. **CTV / đại lý**: chiết khấu theo khách, hoa hồng giới thiệu nhiều cấp, xuất danh sách khách.
8. **Trung tâm hướng dẫn** trong CMS (bài ngắn theo từng việc).
9. Để sau / không làm: kết nối nguồn sỉ qua API, USDT/Binance/OKX, Mini App, đa ngôn ngữ/USD; **không làm** "Tele Campaign" (userbot kéo thành viên/spam nhóm — vi phạm điều khoản Telegram).
