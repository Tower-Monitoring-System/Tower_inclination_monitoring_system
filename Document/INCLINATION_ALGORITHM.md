# Thuật toán tính độ nghiêng của tháp

## Dữ liệu đầu vào

Node áp dụng DLPF, hiệu chuẩn, ánh xạ trục, Complementary, Kalman và trung bình trượt 10 mẫu trước khi truyền LoRa. Với firmware hiện tại, X là Roll, Y là Pitch theo quy ước của Node và Z là Structural Tilt tuyệt đối (0–180°). Master giải mã các góc theo đơn vị 0,01° thành độ và ghi cùng điện áp, thời điểm đo. Website và Apps Script giữ giá trị Z gốc trong lịch sử và tệp xuất.

`imu::tilt::fromGravity()` tính Roll bằng `atan2(gy, gz)` và Pitch nội bộ bằng `atan2(-gx, hypot(gy, gz))`. `nodeimu::legacyPitch()` đổi dấu Pitch nội bộ và phản chiếu góc qua ±90° khi `gz < 0`. Với `r = X × π/180` và `p = Y × π/180`, vector trọng lực có các thành phần sau.

```text
g = (sin(p), sin(r) × abs(cos(p)), cos(r) × abs(cos(p)))
```

Giá trị tuyệt đối của cos giữ đúng độ lớn hình chiếu trên YZ ở cả hai bán cầu. Roll cung cấp dấu cho `gy` và `gz`. Công thức sử dụng trực tiếp hệ trục đã ánh xạ ở Node.

## Góc tuyệt đối, góc tương đối và hướng

- Góc tuyệt đối đo từ Z+ của Node. Công thức là `atan2(hypot(gx, gy), gz) × 180/π`.
- Góc tương đối đo từ vector baseline `g0`. Công thức là `atan2(norm(g0 × g), g0 · g) × 180/π`. Cả hai góc nằm trong khoảng 0–180°.
- **Absolute Tilt Direction** lấy `atan2(gy, gx)` trong mặt phẳng XY của Node. Hướng không xác định khi vector đo song song với trục Z, kể cả khi góc tuyệt đối bằng 180°.
- **Relative Tilt Direction** nằm trong mặt phẳng vuông góc với baseline `g0`. Trục X của mặt phẳng theo hình chiếu của Node +X. Khi +X trùng hoặc đối diện baseline, trục X được suy ra từ Node +Y. Trục Y hoàn tất hệ trục thuận tay phải. Hướng được tính bằng `atan2(projectionY, projectionX)`. Hai vector cùng phương hoặc ngược phương đều có hướng tương đối không xác định. Khi thiếu baseline hợp lệ, hướng tương đối ở trạng thái **Unavailable**.
- Bảng hướng hiển thị cả hai giá trị cho cùng vector được chọn, kể cả vector từ cửa sổ lịch sử. Biểu đồ 3D vẽ vector đo và baseline trong hệ trục Node. Với baseline hợp lệ, mũi tên hướng tương đối được biểu diễn bằng tổ hợp hai trục tiếp tuyến của baseline trong tọa độ Node. Khi thiếu baseline, mũi tên hướng tuyệt đối nằm trong mặt phẳng XY của Node. Hướng không xác định được hiển thị là **No direction** và mũi tên tương ứng được bỏ qua. Hướng địa lý cần một tham chiếu độc lập.
- Hai thành phần cảnh báo bằng góc tương đối nhân với các thành phần chuẩn hóa của hình chiếu. X trong cấu hình cảnh báo vẫn gắn với Roll, tức phương +Y của biểu đồ khi baseline thẳng đứng. Y trong cấu hình vẫn gắn với Pitch, tức phương +X.

Mô-đun [gravityTilt.js](../js/logic/gravityTilt.js) dùng chung cho website và Google Apps Script V8. Chạy `node scripts/build.cjs` để cập nhật khối sinh tự động trong [Code.gs](../google-apps-script/Code.gs). Kiểm tra tính đồng bộ bằng `node scripts/build.cjs --check`. Góc chỉ được làm tròn khi hiển thị hoặc tạo email.

## Metadata của các giai đoạn đo

Apps Script gửi `meta.monitoring.measurementPeriods` đã giới hạn theo Tower ID. Mỗi mục có `towerId`, `firmware`, `effectiveFrom`, `effectiveThrough`, `coordinateConvention`, `zConvention`, `aggregation` và `baseline`. Hai đầu mút hợp lệ được tính bao gồm. Dùng giờ ISO 8601 với hậu tố `+07:00`. `effectiveThrough: null` mở kỳ cho các mẫu tương lai. Thiết bị hiện tại không gửi chuỗi firmware trong bản ghi LoRa. Người vận hành xác nhận firmware áp dụng cho từng Tower và mốc thời gian từ hồ sơ lắp đặt. Khi đổi firmware hoặc quy ước, xác định mốc chuyển giao giữa hai kỳ. Các lần đổi baseline trong cùng kỳ được lưu thành phiên bản riêng. Mẫu trùng kỳ sẽ thiếu kết quả suy ra cho đến khi sửa các mốc. JSON lỗi hoặc kỳ sai định dạng khiến Tower liên quan chỉ còn dữ liệu thô cho đến khi sửa danh mục.

- `roll-folded-pitch` là X/Y được lưu theo quy ước của Node hiện tại. `roll-principal-pitch` định nghĩa Pitch gốc tính bằng `atan2(-gx, hypot(gy,gz))` trong miền ±90°. Ghi `unknown` khi chưa xác minh X/Y.
- `structural-tilt` xác nhận Z gốc là Structural Tilt nếu nằm trong khoảng 0–180°. Ghi `yaw` nếu Z đã được xác nhận là Yaw, hoặc `unknown` khi chưa đủ bằng chứng. Giá trị Z gốc vẫn có trong List và Excel. Z âm luôn thiếu Structural Tilt, kể cả khi kỳ có cấu hình.
- `baseline` là X/Y đã xác nhận theo chính quy ước của kỳ. Z tham chiếu chỉ để đối chiếu. Dùng `baseline: null` khi chưa có baseline.
- `aggregation: "raw"` dùng mẫu đã lọc tại Node. `"three-records"` dành cho kỳ đã đóng. Sau khi mẫu cuối của kỳ hết cửa sổ theo dõi trực tiếp 90 phút, Dashboard và lịch sử cảnh báo dùng tối đa ba bản ghi liền kề trong cùng kỳ. Cửa sổ khởi động lại khi đổi kỳ, đổi baseline hoặc hai bản ghi cách nhau quá 90 phút. Dashboard ghi rõ số mẫu thực tế trong cửa sổ. Website tính các góc từ X/Y tổng hợp; Z chỉ tổng hợp khi toàn bộ cửa sổ có giá trị đã xác minh.

[Danh mục trong mã nguồn](../config/measurement-periods.json) ghi nhận đợt 66 giờ từ workbook gốc. Hồ sơ không có số phiên bản của bản firmware thực nghiệm nên dùng mã `field-build-unversioned`.

Chạy **Calibrate** rồi **Set baseline** trên Node đã lắp cố định. Chọn đúng Tower trong **System Settings → MPU6050 Reference**, nhập Initial X Roll, Initial Y Pitch và Initial Z Structural Tilt, rồi chọn **Save**. Baseline thông thường có hiệu lực từ giây kế tiếp theo đồng hồ Apps Script. Ngưỡng mới luôn theo thời điểm lưu ở máy chủ.

Tài khoản **Owner** có thể lưu **Effective time (UTC+7)** dựa trên thông số và thời điểm đã đối chiếu với Node hoặc hồ sơ lắp đặt. Chọn **Add a baseline** để thêm một mốc. Chọn một mốc đã lưu trong **Baseline history** để sửa thời điểm và giữ các thông số của bản ghi đó. Initial Z có thể để trống nếu kỳ lịch sử chưa xác minh Z là Structural Tilt.

Mốc khai báo phải nằm trong đúng kỳ firmware đã xác minh của Tower. Mốc hiệu chỉnh phải nằm trong kỳ gốc và không được trùng hay vượt qua mốc baseline khác. Bản ghi hiệu chỉnh được nối vào lịch sử và tham chiếu tới mốc cũ. Đối với mỗi mẫu, hệ thống dùng baseline có mốc hiệu lực gần nhất tại hoặc trước thời điểm đo trong cùng kỳ. Nếu chưa đến mốc đầu tiên, hệ thống dùng baseline đã xác nhận của danh mục nếu có. Kỳ tổng hợp lưu trữ có baseline của danh mục, gồm đợt thực nghiệm 66 giờ, được bảo vệ khi lưu từ Settings.

Để loại một baseline đã lưu khỏi tính toán, chọn nó trong **Baseline history** rồi chọn **Delete baseline**. Hệ thống ghi lại thao tác xóa và giữ các bản ghi gốc. Mẫu bị ảnh hưởng dùng baseline còn hiệu lực trong đúng kỳ đo nếu có. Khi kỳ đo thiếu baseline phù hợp, Physical Tilt không khả dụng.

Chọn một mục trong **Baseline history** rồi bấm **Save** mà không sửa mốc chỉ lưu lựa chọn xem trên trình duyệt. Nếu đã xác nhận cùng bộ thông số áp dụng cho một thời điểm khác, chọn **Use values for another date** rồi nhập thời điểm hiệu lực đã xác nhận và lưu. Thao tác này tạo một bản ghi mới trong kỳ đo đích. Mẫu sớm hơn mốc hiệu lực vẫn theo lịch sử baseline tại thời điểm đo.

Với tab đã xác nhận tất cả bản ghi ngoài các kỳ lịch sử khai báo đều có cùng quy ước MPU6050, chỉ cần một thuộc tính `SENSOR_TELEMETRY_SOURCE:<Tower ID>=node-folded-pitch-spatial-tilt`. Apps Script dùng quy ước nguồn để tính vector, Structural Tilt và Absolute Tilt cho các hàng chưa được phân loại. Các kỳ firmware khai báo được ưu tiên trong đúng phạm vi của chúng, kể cả kỳ ghi Yaw hoặc kỳ chưa xác minh. Bản ghi mới kế thừa quy ước của tab. Ngày hiệu lực và phạm vi baseline độc lập, chỉ dùng cho Physical Tilt và cảnh báo nghiêng.

Cấu hình `SENSOR_NODE_FIRMWARE_FROM:<Tower ID>` một lần khi hồ sơ lắp đặt xác nhận mốc firmware hiện tại. Apps Script dùng mốc này để cấp quy ước Roll X, Folded Pitch Y và Structural Tilt Z cho khoảng chưa được khai báo, kể cả khi danh mục của Tower đã có revision. Kỳ đo bắt đầu từ mốc firmware đã xác minh, độc lập với các lần lưu baseline. Danh mục riêng `SENSOR_MEASUREMENT_PERIODS:<Tower ID>` được chọn trước danh mục dùng chung `SENSOR_MEASUREMENT_PERIODS`. Kỳ khai báo trong danh mục và các mốc liên kết baseline được giữ nguyên. Mốc nguồn chỉ lấp khoảng trống đã xác minh và dừng khi gặp kỳ firmware khác. Để xác nhận nguồn hoạt động trở lại sau lần chuyển firmware, khai báo kỳ mới có mốc bắt đầu riêng trong danh mục.

Các Script Properties baseline và mốc `SENSOR_SPATIAL_TILT_FROM` hiện hữu vẫn được dùng cho TWR-01 ngoài các kỳ đã khai báo. `SENSOR_COORDINATE_FROM` có thể xác nhận mốc dùng quy ước X/Y của Node hiện tại, độc lập với quy ước Z. Các kỳ được khai báo có quyền ưu tiên đối với đúng Tower và thời điểm. Biểu đồ 3D và Absolute Tilt hiển thị khi có mẫu X/Y hợp lệ với quy ước đã xác minh, kể cả khi thiếu baseline hoặc Z. Physical Tilt chỉ hiển thị khi có baseline hợp lệ cho thời điểm đo. Kỳ dùng quy ước khác cần khai báo rõ. Dữ liệu ngoài các kỳ vẫn giữ nguyên X/Y/Z trong lịch sử.

## Đánh giá và mốc thời gian

Dashboard và Apps Script dùng chung hình học vector và ngưỡng đọc từ Script Properties. Structural Tilt là Z Node cung cấp. Absolute Tilt dùng +Z làm tham chiếu. Physical Tilt dùng vector baseline cùng kỳ làm tham chiếu. Mẫu lịch sử có thể hiển thị trạng thái cấu trúc tại thời điểm đo. Email và trạng thái trực tiếp chỉ đánh giá mẫu còn mới, dùng đúng baseline của mẫu và lấy trực tiếp giá trị đã lọc từ Node. Cảnh báo đang mở trước khi đổi kỳ tham chiếu hiển thị Stale nếu chưa có kết quả phục hồi trong kỳ đó.

Bài báo mô tả ngưỡng 0,30° và độ lệch vô hướng qua các phương trình (15)–(17). Website và Apps Script tiếp tục dùng độ lệch vector và các thành phần chiếu. Warning mặc định là 0,30° cho X, Y và góc tương đối. Critical mặc định là 0,75° và chỉ xét góc tương đối. Cả hai mức bao gồm điểm biên. Các ngưỡng đã lưu theo Tower có quyền ưu tiên. Ngưỡng theo trục có thể đưa trạng thái lên Warning, kể cả khi ngưỡng Warning tương đối của Tower cao hơn.

Lưu baseline qua Website tạo một phiên bản theo Tower trong `SENSOR_MONITORING_SETTINGS:<Tower ID>`. Mốc phiên bản và mốc xác lập baseline do người dùng khai báo được lưu riêng. Khởi động lại trình duyệt hoặc Apps Script vẫn đọc các phiên bản đã lưu. Giữ các phiên bản cũ để xem lại mẫu theo thời điểm đo. Giá trị legacy có xác nhận nhưng thiếu mốc hiệu lực chỉ dùng cho mẫu trực tiếp. Với firmware khác, quản trị viên cần xác minh quy ước X/Y và kỳ đo trong Apps Script trước khi cấu hình baseline. Độ mới của mẫu không xác nhận quy ước X/Y hoặc Z.

Master ghi theo giờ Việt Nam. Các mẫu quá 90 phút vẫn có thể truy xuất và xem trong lịch sử. Biểu đồ thể hiện khoảng cách theo timestamp. Dữ liệu đến sai thứ tự được sắp theo thời gian, với dòng hợp lệ nằm sau cùng được chọn nếu trùng timestamp. Mỗi phản hồi trả tối đa 20.000 timestamp duy nhất. Trang truy vấn thêm theo khoảng thời gian và dùng timestamp nhỏ nhất làm cận trên loại trừ của trang kế tiếp. Mẫu xa hơn 60 giây trong tương lai không xuất hiện trên biểu đồ, List hay Alerts.

## Lỗi và khôi phục lịch sử baseline

Dashboard phân biệt các trạng thái **Baseline not set**, **Baseline not yet effective**, **Baseline date unavailable**, **Measurement metadata incompatible**, **Baseline sync unavailable** và **Baseline configuration error**. Khi X/Y hợp lệ và hệ tọa độ đã xác minh, biểu đồ hiển thị vector đo, Absolute Tilt và hướng tuyệt đối nếu xác định được. Vector tham chiếu, hướng theo baseline và Physical Tilt dùng baseline phù hợp với thời điểm của mẫu.

Mỗi lần lưu baseline mới ghi Tower ID, thời điểm hiệu lực, quy ước X/Y đã xác minh và thông tin kỳ đo đang áp dụng. Với Tower đang dùng cấu hình legacy đã xác nhận và chưa có kỳ trong danh mục, bản ghi giữ quy ước đã xác minh cùng phạm vi legacy. Baseline có mốc hiệu lực hợp lệ vẫn dùng cho mẫu cũ hơn 90 phút. Các bản ghi cũ thiếu thông tin quy ước chỉ được dùng khi nguồn cấu hình đã xác minh cung cấp quy ước của chính mẫu đó.

Nếu `SENSOR_MONITORING_SETTINGS:<Tower ID>` chứa JSON lỗi, phiên bản sai thứ tự, baseline không hợp lệ hoặc thông tin thuộc Tower khác, Website báo **Baseline configuration error**. Cảnh báo nghiêng và Physical Tilt của Tower đó tạm dừng, kể cả khi Script Properties còn baseline dự phòng. Dữ liệu đo gốc, cảnh báo pin và góc tuyệt đối có quy ước đã xác minh vẫn được xử lý.

Để khôi phục, sao lưu giá trị lỗi để đối chiếu, rồi thay đúng Script Property của Tower bằng toàn bộ mảng JSON từ bản sao đã xác minh. Giữ nguyên mốc hiệu lực, Tower ID, thứ tự phiên bản, quy ước và phạm vi từng baseline. Tải lại cài đặt và đối chiếu với một mẫu lịch sử trước khi cập nhật thêm. Việc xóa thuộc tính hoặc điền mảng rỗng sẽ mất lịch sử và không phải quy trình khôi phục.
