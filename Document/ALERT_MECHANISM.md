# Cơ Chế Hoạt Động Của Hệ Thống Cảnh Báo (Alert Mechanism)

## 1. Tổng quan hệ thống cảnh báo

Hệ thống cảnh báo được thiết kế để theo dõi liên tục 2 chỉ số vận hành quan trọng của tháp / kết cấu:
1. **Độ nghiêng so với baseline**: Đánh giá góc nghiêng tổng hợp và các thành phần từ Roll và Pitch.
2. **Điện áp nguồn Pin (Battery Voltage)**: Cảnh báo khi nguồn cấp sụt giảm, đảm bảo thiết bị đo không bị mất nguồn đột ngột.

### Luồng xử lý dữ liệu tổng thể:

```mermaid
flowchart LR
    A["Mẫu đo đã lọc tại Node<br>(Google Sheets / LoRa)"] --> B["Khôi phục vector trọng lực<br>từ Roll và Pitch"]
    B --> C["Đánh giá thành phần và góc nghiêng<br>so với baseline đã xác nhận"]
    C --> D["Máy trạng thái sự kiện<br>(Alert Lifecycle Engine)"]
    D --> E["Giao diện Alerts<br>(UI Active / Stale / Resolved)"]
    D --> F["Dịch vụ EmailJS<br>(Thông báo qua Email)"]
```

---

## 2. Tiêu chuẩn đánh giá & Ngưỡng cảnh báo (Thresholds)

### 2.1. Góc nghiêng (Inclination)

Website và Apps Script đánh giá từng mẫu đã được Node lọc. Độ nghiêng tuyệt đối được đo từ trục Z+ của Node. Độ nghiêng tương đối là góc giữa hai vector trọng lực tại baseline và tại mẫu đang xét. Z của firmware hiện tại là Structural Tilt. Email hiển thị Z khi mẫu hợp lệ và có thể xác định quy ước; bản ghi gốc vẫn được giữ nguyên.

| Mức độ | Độ nghiêng tương đối mặc định |
| :--- | :--- |
| Normal | Dưới 0,30° |
| Warning | Từ 0,30° đến dưới 0,75° |
| Critical | Từ 0,75° |

Các ngưỡng X và Y mặc định là 0,30° mỗi trục và áp dụng cho hai thành phần góc nghiêng trong mặt phẳng baseline và chỉ kích hoạt Warning. Chỉ góc tương đối có ngưỡng Critical. Ngưỡng tùy chỉnh của Tower được áp dụng từ thời điểm đã lưu. Kênh độ nghiêng ở trạng thái **Unavailable** khi mẫu thiếu baseline phù hợp. Điện áp hợp lệ tiếp tục được đánh giá độc lập. Xem [thuật toán và quy trình xác nhận baseline](INCLINATION_ALGORITHM.md).

### 2.2. Điện áp Pin (Battery Voltage)

Điện áp danh định của ắc-quy/pin hệ thống được kiểm tra trực tiếp qua 2 ngưỡng:
* **Ngưỡng cảnh báo pin yếu (`warning`):** Mặc định $12.8\text{ V}$.
* **Ngưỡng xả sâu tới hạn (`critical`):** Mặc định $10.0\text{ V}$.

#### Bảng phân cấp điện áp pin:

| Mức độ (Level) | Điều kiện điện áp ($V$) | Ý nghĩa thực tế |
| :--- | :--- | :--- |
| **Normal** | $V \ge 12.8\text{ V}$ | Pin hoạt động tốt, dung lượng đủ. |
| **Warning** | $10.0\text{ V} \le V < 12.8\text{ V}$ | Nguồn pin yếu, cần kiểm tra sạc năng lượng mặt trời hoặc ắc-quy. |
| **Critical** | $V < 10.0\text{ V}$ | Pin cạn kiệt, xả sâu nguy hiểm, thiết bị sắp sập nguồn. |

---

## 3. Vòng đời sự kiện: Phân biệt `Severity` và `Status`

Trong mã nguồn (`alertProcessor.js`), cảnh báo không chỉ là một dòng log rời rạc mà được quản lý theo **phiên sự cố có vòng đời** (Lifecycle Tracking) theo từng Tháp và từng loại (`TowerID | Type`):

```mermaid
stateDiagram-v2
    [*] --> Normal : Giá trị trong ngưỡng an toàn
    
    Normal --> Active_Warning : Vượt ngưỡng cảnh báo (>= 1.0x T hoặc < 12.8V)
    note right of Active_Warning
        Tạo mới Alert:
        - Status = Active
        - Severity = Warning
    end note

    Normal --> Active_Critical : Vượt ngưỡng tới hạn ngay lập tức
    note right of Active_Critical
        Tạo mới Alert:
        - Status = Active
        - Severity = Critical
    end note

    Active_Warning --> Active_Critical : Tình trạng xấu đi (Escalation)
    note right of Active_Critical
        Cập nhật Alert:
        - Status = Active
        - Severity = Critical
        - PeakSeverity = Critical
    end note

    Active_Critical --> Active_Warning : Giá trị giảm nhẹ (vẫn vượt ngưỡng)
    note left of Active_Warning
        Giữ nguyên Alert,
        PeakSeverity vẫn là Critical
    end note

    Active_Warning --> Resolved : Giá trị trở về mức an toàn (< 1.0x T hoặc >= 12.8V)
    Active_Critical --> Resolved : Giá trị trở về mức an toàn

    note right of Resolved
        Kết thúc Alert:
        - Status = Resolved
        - Severity = Resolved
        - Ghi nhận ResolvedAt
    end note

    Resolved --> [*]
```

### So sánh chi tiết hai thuộc tính:

| Thuộc tính | Các giá trị | Vai trò & Mục đích |
| :--- | :--- | :--- |
| **Status** *(Trạng thái)* | `Active`<br>`Stale`<br>`Resolved` | `Active` là cảnh báo có mẫu đo còn mới. `Stale` là cảnh báo chưa có mẫu mới để xác minh trạng thái. `Resolved` có mẫu hợp lệ cho thấy chỉ số đã trở về dưới ngưỡng. |
| **Severity** *(Mức độ)* | `Critical`<br>`Warning`<br>`Resolved` | Thể hiện **mức độ nghiêm trọng** của chỉ số đo đạc:<br>• `Critical`: Cấp độ nguy hiểm cao nhất.<br>• `Warning`: Cấp độ cảnh báo chú ý.<br>• `Resolved`: Cấp độ khi đã an toàn. |

---

## 4. Cơ chế hoạt động trên giao diện Alerts (Web UI)

### 4.1. Bốn thẻ số liệu thống kê (Summary Metric Cards)
* **Total alerts:** Tổng số phiên sự cố được phát hiện trong toàn bộ lịch sử đo đang hiển thị (gồm `Active`, `Stale` và `Resolved`).
* **Critical alerts:** Chỉ đếm các sự cố **đang diễn ra** (`Status == Active`) và có mức độ nguy hiểm (`Severity == Critical`).
* **Battery alerts:** Chỉ đếm các sự cố về pin **đang diễn ra** (`Status == Active`).
* **Inclination alerts:** Chỉ đếm các sự cố độ nghiêng **đang diễn ra** (`Status == Active`).

---

### 4.2. Bộ lọc Mức độ nghiêm trọng (Severity Filter)
Người dùng có thể chuyển đổi nhanh qua các nút bấm trên thanh công cụ:
* **All:** Hiển thị toàn bộ lịch sử các cảnh báo.
* **Critical:** Chỉ hiển thị các cảnh báo có mức `Critical`, kể cả sự kiện `Stale`.
* **Warning:** Chỉ hiển thị các cảnh báo có mức `Warning`, kể cả sự kiện `Stale`.
* **Resolved:** Chỉ hiển thị các sự cố **đã khắc phục xong** (`Status == Resolved`).

---

### 4.3. Cấu trúc bảng lịch sử (Alert History Table)

| Cột | Ý nghĩa | Ví dụ |
| :--- | :--- | :--- |
| **Alert ID** | Mã định danh duy nhất của phiên sự cố | `ALT-3K8F1A2` |
| **Tower** | Tên trạm / tháp giám sát | `TWR-01` |
| **Type** | Loại cảnh báo kèm biểu tượng trực quan | `Battery` (Pin) hoặc `Inclination` (Độ nghiêng) |
| **Message** | Mô tả chi tiết chỉ số vi phạm | `Relative tilt reached critical level at 0.82° (threshold 0.75°).` |
| **Time** | Thời điểm cập nhật giá trị mới nhất | `2026/10/07 08:30:15` |
| **Severity** | Huy hiệu mức độ nghiêm trọng | `Critical` (Đỏ) / `Warning` (Vàng) / `Resolved` (Xanh) |
| **Status** | Huy hiệu trạng thái xử lý | `Active` / `Stale` / `Resolved` |
| **Action** | Nút `View` để mở rộng xem thông tin chi tiết | Xem giá trị đỉnh (`peakSeverity`), ngưỡng áp dụng, giờ bắt đầu (`triggeredAt`), giờ phục hồi (`resolvedAt`). |

---

## 5. Cơ chế gửi Email Cảnh báo (EmailJS Alert Engine)

Ngoài việc hiển thị trên giao diện người dùng, hệ thống còn tích hợp tự động gửi Email khẩn cấp qua **EmailJS**:

1. **Điều kiện kích hoạt gửi mail:**
   * Khi trạng thái chuyển từ `Normal` $\rightarrow$ `Warning` hoặc `Critical`.
   * Khi trạng thái leo thang (escalation) từ `Warning` $\rightarrow$ `Critical`.
   * Pin và độ nghiêng có trạng thái riêng. Khi có cảnh báo mới, mức tăng hoặc mẫu vi phạm dưới baseline mới, email cập nhật liệt kê các cảnh báo đang hoạt động. Trạng thái và hàng đợi được lưu để tránh gửi lặp sau khi khởi động lại. Chu kỳ nhắc lại mặc định 60 phút. Tại lần gửi hoặc thử lại, hệ thống kiểm tra trạng thái và tạo nội dung từ mẫu mới nhất. Mẫu quá 90 phút dừng email nhắc cho đến khi có dữ liệu mới.
2. **Nội dung email tự động điền:**
   * Tên tháp (`tower_id`), thời điểm ghi nhận (`detected_at`).
   * Mức độ nghiêm trọng (`severity`), tổng số lượng lỗi (`alert_count`).
   * Roll, Pitch, Structural Tilt, góc nghiêng tuyệt đối, góc nghiêng tương đối và điện áp pin. Template tùy chỉnh có thể dùng `current_x`, `current_y`, `current_z`, `absolute_tilt` và `relative_tilt`.
3. **An toàn hệ thống:** Việc gửi email được chạy độc lập sau khi nhả khóa ghi dữ liệu của Google Sheets, đảm bảo không làm gián đoạn hay nghẽn đường truyền dữ liệu LoRa từ trạm phần cứng.

## Bộ lọc và lịch sử Alerts Center

Bộ lọc Day, Month, Year và Custom dùng ngày dân sự tại `Asia/Ho_Chi_Minh`. Có thể kết hợp thời gian với Tower, loại cảnh báo, mức độ và thứ tự. Phiên cảnh báo xuất hiện trong các khoảng mà nó kéo dài. Trạng thái lịch sử chỉ dùng các chuyển mức đã xảy ra đến hết khoảng xem. Mục **Critical** vẫn tìm được phiên đã **Resolved** nếu phiên đã đạt Critical. Mở chi tiết để xem thời điểm phát hiện, chuyển mức, phục hồi và mức cao nhất.

Một mẫu hợp lệ trong ngưỡng cho biết phiên **Resolved**. Khi mất dữ liệu quá cửa sổ 90 phút hoặc đổi phạm vi baseline, phiên đang mở kết thúc ở **Stale** nếu chưa đo được phục hồi. Các thẻ thống kê đếm các phiên phù hợp với bộ lọc. **Live active alerts** lấy từ dữ liệu mới nhất của Tower đang chọn.

Alerts Center dựng sự kiện từ chuỗi mẫu đo, kể cả các trang lịch sử tải theo khoảng thời gian. Thời điểm chuyển mức trong danh sách là thời điểm mẫu đo. Việc gửi thực tế được theo dõi bởi trạng thái và hàng đợi EmailJS trong Apps Script. Endpoint đọc lịch sử không chạy bộ gửi email.
