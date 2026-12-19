# Báo cáo kiểm thử độ nghiêng

Kiểm thử trên bản khôi phục giao diện dựa vào `07d3fd0`, với thuật toán vector trọng lực từ `53992e0`.

| Kiểm tra | Kết quả |
| :--- | :--- |
| Build và xác minh khối thuật toán sinh tự động | Đạt |
| Unit test và integration test | 86/86 đạt |
| So sánh 20 vector giữa website và Apps Script mô phỏng | Sai lệch lớn nhất 0°, yêu cầu dưới 0,000001° |
| Smoke test trình duyệt | Đạt trên Chrome thật với Playwright 1.66.1, dùng dữ liệu và phiên đăng nhập mô phỏng |

Bộ vector kiểm tra baseline bằng 0 và khác 0, bốn hướng ±X/±Y, hai trục đồng thời, biên ±90°/±180°, hai vector gần trùng và gần đối diện, cột Z cũ và các điểm sát ngưỡng cảnh báo. Các bài tích hợp dùng lại giá trị đo cũ và đặt đồng hồ kiểm thử theo thời điểm fixture để kiểm tra dữ liệu tức thời. Kiểm thử mới bao phủ việc đọc cấu hình có xác thực, thông tin trả về được giới hạn, chọn dòng trùng timestamp, dữ liệu sai thứ tự, mẫu quá cũ, email nhắc lại, retry và lịch sử 20.000 bản ghi.

Smoke test dùng Chrome với múi giờ trình duyệt UTC, kiểm tra giao diện desktop 1440 px và mobile 390 px, biểu đồ có và chưa có baseline, lịch sử quá 90 phút, xuất Excel và thêm tháp trong dữ liệu thử nghiệm. Đặt `TOWER_SMOKE_SCREENSHOTS` thành thư mục đích để lưu ảnh hai kích thước.

## Tái lập kết quả Hình 11

Nguồn đối chiếu là bản thảo ngày 04-11-26 và trang `TWR-01`, dòng 2–68 trong [workbook gốc](Tower%20inclination%20monitoring%20system.xlsx). Khoảng thời gian bao gồm 67 mẫu, từ 08/09/2026 14:03:33 đến 11/09/2026 08:03:34 theo UTC+7. Dòng 2 ghi baseline X = 0,08°, Y = 0,14° và Z = 0,16°. Dòng 69 thuộc loạt đo tiếp theo.

Bản triển khai đầu tiên gửi `historyPeriods` theo Tower ID. Mỗi mục khai báo hai đầu mút có hiệu lực, baseline, quy ước Z và phép tổng hợp. Supabase và trình duyệt kiểm tra Tower ID, phạm vi và giá trị hợp lệ trước khi dùng. Website dùng tối đa ba mẫu theo thứ tự thời gian trong cùng đợt, bắt đầu cửa sổ mới khi khoảng cách lớn hơn 90 phút. Mẫu đầu ngày có thể dùng mẫu cuối ngày trước nếu còn trong cùng đợt. Thẻ và biểu đồ 3D dùng cùng mẫu cuối của khoảng đã chọn. Đường xu hướng dùng cùng chuỗi đã tổng hợp. Góc tuyệt đối và hướng lấy từ vector đo. Physical Tilt đo góc giữa vector đo và vector baseline.

Bảng ghi giá trị trước khi định dạng hai chữ số thập phân. Bản `07d3fd0` được chạy với cùng X/Y baseline. Bản `cf18d19` không có metadata cho kỳ thực nghiệm này.

| Ngày | Phiên bản | X Roll (°) | Y Pitch (°) | Z Structural Tilt (°) | Physical Tilt (°) |
| --- | --- | ---: | ---: | ---: | ---: |
| 09/09/2026 | `07d3fd0` | 0,073333 | 0,143333 | 0,160000 | 0,007453560 |
| 09/09/2026 | `cf18d19` | 0,060000 | 0,130000 | — | — |
| 09/09/2026 | Bản hiện tại | 0,073333 | 0,143333 | 0,160000 | 0,007453542 |
| 10/09/2026 | `07d3fd0` | 0,070000 | 0,150000 | 0,166667 | 0,014142136 |
| 10/09/2026 | `cf18d19` | 0,080000 | 0,140000 | — | — |
| 10/09/2026 | Bản hiện tại | 0,070000 | 0,150000 | 0,166667 | 0,014142113 |

Trên 67 mẫu, chênh lệch tuyệt đối trung bình giữa hai phép tính Physical Tilt là 1,485 × 10⁻⁸°, lớn nhất là 5,749 × 10⁻⁸°. Trung bình của các bản ghi gốc là X = 0,076567°, Y = 0,144179°, Z = 0,164328°. Báo cáo dài hạn và thẻ Dashboard dùng hai thống kê khác nhau. Báo cáo dùng trung bình cả kỳ, còn thẻ dùng cửa sổ cuối của ngày đã chọn.

Bộ hồi quy đọc trực tiếp XLSX qua Python 3 và thư viện chuẩn. `node --test tests/paper-history.test.cjs` kiểm tra các giá trị trên, khoảng trống trên 90 phút giữa hai bản ghi, đổi baseline, cách ly Tower và dữ liệu hiện tại. Smoke test Chrome kiểm tra số hiển thị thực tế trên thẻ và khung 3D cho cả hai ngày. Dữ liệu Google Sheets, Sensor Data List, xuất Excel và cấu hình baseline đang vận hành dùng các đường xử lý hiện có.

Khi phát hành, cập nhật Apps Script đang phục vụ `/exec` và triển khai lại Supabase `sensor-data` để chuyển metadata. Google Sheets cần còn dữ liệu của đợt thử trong lịch sử truy xuất được.

## Hồi quy metadata theo Tower

Đối chiếu commit `6812588` với bản chuẩn hóa trên 1.821 dòng đo từ workbook, gồm TWR-01 có 381 mẫu trong 6 ngày, TWR-02 và TWR-03 có 720 mẫu trong 30 ngày mỗi Tower. Kiểm tra bộ lọc Day, Month và Custom cho từng ngày có dữ liệu. Giá trị X/Y hiển thị không đổi trên 66 trường hợp ngày. Các giá trị Z và Physical Tilt đã có xác minh được giữ nguyên.

| TWR-01 (UTC+7) | Dòng | X trước / sau (°) | Y trước / sau (°) | Structural trước / sau (°) | Absolute trước / sau (°) | Physical trước / sau (°) |
| --- | ---: | --- | --- | --- | --- | --- |
| 08/09/2026 | 10 | 0,076667 / 0,076667 | 0,146667 / 0,146667 | 0,170000 / 0,170000 | 0,165496 / 0,165496 | 0,007454 / 0,007454 |
| 09/09/2026 | 24 | 0,073333 / 0,073333 | 0,143333 / 0,143333 | 0,160000 / 0,160000 | 0,161004 / 0,161004 | 0,007454 / 0,007454 |
| 10/09/2026 | 24 | 0,070000 / 0,070000 | 0,150000 / 0,150000 | 0,166667 / 0,166667 | 0,165529 / 0,165529 | 0,014142 / 0,014142 |
| 11/09/2026 | 58 | −0,430000 / −0,430000 | 9,200000 / 9,200000 | — | 9,209957 / — | — |
| 26/09/2026 | 231 | −1,020000 / −1,020000 | 3,360000 / 3,360000 | — | 3,511240 / — | — |
| 02/10/2026 | 34 | −0,740000 / −0,740000 | 0,000000 / 0,000000 | — | 0,740000 / — | — |

Thẻ ngày lấy mẫu hợp lệ cuối ngày. Ngày 11/09 có một phần của đợt thực nghiệm và một kỳ đo khác. Nếu chọn nguyên ngày, thẻ lấy mẫu cuối từ kỳ sau, nơi chưa có metadata đã xác minh. Mẫu cuối đợt thực nghiệm lúc 08:03:34 vẫn được đánh giá theo đúng baseline đợt đó. TWR-02 và TWR-03 chưa có các quy ước hoặc baseline lịch sử được xác nhận trong danh mục, nên vẫn hiển thị bản ghi X/Y và giữ Z gốc trong Sensor Data List.

Đối chiếu dùng các mặc định ngưỡng trong repository. Các ca hồi quy riêng bao phủ đổi firmware, đổi baseline, giai đoạn giao nhau, Z âm hoặc thiếu, khoảng trống thời gian, cách chọn điểm gần nhất trên trục thời gian, và kết quả đánh giá giống nhau trong mã trình duyệt và Apps Script.

## Lệnh tái hiện

```sh
node scripts/build.cjs
node scripts/build.cjs --check
node --test google-apps-script/Code.test.cjs google-apps-script/Read.test.cjs supabase/functions/sensor-data/index.test.cjs tests/sensorDataService.test.cjs tests/gravityTilt.test.cjs tests/paper-history.test.cjs tests/measurement-periods.test.cjs
node tests/browser-smoke.cjs [path-to-playwright] [path-to-chrome]
```

Apps Script được chạy trong Node VM với Sheets và EmailJS mô phỏng. Supabase Edge handler được kiểm thử bằng runtime mô phỏng và yêu cầu từ trình duyệt được chặn bằng fixture. Xác minh tại site thật, cấu hình Script Properties của tháp, deployment Apps Script và Supabase nằm ngoài lần kiểm thử local này.
