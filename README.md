# Lưu trữ Serial - SWEELEE

Trang web đọc mã QR và mã vạch trên ảnh nhãn thùng, tự đếm số lượng rồi lưu serial vào Google Sheets.

- Trang web: chạy trên GitHub Pages. Ảnh được đọc ngay trên máy người dùng, không gửi đi đâu.
- Dữ liệu: nằm trong Google Sheet của bạn, truy cập qua Apps Script có mật khẩu.

## 1. Tạo Google Sheet và API

1. Tạo một Google Sheet mới, chọn **Tiện ích mở rộng > Apps Script**.
2. Xóa mã có sẵn, dán toàn bộ nội dung `apps-script/Code.gs`, bấm **Lưu**.
3. Chọn hàm `caiDat` trên thanh công cụ, bấm **Chạy** và cấp quyền. Nếu Google báo ứng dụng chưa xác minh, chọn **Nâng cao** rồi đi tiếp tới dự án của bạn.
4. Tải lại Google Sheet, chọn menu **Lưu trữ Serial > Đặt mật khẩu truy cập** và nhập mật khẩu dùng chung cho mọi người.
5. Bấm **Triển khai > Tùy chọn triển khai mới**, chọn loại **Ứng dụng web**:
   - Thực thi bằng tên: **Tôi**
   - Người có quyền truy cập: **Bất kỳ ai**
6. Sao chép link kết thúc bằng `/exec`. Mở thử link, thấy `API đang hoạt động` là được.

## 2. Đưa trang web lên GitHub

1. Nên làm trước: mở `config.js`, dán link `/exec` vào `API_URL` để mọi người chỉ cần nhập mật khẩu.
2. Trên GitHub tạo kho mới, chế độ **Public** (GitHub Pages miễn phí cần kho công khai).
3. Chọn **uploading an existing file**, kéo thả **toàn bộ nội dung bên trong** thư mục này (không kéo chính thư mục), rồi **Commit changes**.
4. Vào **Settings > Pages**, mục **Branch** chọn `main` và `/ (root)`, bấm **Save**.
5. Đợi 1-2 phút, trang chạy tại `https://<tên-tài-khoản>.github.io/<tên-kho>/`.

Trang phải mở qua link `https://`. Bấm đúp vào `index.html` trên máy thì bộ đọc mã không chạy.

## 3. Sử dụng

1. Chọn hãng, điền lô hàng và ngày về. Mỗi hãng là một trang tính trong Google Sheet, đổi tên trang tính thì menu đổi theo sau khi tải lại trang.
2. Thêm một hoặc nhiều ảnh nhãn của cùng một SKU. Trang tự đếm số lượng, khung xanh trên ảnh là mã serial đã đọc.
3. Nút Lưu bị khóa khi có ảnh không đọc được, lẫn SKU hoặc có serial đã nằm trong Sheet.
4. Ảnh viền vàng là ảnh không đọc được mã QR "SERIAL", cần đếm lại với nhãn.

Serial thiếu có thể gõ tay vào ô bên trên danh sách.

## Bảo mật

- Không ghi mật khẩu vào file nào trong kho GitHub.
- Link `/exec` có thể công khai. Mật khẩu được kiểm tra trong Apps Script, không nằm trong mã nguồn trang web.
- Mật khẩu được nhớ trên trình duyệt của người dùng. Trên máy dùng chung, bấm **Đã kết nối > Đăng xuất** khi xong.

## Chỉnh sửa

- Sản phẩm có serial hoặc SKU khác dạng: sửa `SERIAL_PATTERN`, `SKU_PATTERN` trong `config.js`.
- Sửa `Code.gs`: vào **Triển khai > Quản lý các tùy chọn triển khai**, sửa bản đang có và chọn **Phiên bản mới**. Link giữ nguyên.
