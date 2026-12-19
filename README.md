# Tower Inclination Monitoring System

- **Developer:** Pham Ngoc Luat (Project Leader)
- **Developer:** Tran Huu Danh
- **Developer:** Tran Nguyen Hien
- **Developer:** Tran Thanh Quang
- **Major:** Electronics and Communication Engineering
- **Institution:** Can Tho University
- **Email:** pnluat@ctu.edu.vn

---

## Project Overview

**Tower Inclination Monitoring System** is an IoT-based structural health monitoring and early warning solution engineered specifically for **high-voltage power transmission towers**.

Utilizing long-range wireless communication (LoRa) and edge sensing nodes, the system continuously tracks key operational metrics directly from the tower structures:
- **3-Axis Inclination ($X, Y, Z$):** Real-time observation of static tilt angles and structural deformations, allowing early detection of foundation subsidence, soil erosion, or storm-induced stress.
- **Battery & Power Supply Voltage:** Continuous telemetry of battery voltage to guarantee uninterrupted operation of remote solar/battery-powered sensor nodes.
- **Multi-Channel Alerting:** Real-time visual alerts on the centralized web dashboard coupled with automated emergency notifications (via EmailJS) dispatched immediately to maintenance engineers whenever safety limits are exceeded.

---

## Web Interface

### 1. Tower Monitoring
Shows X/Y trends and a 3D orientation from verified Roll and Pitch. The selected sample shows Structural Z when verified and Physical Tilt when its baseline is in effect. Archived paper measurements use the verified three-record window.

![Tower Monitoring](Document/Image/web_1.png)

---

### 2. Sensor Data List
Presents validated telemetry logs (Date, Time, $X, Y, Z$ angles, Battery voltage) with flexible filtering options by Day, Month, or Custom Date Range, along with direct Excel (`.xlsx`) report export.

![Sensor Data List](Document/Image/web_2.png)

---

### 3. Alerts Center
Filter reconstructed events by Day, Month, Year, Custom dates, Tower, type, and severity. Event details show transitions and peak severity. Live active counts appear alongside the history.

![Alerts Center](Document/Image/web_3.png)

---

### 4. System Settings & Tower Management
After Calibrate and Set baseline on the mounted Node, enter its X/Y/Z reference in **System Settings** and select **Save MPU6050 settings**. A confirmed baseline time is optional. Apps Script stores the reference and thresholds for the selected tower. See the [inclination algorithm and baseline setup](Document/INCLINATION_ALGORITHM.md).

![System Settings](Document/Image/web_4.png)

---

## Project Structure

```text
Tower_inclination_monitoring_system/
│
├── index.html                   # Main application web dashboard
├── sign-in.html                 # User authentication interface
│
├── css/                         # UI stylesheets (Dashboard, Alerts, Towers, etc.)
├── js/                          # Frontend core logic, 3D vector rendering, and charts
├── supabase/                    # Supabase backend schema and Edge Functions
├── google-apps-script/          # Google Sheets telemetry ingestion and EmailJS service
├── Document/                    # Technical documentation, system diagrams, and assets
│   └── Image/                   # Web interface screenshots and hardware images
└── assets/                      # Icons, logos, and visual assets
```

## Build, verification, and deployment

```sh
node scripts/build.cjs
node scripts/build.cjs --check
node --test tests/*.test.cjs google-apps-script/*.test.cjs supabase/functions/sensor-data/*.test.cjs
node tests/browser-smoke.cjs [path-to-playwright] [path-to-chrome]
```

Python 3 reads the checked-in workbook used by the regression suite. The browser smoke test uses a mock authenticated session, Sheets readings, and write responses.

Publish a new version of the existing Apps Script deployment, deploy the generated Supabase `sensor-data` function, then publish the static Website from the same commit. The latest snapshot and each history page accept up to 20,000 unique timestamps. Date filters can retrieve earlier pages separately. All dates are in `Asia/Ho_Chi_Minh`. The deployment guides cover the verified firmware start and monitoring write secret. [Sensor data setup](Document/SENSOR_DATA_SETUP.md) · [Supabase setup](Document/SUPABASE_SETUP.md) · [Test report](Document/INCLINATION_TEST_REPORT.md)
