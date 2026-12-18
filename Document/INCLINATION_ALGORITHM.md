# Thuật toán tính độ nghiêng của tháp

## Dữ liệu đầu vào

Node áp dụng DLPF, hiệu chuẩn, ánh xạ trục, Kalman và trung bình trượt 10 mẫu trước khi truyền LoRa. Mỗi bản ghi gồm X là Roll, Y là Legacy Pitch, Z là Yaw tương đối, điện áp và thời điểm đo. Website và Apps Script xử lý trực tiếp bản ghi hợp lệ. Giá trị Yaw được giữ trong cột Z của Google Sheets và trong dữ liệu xuất.

`imu::tilt::fromGravity()` tính Roll bằng `atan2(gy, gz)` và Pitch nội bộ bằng `atan2(-gx, hypot(gy, gz))`. `nodeimu::legacyPitch()` đổi dấu Pitch nội bộ và phản chiếu góc qua ±90° khi `gz < 0`. Với `r = X × π/180` và `p = Y × π/180`, vector trọng lực có các thành phần sau.

```text
g = (sin(p), sin(r) × abs(cos(p)), cos(r) × abs(cos(p)))
```

Giá trị tuyệt đối của cos giữ đúng độ lớn hình chiếu trên YZ ở cả hai bán cầu. Roll cung cấp dấu cho `gy` và `gz`. Công thức sử dụng trực tiếp hệ trục đã ánh xạ ở Node.

## Góc tuyệt đối, góc tương đối và hướng

- Góc tuyệt đối đo từ Z+ của Node. Công thức là `atan2(hypot(gx, gy), gz) × 180/π`.
- Góc tương đối đo từ vector baseline `g0`. Công thức là `atan2(norm(g0 × g), g0 · g) × 180/π`. Cả hai góc nằm trong khoảng 0–180°.
- Hướng nghiêng nằm trong mặt phẳng vuông góc với `g0`. Trục X của mặt phẳng theo hình chiếu của Node +X. Khi +X trùng hoặc đối diện baseline, trục X được suy ra từ Node +Y. Trục Y hoàn tất hệ trục thuận tay phải. Hướng được tính bằng `atan2(projectionY, projectionX)`. Các vector đồng phương có hướng không xác định.
- Hai thành phần cảnh báo bằng góc tương đối nhân với các thành phần chuẩn hóa của hình chiếu. X trong cấu hình cảnh báo vẫn gắn với Roll, tức phương +Y của biểu đồ khi baseline thẳng đứng. Y trong cấu hình vẫn gắn với Legacy Pitch, tức phương +X. Biểu đồ hiển thị mặt phẳng baseline của Node. Hướng địa lý cần một tham chiếu độc lập.

Mô-đun [gravityTilt.js](../js/logic/gravityTilt.js) dùng chung cho website và Google Apps Script V8. Chạy `node scripts/build.cjs` để cập nhật khối sinh tự động trong [Code.gs](../google-apps-script/Code.gs). Kiểm tra tính đồng bộ bằng `node scripts/build.cjs --check`. Góc chỉ được làm tròn khi hiển thị hoặc tạo email.

## Baseline và ngưỡng chính thức

Apps Script đọc cấu hình cho `TWR-01` từ Script Properties. Khi tháp ổn định, người vận hành xác minh một mẫu hợp lệ, ghi Roll vào `ALERT_INITIAL_X`, ghi Legacy Pitch vào `ALERT_INITIAL_Y`, rồi bật `ALERT_BASELINE_CONFIRMED=true`. Kiểm tra lại các giá trị X/Y trong hệ thống cũ trước khi xác nhận, kể cả khi cả hai bằng 0°. Thiết lập dịch vụ và khởi động lại thiết bị giữ nguyên các thuộc tính này.

Website nhận `meta.monitoring` từ Supabase `sensor-data` sau khi xác thực phiên và kiểm tra vai trò. Apps Script chỉ gửi metadata khi yêu cầu đọc có shared secret hợp lệ. Chỉ Script Properties phía máy chủ có quyền cấu hình. Nếu baseline còn thiếu, website vẫn có thể hiển thị góc tuyệt đối và lịch sử. Góc tương đối và cảnh báo kết cấu sẽ khả dụng sau khi baseline được xác nhận. Các tab tháp khác hiện có thể hiển thị lịch sử và góc tuyệt đối. Thêm baseline cho các tháp đó đòi hỏi cấu hình máy chủ theo Tower ID và mở rộng bộ đánh giá email vốn đang phục vụ `TWR-01`.

Ngưỡng mặc định của góc tổng hợp là 0,5° (Warning) và 0,75° (Critical). Ngưỡng riêng của Roll và Legacy Pitch giữ các khóa `ALERT_TILT_X/Y`, mặc định 0,5° và ngưỡng Critical bằng 1,5 lần ngưỡng Warning. Mức cao nhất trong ba phép đánh giá quyết định cảnh báo. Các ngưỡng đã gồm điểm biên. Các khóa Yaw cũ không tham gia tính toán.

## Thời điểm đo và lịch sử

Master ghi giờ Việt Nam (UTC+07:00). Các mẫu trễ quá 90 phút hoặc sớm hơn đồng hồ hiện tại quá một phút không được dùng làm số tức thời. Khi trùng timestamp, dòng hợp lệ nằm sau cùng trong Sheet được chọn. Những mẫu đến sai thứ tự vẫn được giữ trong lịch sử. Apps Script giữ một mẫu mới nhất trong trạng thái cảnh báo và đọc Sheet theo khối khi kiểm tra định kỳ. Website giữ tối đa 20.000 dòng lịch sử để xem, xuất và xây dựng lại sự kiện. Sự kiện chưa có mẫu mới sau 90 phút mang trạng thái `Stale`; lịch sử giữ mức nghiêm trọng ghi nhận trước đó.
