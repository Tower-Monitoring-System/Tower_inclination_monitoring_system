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
node --test tests/*.test.cjs google-apps-script/*.test.cjs supabase/functions/sensor-data/*.test.cjs
node tests/browser-smoke.cjs [path-to-playwright] [path-to-chrome]
```

Apps Script được chạy trong Node VM với Sheets và EmailJS mô phỏng. Supabase Edge handler được kiểm thử bằng runtime mô phỏng và yêu cầu từ trình duyệt được chặn bằng fixture. Xác minh tại site thật, cấu hình Script Properties của tháp, deployment Apps Script và Supabase nằm ngoài lần kiểm thử local này.

## Baseline, lịch sử và Alerts Center

Mốc so sánh `2e295be` đạt build, 102 unit/integration test và smoke test Chrome. Build và 110/110 unit/integration test đạt trên phiên bản này. Chrome smoke test đạt với viewport desktop và mobile, gồm bộ lọc Alerts, truy cập bản ghi trước cửa sổ mới nhất, lưu giờ baseline và đọc lại sau khi tải lại trang. Các bài hồi quy Hình 11 và trung bình 66 giờ tiếp tục đạt khi đọc workbook gốc.

| Nguyên nhân | Sửa đổi và kiểm chứng |
| --- | --- |
| Lần lưu baseline đầu tiên có thể mở kỳ firmware từ chính thời điểm lưu. Giao diện dùng cùng một nhãn cho nhiều lý do thiếu Physical Tilt. | `historyPeriods.js`, `monitoringSettings.js`, `monitoringSettingsEditor.js`, `settingsDefaults.js` và `Code.gs` giữ riêng mốc firmware, mốc baseline và mốc lưu. Kiểm thử lưu, đọc lại từ một phiên khác, từ chối ngày tương lai, ngày trước firmware và mốc ghi đè baseline trước đó. |
| Dữ liệu tương lai lọt vào đường xu hướng dù thẻ và Alerts loại mẫu đó. | `towerMonitoringProcessor.js`, `sensorDataProcessor.js`, `towersPage.js`, `TowerVectorChart.js` và `listPage.js` áp dụng cùng điều kiện timestamp, giữ dữ liệu Z thiếu ở trạng thái không có giá trị và phân biệt mẫu Node với cửa sổ trung bình của bài báo. |
| 20.000 timestamp chỉ bao phủ phần gần nhất. | `Code.gs`, Edge Function `sensor-data`, `sensorDataService.js`, `towerHistoryService.js` và `historyRangeLoader.js` đọc các khoảng có cận thời gian và phân trang về trước. Kiểm thử trang liền kề, trùng timestamp, sai Tower và một phản hồi cũ đến sau khi lưu. |
| Lọc bằng mức độ và thời điểm cập nhật cuối bỏ sót các lần leo thang trong sự kiện đã phục hồi. | `alertProcessor.js`, `alertService.js`, `alertsPage.js`, `index.html` và `alerts.css` hiển thị mốc chuyển mức, mức cao nhất, phạm vi thời gian và bộ đếm trực tiếp. Các ca kiểm thử vượt ranh giới ngày, tháng, năm theo UTC+7 và kiểm tra cảnh báo đã Resolved vẫn nằm trong lịch sử Critical. |

Fixture [24 dòng Node ngày 19/12/2026](../tests/fixtures/node-2026-12-19.tsv) dùng baseline X = 0,08°, Y = 0,14°, Z = 0,16° có hiệu lực từ 00:00 UTC+7. Đồng hồ giả lập đặt sau mẫu cuối. Website và Apps Script cho kết quả giống nhau ở cả 24 mẫu.

| Giờ UTC+7 | Z Node (°) | Physical Tilt (°) | Trạng thái |
| --- | ---: | ---: | --- |
| 00:00 | 0,16 | 0,000 | Stable |
| 11:00 | 0,51 | 0,354 | Warning |
| 14:00 | 0,75 | 0,594 | Warning |
| 15:00 | 0,89 | 0,735 | Warning |
| 16:00 | 1,00 | 0,849 | Critical |
| 19:00 | 0,44 | 0,283 | Resolved / Stable |
| 23:00 | 0,16 | 0,000 | Stable |

Workbook có dữ liệu ngày 09, 10, 11 và 26/09 cùng ngày 02/10/2026. Ngày 02/09/2026 được kiểm tra bằng ca tổng hợp vì workbook không có dòng ngày đó. Tám ngày sinh từ seed cố định kiểm tra quy tắc áp dụng ngoài lịch thực nghiệm. Kết quả local dùng dữ liệu, đăng nhập, giao tiếp Sheets, Edge Function và EmailJS mô phỏng. Cấu hình firmware và xác nhận lưu trên dịch vụ đang vận hành thực hiện theo [hướng dẫn cập nhật](SENSOR_DATA_SETUP.md#release-checklist-for-baseline-and-alert-policy).

## Hồi quy phạm vi firmware trên catalog đã có revision

Lỗi nằm ở `readMeasurementCatalog_()`: một catalog có revision bỏ qua `SENSOR_NODE_FIRMWARE_FROM:<Tower ID>`. Kỳ thực nghiệm đã khai báo trong catalog vẫn được giải đúng. Một số mẫu gần đây có thể rơi vào kỳ tạo từ baseline cũ, trong khi các mẫu hợp lệ bên ngoài kỳ ấy vẫn thiếu quy ước. Khi đó Sheets và List còn X/Y, nhưng `MeasurementPeriods.evaluate()` không có quy ước để tạo vector. Canvas hiển thị trạng thái thiếu orientation theo đúng dữ liệu nhận được. Các ngày cụ thể trên production cần được đối chiếu với catalog và mốc nguồn thực tế.

| Phạm vi | Kết quả |
| --- | --- |
| Hồi quy ban đầu trên `0706419` | Ba mẫu Node hợp lệ đi qua catalog đã có revision nhưng Structural Tilt đều là null. |
| Hồi quy sau sửa | Các mẫu từ 10–17/12/2026, 19/12/2026 và 17/03/2027 hiển thị cùng Structural và Absolute Tilt với cùng số đo. Physical Tilt chỉ có từ mốc baseline. |
| Hồi quy bài báo | Các test Hình 11 ngày 09–10/09/2026 và trung bình 66 giờ vẫn đạt với workbook gốc. |
| Kiểm thử theo seed | 1.200 mẫu qua ba Tower, nhiều năm và toàn miền góc. Vector có norm xấp xỉ 1, hai góc nằm trong 0–180°, Physical Tilt bằng 0 khi vector trùng nhau. Dời mẫu sang ngày khác trong cùng phạm vi giữ nguyên vector và kết quả. Tính nhiều bộ giá trị trên cùng ngày cũng cho đúng kết quả tương ứng. |
| Ranh giới và lịch sử | Kiểm tra Z thiếu hoặc âm, đổi firmware, catalog xung đột, baseline cũ, ngày nhuận, mốc UTC+7 và phân trang 20.000 timestamp. |
| Kiểm tra build và tích hợp | Build đồng bộ các khối sinh tự động. 113/113 unit và integration test đạt. |
| Chrome smoke | Desktop và mobile đạt. Luồng Sheets giả lập → Apps Script → Edge → canvas dùng dữ liệu thực của fixture. Refresh nhận mẫu mới ngày 29/02/2028 và vẽ Physical Tilt 179,00° với cùng metadata. |

Mã vận hành thay đổi ở `google-apps-script/Code.gs`. `Read.test.cjs` và `tests/browser-smoke.cjs` bao phủ hồi quy. Các runtime test dùng chung nằm ở `tests/helpers/apps-script.cjs` và `tests/helpers/sensor-data-edge.cjs`. Edge production, frontend production, các kỳ mặc định, công thức và dữ liệu workbook giữ nguyên.

Đối chiếu nguồn thật bằng [quy trình preview và rollback](SENSOR_DATA_SETUP.md#preview-verified-firmware-coverage-and-roll-back). Commit này không thay đổi cấu hình hoặc triển khai Apps Script và Supabase trên production.

## Quy ước theo nguồn telemetry đã xác nhận

Kiểm tra trực tiếp URL Apps Script mà cấu hình Master tham chiếu trả về `ok: true`, phiên bản `tower-telemetry-v9-firmware-coverage`, tìm đúng tab TWR-01 và đúng headers. POST được xác thực tới URL đó trả 191 mẫu trong khoảng từ 10/12 đến hết 17/12/2026. Phản hồi công bố kỳ thực nghiệm tháng 9 và kỳ MPU6050 bắt đầu lúc 11:16:29 ngày 19/12 (UTC+7). Dữ liệu từ 10–17/12 nằm giữa hai kỳ. Mốc bắt đầu của kỳ thứ hai gắn với bản baseline `automaticPeriod` cũ. Supabase trả 401 khi truy vấn không có phiên đăng nhập. Chưa xác nhận phản hồi Edge production có xác thực.

Chạy trước và sau trên 237 mẫu thật đọc từ Apps Script và metadata thực tế đã trả về. Với mẫu cuối ngày 10/12, phản hồi cũ không dựng vector và không có Structural Tilt. Bản xem trước local với profile nguồn đã bật dựng vector, hiển thị Structural Tilt 0,14° và Absolute Tilt 0,142126669°. Physical Tilt vẫn không có giá trị vì mẫu đo trước baseline. Kết quả Physical Tilt trên mẫu ngày 19/12 giữ nguyên. Đối chiếu chạy tại local và chỉ đọc nguồn production.

`SENSOR_TELEMETRY_SOURCE:<Tower ID>` xác nhận quy ước MPU6050 cho các hàng chưa phân loại trên đúng tab. Apps Script ưu tiên khoảng lịch sử đã khai báo và chỉ xuất các khoảng bổ sung theo hợp đồng API hiện có. Các ranh giới tương thích được giữ để baseline vẫn gắn với đúng mốc, kể cả baseline cũ từng tự sinh một kỳ. Phần đọc không ghi lại catalog, baseline hoặc hàng đo.

Build và 115/115 unit/integration test đạt. Smoke test dùng trình duyệt desktop và mobile, Apps Script và Edge handler thực thi trên Sheets mô phỏng. Một dòng mới ngày 29/02/2028 hiển thị 3D sau Refresh mà không đổi metadata. Các kiểm thử riêng bao phủ ngày cũ, dữ liệu Z thiếu, baseline hỏng, Tower khác và kỳ ngoại lệ không xác minh. Diff của HTML, CSS, assets, JavaScript frontend và Edge production rỗng.

Bản sửa local chưa được triển khai. [Quy trình xác nhận nguồn, xem trước và áp dụng](SENSOR_DATA_SETUP.md#configure-a-verified-mpu6050-source-without-dates)
