# Hướng dẫn chủ shop (dùng hằng ngày)

Mọi nút bấm nằm trong thư mục **`Dieu khien bot`** (trong thư mục bot). Chỉ cần **bấm đúp**.

| Nút | Làm gì |
|---|---|
| `1. Chay bot` | Bật bot. Khoảng 20 giây sau bot hoạt động. Bấm nhầm 2 lần cũng không sao (máy chỉ chạy 1 bot). |
| `2. Dung bot` | Tắt bot (có hỏi lại trước khi tắt). |
| `3. Mo trang quan ly` | Mở trang quản lý http://127.0.0.1:3100 |
| `4. Bat tu chay khi mo may` | Từ giờ mở máy là bot tự chạy (nên bấm 1 lần). |
| `5. Tat tu chay khi mo may` | Bỏ tự chạy khi mở máy. |
| `6. Xem nhat ky bot` | Mở nhật ký. Khi nhờ kỹ thuật kiểm tra lỗi, gửi vài dòng cuối. |
| `7. Cai dat ban dau` | Nhập / đổi **token bot**, **ID Telegram chủ shop**, **mật khẩu sao lưu** (mở trang riêng trên máy). |
| `0. Cai dat lan dau` | (Máy mới) kiểm tra Node.js và cài thư viện cho bot. |
| `8. Dong goi gui nguoi khac` | Tạo file zip **sạch** (không có dữ liệu khách, đơn, mật khẩu, token) để gửi cho shop khác tự cài. Gói nằm trong thư mục `dist`. |

## Thông tin bí mật cất ở đâu
- Token bot, ID admin, mật khẩu sao lưu, mật khẩu Gmail… được cất **ngoài thư mục bot**, tại
  `%APPDATA%\PikapuShopBot\bot.env`, và khóa để **chỉ tài khoản Windows của bạn** đọc được.
  Nhờ vậy gửi/nén thư mục bot cho người khác cũng không lộ bí mật.
- Lần đầu bấm `7. Cai dat ban dau` → **Lưu**: file `.env` cũ trong thư mục bot được chuyển sang chỗ cất rồi xóa.
- Ngân hàng, Gmail, ID admin, tên shop… sửa trên **trang quản lý → Cài đặt** (đổi ngân hàng/Gmail/ID admin phải nhập lại mật khẩu
  và bot báo Telegram cho chủ shop). Token bot và mật khẩu sao lưu chỉ sửa bằng nút số 7 trên máy chạy bot.

Bot **tự bật lại** nếu bị tắt ngang, và **tự thử lại** khi mạng chập chờn.

## Đăng nhập trang quản lý
1. Bấm `3. Mo trang quan ly`.
2. Nhập **ID Telegram** của bạn → **Gửi mã qua Telegram**.
3. Bot nhắn mã 6 số → gõ mã → vào. Máy nhớ ID cho lần sau.

Nhân viên đăng nhập giống vậy (chủ shop điền ID Telegram cho họ ở mục **Nhân viên**).

## Giữ an toàn
- **Không đưa ai** file `.env`, mã đăng nhập, hay mật khẩu ứng dụng Gmail. Shop sẽ không bao giờ hỏi những thứ này.
- Đặt **mật khẩu đăng nhập Windows** cho máy chạy bot.
- Máy chạy bot nên **không tự ngủ**: Settings → System → Power & sleep → Sleep: **Never** (khi cắm sạc).
- Nhân viên nghỉ việc: vào **Nhân viên** → **Khóa** tài khoản (họ bị đăng xuất ngay, không nhận được mã nữa).
- Sao lưu dữ liệu tự chạy mỗi ngày (file mã hoá, gửi qua Telegram cho admin). Giữ kỹ **mật khẩu sao lưu** trong `.env`: mất là không mở được bản sao lưu.

## Nguồn hàng sỉ (lấy hàng tự động qua API)
1. Trang quản lý → **🔗 Nguồn hàng sỉ** → **Thêm nguồn**: tên, **endpoint** và **buyer key** (lấy ở bot/shop nguồn, nút 🔑 API Key hoặc `/api`), **% tăng giá** (để trống = giá nguồn + 10.000đ). Xác nhận bằng mã Telegram.
2. Bot kiểm tra kết nối ngay, hiện **danh sách sản phẩm** và **số dư** bên nguồn. Bấm **＋ Bán món này** với món muốn bán.
3. Giá bán và số lượng **tự cập nhật mỗi 5 phút**. Khách trả tiền → bot **tự mua bên nguồn** và giao ngay (có mã đối soát).
4. Nguồn hết tiền / hết hàng / lỗi → đơn **giữ ở "Đã trả tiền, chờ giao"**, bot báo bạn. Nạp tiền bên nguồn rồi mở đơn → **🔁 Thử lấy lại từ nguồn**, hoặc **Hủy & hoàn tiền vào ví**.
5. Bot **không mua lỗ**: giá nguồn tăng cao hơn số tiền khách đã trả thì không mua, báo bạn.

Mỗi nguồn có cách gọi API riêng ("Bản đồ API"): gửi tài liệu API của nguồn cho kỹ thuật để điền đúng.

## Khi có sự cố
- **Khách không nhận được hàng sau khi chuyển khoản**: mở trang quản lý → **Đơn hàng** → đơn đó → **Xác nhận & giao**.
  Nếu đơn đó khách từng chuyển thiếu (tiền đang giữ trong ví), bot tự trừ lại khoản đó khi bạn giao.
- **Khách quên / ghi sai nội dung chuyển khoản**: bot báo "Tiền vào KHÔNG có mã đơn". Hỏi ID Telegram của khách
  (khách gõ `/myid`), rồi vào **Giao dịch** → dòng đó → nhập ID → **Cộng vào ví khách**. Khách dùng số dư để mua.
- **Khách đã trả tiền nhưng hết hàng** (đơn "Đã trả tiền, chờ giao"): nhập hàng là bot **tự giao** (ai trả trước giao trước).
  Không nhập hàng được thì vào đơn → **Hủy & hoàn tiền vào ví**.
- **Bảo hành mà không còn hàng để đổi**: trang **Bảo hành** → **Hoàn tiền vào ví** (giá 1 tài khoản × số lượng).
- Muốn trả tiền mặt cho khách thay vì vào ví: bạn tự chuyển khoản cho khách, rồi vào **Người dùng** → khách đó → **Điều chỉnh ví** (số âm) để trừ.
- **Bot không trả lời**: bấm `1. Chay bot`, đợi 1 phút. Vẫn không được thì bấm `6. Xem nhat ky bot` và gửi vài dòng cuối cho kỹ thuật.
- **Đổi ngân hàng / Gmail / ID admin**: trang quản lý → **Cài đặt** (phải nhập lại mật khẩu, bot báo Telegram cho chủ shop).
