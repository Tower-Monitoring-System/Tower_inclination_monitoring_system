# Google Sheets & Apps Script Sensor Data Setup

This document guides you through setting up Google Sheets, the Google Apps Script Web App, Supabase Edge Functions, and EmailJS alerts for the **Tower Inclination Monitoring System**.

---

## 1. System Architecture & Data Paths

The system utilizes two distinct communication paths:

### A. Telemetry Write Path (Hardware/LoRa Master -> Google Sheets)
```text
ESP32 LoRa Master Node --(HTTP POST)--> Google Apps Script Web App (/exec)
                                        ├── Appends row to Google Sheets (TWR-01)
                                        ├── Tracks deduplication (__TELEMETRY_DEDUP)
                                        └── Evaluates alerts & dispatches EmailJS alert
```

### B. Telemetry Read Path (Dashboard Browser -> Google Sheets)
```text
Authenticated Web Browser --(HTTPS POST)--> Supabase sensor-data Edge Function
                                            --(HTTPS POST)--> Google Apps Script (/exec)
                                                              └── Reads Google Sheets rows
```

*The browser never receives the Google Apps Script URL or the shared secret directly.*

---

## 2. Prepare Google Sheets

1. Create a new Google Spreadsheet or open an existing one.
2. Copy the **Spreadsheet ID** from the browser URL:
   ```text
   https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit
   ```
3. Set the spreadsheet time zone to `GMT+07:00 Ho Chi Minh City` to match Master timestamps via **File > Settings > Calculation / Time zone**.
4. Each Tower is mapped to an individual sheet tab. The tab name must **exactly match** the Tower ID configured in **System Settings > Tower Management** (e.g., `TWR-01`).
5. Ensure the sheet has the required 6 columns in row 1:
   ```text
   Date | Time | X | Y | Z | Battery
   ```
   - **Date:** Date format (`YYYY-MM-DD` or `DD/MM/YYYY`).
   - **Time:** Time format (`HH:mm:ss` or `HH:mm`).
   - **X, Y, Z:** Roll and Pitch in degrees from `-180` to `180`, and Structural Tilt in degrees from `0` to `180` on current firmware. Historical Z stays as recorded.
   - **Battery:** Numeric voltage from `0` to `24` V.

*(Tip: You can let `setupTelemetryService()` create the tab, headers, and deduplication sheet automatically in Step 3).*

---

## 3. Configure and Deploy Google Apps Script

1. Open [Google Apps Script](https://script.google.com/) and create a new project.
2. Replace `Code.gs` with the repository file [`google-apps-script/Code.gs`](../google-apps-script/Code.gs).
3. Open **Project Settings > Script Properties** and add the required properties:

### Core Telemetry Properties

| Property | Required | Description | Example |
| :--- | :---: | :--- | :--- |
| `SENSOR_DATA_SHARED_SECRET` | **Yes** | Cryptographically secure secret (minimum 32 characters) shared with Supabase and Master Node. | `random_secret_32_chars_long` |
| `SENSOR_SHEET_ID` | **Yes** | Google Spreadsheet ID copied in Step 2. | `1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms` |
| `SENSOR_SHEET_NAME` | No | Fallback sheet tab name when no tower is specified. | `TWR-01` |

### EmailJS & Alert Properties

| Property | Required | Description | Example |
| :--- | :---: | :--- | :--- |
| `EMAIL_ALERT_ENABLED` | **Yes** | Enable or disable automated email alerts (`true` / `false`). | `true` |
| `EMAILJS_SERVICE_ID` | **Yes** | EmailJS Service ID. | `service_xxxxxxx` |
| `EMAILJS_TEMPLATE_ID` | **Yes** | EmailJS Template ID. | `template_xxxxxxx` |
| `EMAILJS_PUBLIC_KEY` | **Yes** | EmailJS Public Key (Account user ID). | `user_public_key_xxx` |
| `EMAILJS_PRIVATE_KEY` | No | EmailJS Private Access Token (if strict mode is enabled). | `access_token_xxx` |
| `ALERT_EMAIL_TO` | **Yes** | Recipient email address for alert notifications. | `operator@ctu.edu.vn` |
| `ALERT_BASELINE_CONFIRMED` | For inclination alerts | Set to `true` after confirming both angles with the tower stable. | `true` |
| `ALERT_INITIAL_X` | With confirmed baseline | Node Roll in degrees at baseline. | `0.04` |
| `ALERT_INITIAL_Y` | With confirmed baseline | Node Pitch in degrees at baseline. | `3.28` |
| `ALERT_INITIAL_Z` | No | Verified Node Structural Tilt at baseline, for display. | `3.28` |
| `ALERT_BASELINE_EFFECTIVE_FROM` | For historical Physical Tilt | Verified start of the current baseline in Vietnam time. | `2026-10-07T08:30:00+07:00` |
| `SENSOR_TELEMETRY_SOURCE:<Tower ID>` | For a confirmed MPU6050 source | Convention for all unclassified rows on the exact tower tab. The explicit firmware catalog still takes precedence. | `node-folded-pitch-spatial-tilt` |
| `SENSOR_NODE_FIRMWARE_FROM:<Tower ID>` | For a verified current Node, including a versioned catalog | Confirmed start of the Roll X, Folded Pitch Y, Spatial Tilt Z firmware. | `YYYY-MM-DDTHH:mm:ss+07:00` |
| `SENSOR_SPATIAL_TILT_FROM` | For explicit legacy Z provenance | Verified time when the current Z convention started on TWR-01. | `2026-10-07T07:00:00+07:00` |
| `SENSOR_COORDINATE_FROM` | No | Verified start of the current X/Y convention on TWR-01 if separate from Z. | `2026-10-07T07:00:00+07:00` |
| `SENSOR_MEASUREMENT_PERIODS` | No | JSON array that replaces the default catalog. See [metadata and alert rules](INCLINATION_ALGORITHM.md#metadata-của-các-giai-đoạn-đo). | See [default catalog](../config/measurement-periods.json). |
| `ALERT_TILT_X` | No | Roll component warning threshold (default `0.30°`). | `0.30` |
| `ALERT_TILT_Y` | No | Pitch component warning threshold (default `0.30°`). | `0.30` |
| `ALERT_RELATIVE_TILT_WARNING` | No | Relative tilt warning threshold (default `0.30°`). | `0.30` |
| `ALERT_RELATIVE_TILT_CRITICAL` | No | Relative tilt critical threshold (default `0.75°`). | `0.75` |
| `ALERT_BATTERY_WARNING` | No | Low battery warning threshold in Volts (default: `12.8`). | `12.8` |
| `ALERT_BATTERY_CRITICAL` | No | Critical battery threshold in Volts (default: `10.0`). | `10.0` |

Confirm the baseline using a valid sample while the tower is stable. Enter X and Y first, then set `ALERT_BASELINE_CONFIRMED=true`. Review any pre-existing X/Y properties before confirming them. The earlier setup populated zeros by default. Use the actual baseline from the mounted Node and retain the configured alert thresholds. Leave metadata dates or Z empty when their provenance is unknown. Set both the script and spreadsheet time zone to `Asia/Ho_Chi_Minh`. See the [algorithm and baseline procedure](INCLINATION_ALGORITHM.md).

4. **Initialize Sheets & Dedup Table:**
   - In the Apps Script code editor, select the function `setupTelemetryService` from the function dropdown and click **Run**.
   - Grant the required Google Spreadsheet read/write permissions.
   - This automatically verifies headers and creates the hidden deduplication sheet `__TELEMETRY_DEDUP`.
5. **(Optional) Test EmailJS Connection:**
   - Run the function `testEmailJsConnection` to confirm that EmailJS credentials and email delivery are working properly.
6. **Deploy Web App:**
   - Click **Deploy > New deployment**.
   - Select type: **Web app**.
   - Description: `Tower Telemetry Production`.
   - **Execute as:** `Me` (your Google account).
   - **Who has access:** `Anyone` (Supabase Edge Function and ESP32 Master authenticate using the shared secret).
   - Click **Deploy** and copy the **Web app URL** ending in `/exec`.
   - For an existing deployment, use **Deploy > Manage deployments > Edit > New version** to keep the `/exec` URL used by Master and Supabase. Then deploy `sensor-data` in the existing Supabase project before publishing the Website changes.
7. **Verify Deployment (Health Check):**
   - Paste the `/exec` URL into your browser address bar.
   - It will return a health check JSON object:
     ```json
     {
       "ok": true,
       "service": "tower-telemetry-v8-latest-history",
       "towerId": "TWR-01",
       "nodeId": 1,
       "secretConfigured": true,
       "sheetConfigured": true,
       "towerSheetFound": true,
       "headersValid": true,
       "emailAlertsEnabled": true,
       "emailJsConfigured": true
     }
     ```
   - Ensure all `*Configured` and `headersValid` fields are `true`.

---

## 4. Configure and Deploy Supabase Edge Functions

1. Install and login to Supabase CLI:
   ```bash
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   ```
2. Set Edge Function secrets (server-side only, never expose to frontend):
   ```bash
   supabase secrets set GOOGLE_APPS_SCRIPT_URL="https://script.google.com/macros/s/DEPLOYMENT_ID/exec"
   supabase secrets set GOOGLE_APPS_SCRIPT_SHARED_SECRET="YOUR_RANDOM_SECRET_KEY"
   supabase secrets set SENSOR_DATA_ALLOWED_ORIGINS="https://YOUR_DOMAIN.example,http://localhost:8000"
   ```
   *Note: `SENSOR_DATA_ALLOWED_ORIGINS` is a comma-separated list of allowed web origins without trailing slashes.*
3. Deploy the `sensor-data` Edge Function:
   ```bash
   supabase functions deploy sensor-data
   ```
4. Verify in `supabase/config.toml` that `verify_jwt = true` is set for `sensor-data`.

---

## 5. Hardware (Master Node) Ingestion Format

The ESP32 Master node sends HTTP POST requests directly to the Google Apps Script Web App URL (`/exec`).

### Single Record Payload (`action: "appendTelemetry"`):
```json
{
  "action": "appendTelemetry",
  "token": "YOUR_SHARED_SECRET",
  "towerId": "TWR-01",
  "nodeId": 1,
  "messageId": 1042,
  "date": "2026-10-07",
  "time": "10:08:30",
  "x": 2.84,
  "y": 3.82,
  "z": 0.86,
  "battery": 13.41,
  "temp": 32.5
}
```

### Batch Records Payload (`action: "appendTelemetryBatch"`):
```json
{
  "action": "appendTelemetryBatch",
  "token": "YOUR_SHARED_SECRET",
  "towerId": "TWR-01",
  "nodeId": 1,
  "records": [
    { "messageId": 1043, "date": "2026-10-07", "time": "10:09:00", "x": 2.85, "y": 3.80, "z": 0.85, "battery": 13.40 },
    { "messageId": 1044, "date": "2026-10-07", "time": "10:09:30", "x": 2.86, "y": 3.81, "z": 0.86, "battery": 13.39 },
    { "messageId": 1045, "date": "2026-10-07", "time": "10:10:00", "x": 2.84, "y": 3.82, "z": 0.86, "battery": 13.40 }
  ]
}
```

---

## 6. Frontend Client Configuration

The frontend configuration resides in [`js/core/config.js`](../js/core/config.js):

- `SENSOR_DATA_CONFIG`:
  - `edgeFunctionName`: Deployed Edge Function name (default: `"sensor-data"`).
  - `requestTimeoutMs`: Request timeout in milliseconds (default: `35000`).
  - `pollingIntervalMs`: Background polling interval when the tab is active (default: `15000` / 15 seconds).
  - `cacheTtlMs`: Client-side cache time-to-live (default: `15000`).
  - `pageSize`: Number of rows per page in Sensor Data List (default: `20`).
  - `maximumRecords`: Maximum unique timestamps per response (default: `20000`). Older timestamps are retrieved by interval and exclusive cursor.
- `ALERT_CONFIG`:
  - `pageSize`: Alerts table page size (default: `10`).

The authenticated sensor-data response includes verified measurement periods and saved monitoring settings for the requested Tower. The dashboard uses the Apps Script baseline and inclination thresholds. The browser stores its battery warning preference locally. Deploy the Apps Script and the Supabase Edge Function versions that include monitoring metadata before relying on relative readings in the dashboard.

---

## 7. Verification & Troubleshooting Checklist

1. **Check Apps Script Health Check:** Open the `/exec` URL in your browser. All checks must pass with `"ok": true`.
2. **Sign In to Dashboard:** Login via `sign-in.html` with an authorized account (`owner` or `operator`).
3. **Register Tower:** In **System Settings > Tower Management**, add a Tower whose ID exactly matches the Google Sheet tab name (e.g., `TWR-01`).
4. **View Monitoring & List:** Open **Towers** or **List** to verify real-time 3D vector orientation and data tables.
5. **Check Supabase Edge Function Logs:** In Supabase Dashboard > **Edge Functions > sensor-data > Logs**, check for upstream 200 OK responses.

### Editing MPU6050 settings from the website

Deploy the updated `Code.gs` as a new version of the Apps Script deployment that already serves the website. Run `node scripts/build.cjs` before deploying the Edge Function. In the Supabase Dashboard, open the existing `sensor-data` function, select **Code**, replace its `index.ts` with the entire repository file, and click **Deploy updates**. The build includes settings validation inside `index.ts`. The CLI can also deploy this file with `supabase functions deploy sensor-data`.

Add the same `SENSOR_MONITORING_WRITE_SECRET` to Apps Script **Script Properties** and to the Supabase project's **Edge Function Secrets**. Use a separate random value of at least 32 characters. Keep the existing telemetry and read secret in place. The write secret is server-side and is required in addition to the authenticated Supabase owner or operator session. Keep it out of browser files and the Master firmware.

For a confirmed MPU6050 tab, configure `SENSOR_TELEMETRY_SOURCE:<Tower ID>` once. Where only a dated installation is verified, use the existing `SENSOR_NODE_FIRMWARE_FROM:<Tower ID>` or a declared firmware period. Use the installation record to set the date. Keep the paper archive and any previous firmware periods that apply.

Run **Calibrate** then **Set baseline** on the mounted Node. In **System Settings → MPU6050 Reference**, select its Tower, enter Initial X Roll, Initial Y Pitch and Initial Z Structural Tilt, and select **Save**. The default reference starts in the next whole server second. Owners can add a reference in a verified past firmware period or correct a saved effective time in **Baseline history** after confirming the installation records. Deploy the updated Apps Script and Edge Function together before using historical writes. Confirm that **Reload settings** and a fresh session show the saved history. The range query accepts millisecond timestamps as `range.from` (inclusive) and `range.before` (exclusive) and returns the applied bounds in `meta.range`.

**Read current values** loads the selected Tower’s latest complete absolute X/Y/Z sample from its active, verified measurement period and fills the reference draft. It shows the measurement timestamp in Vietnam time. If the latest row is incomplete, it checks earlier rows from the same period. Review the displayed time and pose before selecting **Save**. Saving is a separate action.

Tilt thresholds can also be saved on their own. Battery settings use their own Apply button. Reload before editing again if another session saved first. Verified X/Y enable Absolute Tilt and the 3D orientation chart before a baseline exists. Physical Tilt requires a valid baseline at the sample time.

Apps Script requires a verified X/Y convention and Structural Tilt Z for the three-value baseline. If Save reports missing or conflicting metadata, the administrator checks the tower’s catalog using the installed firmware and verified effective dates before the operator retries. LoRa v1 does not carry an installed firmware identifier.

### Release checklist for baseline and alert policy

- Run `node scripts/build.cjs --check`. Update the existing Apps Script deployment, deploy Supabase `sensor-data`, then publish the Website from the same revision.
- Keep `SENSOR_MONITORING_SETTINGS:<Tower ID>`, the monitoring write secret on both services, and the Apps Script email state and queue. Preserve configured thresholds unless an operator approves a change. Existing explicit values, including earlier defaults written into Script Properties, take precedence over the new code defaults.
- Keep the verified historical catalogs `SENSOR_MEASUREMENT_PERIODS` and `SENSOR_MEASUREMENT_PERIODS:<Tower ID>`. Provide each active tower’s verified measurement period in Apps Script. In the catalog, use `yaw` for verified Yaw and `unknown` for unverified Z. An explicitly verified legacy X/Y or Z start on TWR-01 can still cover samples outside declared periods.
- Dashboard history and settings support named towers with individual Sheets. The existing Master ingestion and Apps Script email trigger serve TWR-01. No firmware or telemetry routing change is required for this release.

### Preview verified firmware coverage and roll back

1. Identify the exact Sheet tab and earliest date confirmed to use the current Node convention. Use installation and calibration records. A measured angle or a date selected on the website cannot establish the firmware.
2. Back up the values and note the presence or absence of these Script Properties in a secure location: `SENSOR_NODE_FIRMWARE_FROM:<Tower ID>`, `SENSOR_MEASUREMENT_PERIODS:<Tower ID>`, `SENSOR_MEASUREMENT_PERIODS`, `SENSOR_MONITORING_SETTINGS:<Tower ID>`, and the legacy coordinate, Spatial Z and baseline properties for TWR-01. Keep unrelated properties and secrets out of the export.
3. Add the updated `google-apps-script/Code.gs` to the editor. Before publishing or setting the property, run a temporary editor wrapper with the confirmed Tower ID and ISO timestamp. The preview reads existing metadata and performs no writes or email actions.

   ```javascript
   function previewVerifiedFirmware() {
     const result = previewMonitoringSource_("EXACT_TOWER_ID", "YYYY-MM-DDTHH:mm:ss+07:00");
     console.log(JSON.stringify(result, null, 2));
   }
   ```

4. Compare `beforePeriods` and `afterPeriods`. Resolve any `overlaps`, `invalidCatalog` or `invalidRevisions`. For each saved reference, compare `storedScope`, `beforeScope`, `afterScope` and `sameBaseline`. An older unprofiled reference may acquire the verified scope while retaining its original time and values. A confirmed legacy baseline with no recorded date is reported as `undatedLegacyBaseline`. Enter its confirmed date or establish a new baseline before replacing that tower’s legacy live configuration. A genuinely unknown history stays unavailable.
5. Set or update `SENSOR_NODE_FIRMWARE_FROM:<Tower ID>` only after the preview matches the verified coverage. The same value can be applied again. Keep existing catalog and settings revision properties. The server resolves coverage from those records on every read and does not persist a migration or alter Sheet rows.
6. Remove the temporary editor wrapper and update the **existing** Apps Script deployment through **Manage deployments → Edit → New version**. Confirm `tower-telemetry-v10-source-profile` at its existing `/exec` URL. The current Supabase `sensor-data` release already passes this response contract through. If the project is on an earlier release, deploy the repository’s `supabase/functions/sensor-data/index.ts` to the same function and project. Refresh the selected Tower after the short read cache expires.
7. To roll back the source declaration, restore the prior property value or remove the newly added property if it did not exist. To roll back code, select the prior Apps Script deployment version under the same URL. Recheck the preview and retain the backups. If baselines were saved against the new coverage after rollout, verify their scopes before rolling back. Keep those revisions and resolve the associated periods explicitly.

### Configure a verified MPU6050 source without dates

1. Confirm that every row outside the explicit historical catalog on the named Sheet tab uses Roll X, Folded Pitch Y and Structural Tilt Z. Explicit periods retain their own interpretation, including Yaw and unknown periods. For a mixed tab, classify exceptions before enabling the default. Use the dated mode when you can only verify a specific installation interval.
2. With the updated Apps Script saved, run a temporary editor wrapper. Replace `TWR-01` with the exact tab name. This is read-only.

   ```javascript
   function previewVerifiedMpu6050Source() {
     console.log(JSON.stringify(previewMonitoringSource_("TWR-01"), null, 2));
   }
   ```

3. Review `afterPeriods`, `overlaps`, and `references`. Existing relative-angle baselines keep their own effective times. If `undatedLegacyBaseline` is true, verify the calibration date or establish a dated reference before enabling the profile. Back up the relevant metadata properties.
4. In **Project Settings → Script properties**, set `SENSOR_TELEMETRY_SOURCE:TWR-01` to `node-folded-pitch-spatial-tilt` for the confirmed tab. The profile takes precedence over `SENSOR_NODE_FIRMWARE_FROM:TWR-01` for unclassified rows. Keep the catalog and baseline history properties. To roll back to the prior resolution, restore or remove only the source profile property.
5. Update the existing Apps Script deployment, confirm the version in its existing `/exec` health response, then refresh the browser for the affected Tower. Existing compatible Edge and static frontend deployments can continue using the same response fields. A newly appended day on that source needs no additional property or deployment.
