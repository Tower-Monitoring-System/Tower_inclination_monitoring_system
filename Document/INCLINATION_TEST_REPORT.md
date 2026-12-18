# Báo cáo kiểm thử độ nghiêng

Kiểm thử trên bản khôi phục giao diện dựa vào `07d3fd0`, với thuật toán vector trọng lực từ `53992e0`.

| Kiểm tra | Kết quả |
| :--- | :--- |
| Build và xác minh khối thuật toán sinh tự động | Đạt |
| Unit test và integration test | 78/78 đạt |
| So sánh 20 vector giữa website và Apps Script mô phỏng | Sai lệch lớn nhất 0°, yêu cầu dưới 0,000001° |
| Smoke test trình duyệt | Đạt trên Chrome thật với Playwright 1.66.1, dùng dữ liệu và phiên đăng nhập mô phỏng |

Bộ vector kiểm tra baseline bằng 0 và khác 0, bốn hướng ±X/±Y, hai trục đồng thời, biên ±90°/±180°, hai vector gần trùng và gần đối diện, cột Z cũ và các điểm sát ngưỡng cảnh báo. Các bài tích hợp dùng lại giá trị đo cũ và đặt đồng hồ kiểm thử theo thời điểm fixture để kiểm tra dữ liệu tức thời. Kiểm thử mới bao phủ việc đọc cấu hình có xác thực, thông tin trả về được giới hạn, chọn dòng trùng timestamp, dữ liệu sai thứ tự, mẫu quá cũ, email nhắc lại, retry và lịch sử 20.000 bản ghi.

Smoke test dùng Chrome với múi giờ trình duyệt UTC, kiểm tra giao diện desktop 1440 px và mobile 390 px, biểu đồ có và chưa có baseline, lịch sử quá 90 phút, xuất Excel và thêm tháp trong dữ liệu thử nghiệm. Đặt `TOWER_SMOKE_SCREENSHOTS` thành thư mục đích để lưu ảnh hai kích thước.

## Lệnh tái hiện

```sh
node scripts/build.cjs
node scripts/build.cjs --check
node --test google-apps-script/Code.test.cjs google-apps-script/Read.test.cjs supabase/functions/sensor-data/index.test.cjs tests/sensorDataService.test.cjs tests/gravityTilt.test.cjs
node tests/browser-smoke.cjs [path-to-playwright] [path-to-chrome]
```

Apps Script được chạy trong Node VM với Sheets và EmailJS mô phỏng. Supabase Edge handler được kiểm thử bằng runtime mô phỏng và yêu cầu từ trình duyệt được chặn bằng fixture. Xác minh tại site thật, cấu hình Script Properties của tháp, deployment Apps Script và Supabase nằm ngoài lần kiểm thử local này.
