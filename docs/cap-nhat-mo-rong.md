# Cập nhật mở rộng (làm sau)

Danh sách các việc đã bàn nhưng **chưa làm**. Cập nhật lần cuối: 2026-11-16.

## Đã làm (để tham khảo)
CMS chạy trên máy, tự xác nhận qua Gmail, sao lưu mã hoá, nhiều người quản lý (Chủ shop / Nhân viên),
tùy chọn bot, kênh/nhóm, bảo hành có người duyệt, giao diện sáng/tối, biểu đồ doanh thu,
ví khách + nạp tiền tự động (2026-11-16), tiếng Trung cho khách (chọn khi mở bot, đổi bằng /lang; 2026-11-16).

## Đã bỏ (không làm)
- **Khuyến mãi**: mua tặng, giảm %, giá theo số lượng, mã giảm giá, khuyến mãi nạp ví (bỏ ngày 2026-11-16).
  Chữ khuyến mãi gõ tay trên sản phẩm (ví dụ "Mua 10 tặng 2") vẫn hiện như cũ, chỉ là chữ.
- "Tele Campaign" (userbot kéo thành viên/spam nhóm): vi phạm điều khoản Telegram.

## Đang bàn
1. **Thanh toán bằng USDT**: QR địa chỉ ví kèm tên mạng, mỗi đơn một số lẻ riêng để tự nhận ra đơn.
   Chưa chốt: mạng (đề xuất TRC20), tỷ giá (đề xuất chủ shop tự nhập), hiện giá ≈ USDT cho khách tiếng Trung.

## Chưa làm
### Bán hàng
1. ~~Báo sắp hết hàng, báo doanh thu hằng ngày~~ — **đã làm 2026-11-16**.
2. ~~Khách xem lại tài khoản đã mua (`/donhang`)~~ — **đã làm 2026-11-16**.
3. ~~**Giá vốn & lợi nhuận**~~ — **đã làm 2026-11-16** (trang Lợi nhuận, thẻ Dashboard, dòng lãi trong báo cáo Telegram).
4. **Thông báo hàng loạt nâng cao**: hẹn giờ, lặp lại, kèm ảnh, lưu nháp, lịch sử.
5. **Sản phẩm "nâng cấp chính chủ"**: bot hỏi email/SĐT của khách thay vì giao tài khoản trong kho.
6. **Thuộc tính sản phẩm**: ảnh, đặt trước khi hết hàng, lưu trữ (ẩn nhưng giữ lịch sử).
7. **CTV / đại lý**: chiết khấu riêng, hoa hồng giới thiệu.
8. **Trung tâm hướng dẫn** trong CMS.

### Hạ tầng và an toàn
9. Chạy bot 24/7 trên VPS với `pm2` (tự bật lại khi lỗi, khi khởi động lại máy).
10. Đưa CMS lên web: tên miền, HTTPS, đăng nhập 2 bước.
11. Sao lưu thêm lên Google Drive (file đã mã hoá).
12. Dùng Gmail riêng chỉ để nhận email ngân hàng.
13. Xóa sản phẩm mẫu còn sót từ lúc cài (tên shop đã đổi được trên CMS).

### Nghiệp vụ còn thiếu (rà soát 2026-11-16)
16. Sản phẩm "liên hệ" (nâng chính chủ, gia hạn, CDK) bán ngoài bot → không có đơn, doanh thu/lãi thiếu.
    Hướng làm: khách trả qua QR, đơn chờ shop làm, bấm "Hoàn tất" trên CMS.
17. Thông báo hàng loạt: soạn thêm bản tiếng Trung cho khách chọn 中文.

### Để rất sau
14. Mỗi đối tác một gian hàng riêng (kiểu chợ).
15. Kết nối nguồn hàng sỉ qua API, Mini App.
