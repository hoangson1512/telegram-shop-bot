# Thiết kế: CMS quản lý shop (chạy trên máy trước, đưa lên web sau)

Ngày: 2026-11-15 · Trạng thái: **ĐÃ DUYỆT** (2026-11-15). Quyết định thêm khi duyệt: **bỏ Google Sheet** (CMS thay thế, có xuất CSV) và **CMS phải điều khiển được bot** (xem mục 5.6).

## 1. Ý định và lý do
Bot bán hàng này làm cho một chủ shop khác. Họ cần **xem dữ liệu khi khách mua** (kèm ID Telegram của khách), và cần giao việc cho nhiều người quản lý. Người dùng không chuyên kỹ thuật, nên cần **một trang quản lý dễ dùng** thay vì gõ lệnh Telegram. Bạn gửi một ảnh tham khảo (giao diện tối, menu bên trái, bảng sản phẩm) và muốn làm theo phong cách đó.

CMS chạy trước trên máy của bạn (localhost), nhưng phải **đưa lên web được sau này mà không làm lại**.

## 2. Mục tiêu / Không làm / Điều phải tránh
**Mục tiêu**
- Trang web quản lý có đăng nhập, giao diện tối giống ảnh tham khảo, tiếng Việt.
- Xem và thao tác: sản phẩm, kho, danh mục, khách, đơn hàng, giao dịch thanh toán; xác nhận, hủy, gửi lại hàng.
- Hai cấp: **Chủ shop** và **Nhân viên** (như đã duyệt ở thiết kế quản lý nhiều người).
- Dùng chung database với bot, thao tác xong bot áp dụng ngay.

**Không làm trong bản đầu** (xem 'Làm sau')
- Mã giảm giá và Nạp tiền (bot chưa có hai tính năng này, làm UI trước thì thành trang rỗng).
- Báo cáo tự gửi 12 tiếng (dự án riêng, có xuất CSV từ CMS).
- Google Sheet.

**Điều phải tránh**
- Nhân viên đọc được mật khẩu hàng tồn.
- Trang web bị tấn công khi đưa lên mạng (đoán mật khẩu, giả mạo yêu cầu, lộ phiên đăng nhập).
- Lộ cổng web ra mạng ngoài ý muốn: mặc định chỉ mở trên máy này.
- Sao chép nguyên thương hiệu, biểu tượng, hình của giao diện tham khảo: chỉ học **bố cục và phong cách**.

## 3. Ràng buộc
- Bot hiện là Node.js (Telegraf) + SQLite; thư viện `express` đã cài sẵn nhưng chưa dùng.
- CMS phải gọi được các chức năng của bot (giao hàng, gửi tin Telegram), nên chạy **cùng tiến trình với bot**.
- Chưa có VPS/HTTPS: mặc định chỉ lắng nghe `127.0.0.1`.
- Người dùng không chuyên: mọi chữ trong giao diện là tiếng Việt đơn giản.

## 4. Các cách đã cân nhắc
| Cách | Kết quả |
|---|---|
| **1. Express + trang dựng sẵn phía máy chủ, chạy cùng bot** | **Chọn.** Ít phần mềm phụ, dùng chung code giao hàng, dễ bảo trì. |
| 2. Giao diện React/Next.js tách riêng | Bỏ. Gần như xây hai phần mềm, quá nặng cho lúc này. |
| 3. Công cụ có sẵn (NocoDB, Directus) | Bỏ. Khó khóa quyền chi tiết, không gọi được chức năng giao hàng của bot. |

## 5. Thiết kế
### 5.1 Giao diện (theo ảnh tham khảo)
Thanh menu bên trái:
```
TỔNG QUAN   Dashboard
SẢN PHẨM    Danh mục · Sản phẩm
KHÁCH HÀNG  Người dùng · Đơn hàng · Giao dịch
HỆ THỐNG    Nhân viên · Cài đặt
(dưới cùng) tên người đăng nhập · Đăng xuất
```
- Nền tối, chữ rõ, thẻ chip màu cho trạng thái (Bán/Tắt, Đã giao/Chờ/Hết hạn), tồn kho dạng **còn/tổng** (đỏ khi 0, xanh khi còn).
- Biểu tượng và logo là của riêng shop (tên lấy từ `SHOP_NAME`), không dùng hình của giao diện tham khảo.
- Không tải gì từ internet (không CDN, không font ngoài), chạy được khi mất mạng.

### 5.2 Các trang bản đầu
| Trang | Nội dung | Chủ shop | Nhân viên |
|---|---|---|---|
| **Dashboard** | Hôm nay: số đơn, tiền thu; đơn chờ; sản phẩm sắp hết | ✅ đầy đủ | số đơn chờ, sắp hết (không có tiền) |
| **Danh mục** | Thêm/sửa/xóa danh mục | ✅ | xem |
| **Sản phẩm** | Bảng: tên + mô tả, danh mục, giá, loại, kho còn/tổng, trạng thái. Nút: Kho, Sửa, Bật/Tắt, Xóa. Thêm sản phẩm. Sửa hướng dẫn sau mua. | ✅ | xem, thêm hàng, sửa hướng dẫn |
| **Kho (của một sản phẩm)** | Thêm hàng bằng dán hoặc tải file txt; xem số lượng; xem nội dung (ẩn mặc định, bấm mới hiện, có ghi nhật ký) | ✅ | thêm hàng, **không xem nội dung** |
| **Người dùng** | Khách: ID Telegram, tên, @username, số đơn, tổng tiền, **đã mua gì**, lần đầu/gần nhất; bấm vào xem lịch sử | ✅ | ✅ (không có tổng tiền) |
| **Đơn hàng** | Lọc theo trạng thái, tìm theo ID khách hoặc mã đơn; xác nhận/giao, hủy, **gửi lại hàng**; xuất CSV | ✅ | ✅ đơn chờ và đơn mình xử lý |
| **Giao dịch** | Các khoản tiền vào khớp từ email ngân hàng: giờ, số tiền, mã đơn, kết quả (đã giao, thiếu tiền, không khớp...) | ✅ | ❌ |
| **Nhân viên** | Thêm/bớt nhân viên (theo ID Telegram), đặt mật khẩu đăng nhập | ✅ | ❌ |
| **Cài đặt** | Tên shop, liên hệ hỗ trợ, link Zalo, thời hạn đơn, nút **Sao lưu ngay** | ✅ | ❌ |

### 5.3 Đăng nhập và bảo mật (để đưa lên web an toàn)
- Tài khoản đăng nhập riêng cho CMS (không dùng chung mật khẩu Telegram). Mật khẩu băm bằng scrypt.
- **Tạo tài khoản chủ shop đầu tiên bằng lệnh trên máy** (`npm run cms:tao-chu-shop`), không có trang "đăng ký" công khai.
- Phiên đăng nhập lưu ở máy chủ, cookie `HttpOnly` + `SameSite=Strict`, thêm cờ `Secure` khi chạy HTTPS.
- Chống giả mạo yêu cầu (CSRF) cho mọi thao tác ghi; giới hạn số lần đăng nhập sai; khóa tạm khi đoán mật khẩu.
- Tiêu đề bảo mật (CSP chặt, không nhúng iframe); xuất dữ liệu có thoát ký tự để tránh chèn mã.
- Mặc định `CMS_HOST=127.0.0.1`. Muốn mở ra mạng phải đổi cấu hình **và** đặt `CMS_BASE_URL` https, nếu không CMS từ chối khởi động ở chế độ mở công khai.
- Có sẵn chỗ thêm xác minh 2 bước sau này.
- Mọi thao tác quan trọng ghi nhật ký (ai, làm gì, lúc nào), không ghi nội dung mật khẩu.

### 5.4 Dữ liệu thêm cho CMS
- Bảng `staff` (người đăng nhập): tên đăng nhập, mật khẩu băm, cấp (chủ shop/nhân viên), ID Telegram (để nhận thông báo), còn hoạt động.
- Bảng `audit_log`. Cột `handled_by` trên đơn. Cột `loại` (Account/Key/Link) cho sản phẩm.
- Bảng giao dịch thanh toán: lưu giờ, số tiền, mã đơn, kết quả khi bot xử lý email (hiện chỉ lưu mã email).

### 5.5 Đưa lên web sau này
CMS đọc cấu hình từ `.env` (cổng, địa chỉ, tin cậy proxy). Khi có VPS: chạy phía sau Caddy/nginx với HTTPS, bật `Secure` cookie, thêm xác minh 2 bước. Không phải sửa code giao diện hay dữ liệu.

### 5.6 CMS điều khiển bot (yêu cầu bắt buộc)
CMS chạy cùng tiến trình với bot nên điều khiển trực tiếp, không qua trung gian:
| Điều khiển | Chi tiết | Chủ shop | Nhân viên |
|---|---|---|---|
| **Xem tình trạng bot** | Bot đang chạy, thời gian chạy, Gmail đọc được hay lỗi, bản sao lưu gần nhất, số đơn chờ | ✅ | trạng thái chạy |
| **Tạm dừng bán** (bật/tắt bảo trì) | Bật thì khách mua mới nhận lời nhắn "shop đang bảo trì", đơn đã trả tiền vẫn tự giao | ✅ | ❌ |
| **Xác nhận / hủy / gửi lại hàng** | Dùng đúng chức năng giao hàng của bot, khách nhận tin Telegram thật | ✅ | ✅ |
| **Gửi thông báo hàng loạt** | Soạn nội dung, bot gửi cho khách (có xác nhận trước khi gửi, giới hạn tốc độ) | ✅ | ❌ |
| **Nhắn riêng cho một khách** | Từ trang khách, gửi tin qua bot | ✅ | ✅ |
| **Đổi cài đặt có hiệu lực ngay** | Tên shop, liên hệ hỗ trợ, link Zalo, thời hạn đơn: lưu vào database và bot dùng ngay, không cần sửa `.env` hay khởi động lại | ✅ | ❌ |
| **Sao lưu ngay** | Gọi chức năng sao lưu mã hoá, gửi vào chat sao lưu | ✅ | ❌ |
| **Sản phẩm / giá / hướng dẫn** | Sửa trên CMS thì bot dùng ngay cho đơn kế tiếp | ✅ | một phần |
- Không có nút "khởi động lại/tắt bot" trong bản đầu (chưa có trình giám sát như `pm2`, tắt nhầm sẽ mất bot). Ghi vào phần làm sau.
- Mọi điều khiển đều qua đăng nhập, CSRF, và ghi nhật ký.

## 6. Việc để người xây tự quyết
- Thư viện dựng trang (gợi ý EJS), bộ biểu tượng SVG tự vẽ, tên file và route.
- Phân trang, thứ tự cột, màu chi tiết trong tông tối.
- Cách bao lỗi để trang web không làm sập bot.

## 7. Làm sau
- Mã giảm giá, Nạp tiền (cần làm tính năng trong bot trước).
- Báo cáo 12 tiếng, Google Sheet, xác minh 2 bước, nhiều ngôn ngữ.

## 8. Cách kiểm tra khi làm xong
- Test quyền: người chưa đăng nhập bị chặn mọi trang; nhân viên không thấy trang cấm, không đọc được nội dung kho.
- Test bảo mật: CSRF, khóa đăng nhập sai nhiều lần, cookie đúng cờ, từ chối mở công khai khi thiếu cấu hình.
- Test chức năng: sửa giá thì bot dùng giá mới; xác nhận đơn trên web thì khách nhận hàng.
- Mở thật trên localhost, chụp ảnh từng trang đối chiếu ảnh tham khảo.
