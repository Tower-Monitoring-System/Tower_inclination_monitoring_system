// Optional full DOM smoke: node tests/browser-smoke.cjs [path-to-playwright]
// All external calls are intercepted; no real accounts, Sheets, or emails.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.argv[2] || 'playwright');
const root = path.resolve(__dirname, '..');
const { harness: appsHarness } = require('./helpers/apps-script.cjs');
const { harness: edgeHarness } = require('./helpers/sensor-data-edge.cjs');
const sdk = `export function createClient() {
  return { auth: {
    async getUser() { return { data: { user: { id: 'smoke-user' } } }; },
    async getSession() { return { data: { session: { access_token: 'smoke-token' } } }; },
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    async signOut() { return {}; }
  }, from() { return { select() { return this; }, eq() { return this; },
    async maybeSingle() { return { data: { id: 'smoke-user', username: 'smoke', display_name: 'Smoke Test', role: 'owner' } }; }
  }; } };
}`;
new (require('node:vm').Script)(sdk.replace('export function', 'function'));
const monitoring = { baseline: { x: 0, y: 0 }, coordinateFrom: Date.parse("2026-10-07T00:00:00+07:00"), spatialTiltFrom: Date.parse("2026-10-07T00:00:00+07:00"),
  inclination: { x: 0.5, y: 0.5, criticalMultiplier: 1.5, relativeWarning: 0.5, relativeCritical: 0.75 } };
const contentTypes = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg'
};
const initialRows = [
  { Date: '2026-10-07', Time: '10:08:10', X: 2.65, Y: 3.76, Z: 4.60, Battery: 13.41 },
  { Date: '2026-10-07', Time: '10:08:20', X: 2.79, Y: 3.79, Z: 4.71, Battery: 13.41 },
  { Date: '2026-10-07', Time: '10:08:30', X: 2.84, Y: 3.82, Z: 4.76, Battery: 13.41 }
];

async function assertStableTowerCharts(page) {
  const layouts = await page.evaluate(async () => {
    const canvases = ['towerTrendCanvas', 'towerVectorCanvas'].map(id => document.getElementById(id));
    const layouts = [];
    for (let frame = 0; frame < 12; frame += 1) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const layout = canvases.map(canvas => {
        const plot = canvas.getBoundingClientRect();
        const card = canvas.closest('.tower-chart-card').getBoundingClientRect();
        return { height: plot.height, cardHeight: card.height, bitmapHeight: canvas.height,
          contained: plot.top >= card.top && plot.bottom <= card.bottom
            && plot.left >= card.left && plot.right <= card.right };
      });
      layouts.push(layout);
      if (layout.some(({ cardHeight }) => cardHeight > 720)) break;
    }
    return layouts;
  });
  for (const layout of layouts) {
    for (const { height, cardHeight, contained } of layout) {
      assert.ok(height >= 240 && cardHeight <= 720 && contained, `Unbounded or clipped chart: ${JSON.stringify(layout)}`);
    }
  }
  const [firstLayout] = layouts;
  const lastLayout = layouts.at(-1);
  for (const [index, { height, cardHeight, bitmapHeight }] of lastLayout.entries()) {
    assert.equal(height, firstLayout[index].height, 'plot height must remain stable across render frames');
    assert.equal(cardHeight, firstLayout[index].cardHeight, 'card height must remain stable across render frames');
    assert.equal(bitmapHeight, Math.floor(height * 1.5), 'high-DPI bitmap must match the CSS plot');
  }
}

(async () => {
  const server = http.createServer(async (request, response) => {
    const file = path.resolve(root, '.' + new URL(request.url, 'http://localhost').pathname);
    if (!file.startsWith(root + path.sep) || !/\.(html|js|css|png|jpg|svg)$/.test(file)) {
      response.writeHead(404).end(); return;
    }
    try {
      response.setHeader('Content-Type', contentTypes[path.extname(file)]);
      response.end(await fs.readFile(file));
    } catch { response.writeHead(404).end(); }
  });
  const screenshots = process.env.TOWER_SMOKE_SCREENSHOTS;
  if (screenshots) await fs.mkdir(screenshots, { recursive: true });
  const paperRows = JSON.parse(execFileSync(process.env.PYTHON || 'python', [
    path.join(__dirname, 'read-paper-workbook.py')
  ], { encoding: 'utf8' }));
  const appsScript = await fs.readFile(path.join(root, 'google-apps-script', 'Code.gs'), 'utf8');
  monitoring.measurementPeriods = JSON.parse(vm.runInNewContext(
    appsScript + '\nJSON.stringify(getMeasurementPeriods_({ getProperty: () => null }, "TWR-01"));'
  ));
  monitoring.settings = { revision: 0, writeEnabled: true, baseline: monitoring.baseline, inclination: monitoring.inclination, baselineHistory: [] };
  const otherMonitoring = {
    measurementPeriods: [{ towerId: 'TWR-02', firmware: 'verified-test-node',
      effectiveFrom: monitoring.coordinateFrom, effectiveThrough: Date.parse('2026-10-07T10:08:45+07:00'),
      coordinateConvention: 'roll-folded-pitch', zConvention: 'structural-tilt', aggregation: 'raw', baseline: null }],
    settings: { revision: 0, writeEnabled: true, baseline: null, inclination: monitoring.inclination } };
  let browser;
  let page;
  const consoleErrors = [];
  const errors = [];
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.argv[3] || undefined });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 1.5, timezoneId: 'UTC', locale: 'en-GB' });
    await context.addInitScript(() => {
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      const arc = CanvasRenderingContext2D.prototype.arc;
      window.orientationLabels = [];
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (this.canvas.id === 'towerVectorCanvas') {
          window.orientationLabels.push(text);
          if (text === '+Z') window.orientationZLabel = args[1];
        }
        return fillText.call(this, text, ...args);
      };
      CanvasRenderingContext2D.prototype.arc = function (x, y, radius, ...args) {
        if (this.canvas.id === 'towerVectorCanvas' && radius === 6) {
          window.orientationPivot = { x, y };
        }
        return arc.call(this, x, y, radius, ...args);
      };
      localStorage.setItem('tower-monitor.tower-registry.v1', JSON.stringify({ version: 1, towers: [
        { id: 'TWR-01', name: 'Tower 1', location: 'Test', addedAt: '2026-10-07T00:00:00Z' },
        { id: 'TWR-02', name: 'Tower 2', location: 'Test', addedAt: '2026-10-07T00:00:01Z' }
      ] }));
    });
    let releaseInitial;
    const initialGate = new Promise(resolve => { releaseInitial = resolve; });
    let rows = [...paperRows, ...initialRows];
    let fail = false;
    let limitRecentHistory = false;
    const historyRequests = [];
    const calls = [];
    const settingsWrites = [];
    let releaseReferenceRead;
    let backend;
    const backendOrigin = 'https://tower.example';
    const cors = { 'Access-Control-Allow-Origin': '*' };
    await context.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(origin)) return route.continue();
      if (url.startsWith('https://cdn.jsdelivr.net/npm/@supabase/')) {
        return route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: sdk });
      }
      if (url.includes('/functions/v1/sensor-data')) {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204,
          headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
        const request = route.request().postDataJSON();
        const { towerId } = request;
        if (backend) {
          const result = await backend.request(towerId, 'owner', backendOrigin, request);
          return route.fulfill({ status: result.status, contentType: 'application/json', headers: cors, body: await result.text() });
        }
        if (request.action === 'write-monitoring') {
          settingsWrites.push(request);
          const target = towerId === 'TWR-01' ? monitoring : otherMonitoring;
          if (towerId === 'TWR-02' && request.changes.baseline) {
            return route.fulfill({ status: 400, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
              body: JSON.stringify({ ok: false, errorCode: 'BASELINE_COORDINATE_REQUIRED',
                error: 'No verified X/Y convention is active. Ask an administrator to review this tower’s measurement period.' }) });
          }
          target.settings = { ...target.settings, ...request.changes, revision: request.revision + 1 };
          if (request.changes.baselineEffectiveFrom !== undefined) {
            target.settings.baselineHistory = target.settings.baselineHistory.filter(item =>
              item.from !== request.changes.historicalBaseline.corrects).concat({ from: request.changes.baselineEffectiveFrom,
              baseline: request.changes.baseline, firmware: 'node-folded-pitch-spatial-tilt' });
          }
          return route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify({ ok: true, meta: { action: request.action, towerId, monitoring: target } }) });
        }
        calls.push(towerId);
        if (calls.length === 1) await initialGate;
        if (releaseReferenceRead) await releaseReferenceRead;
        let data = towerId === 'TWR-02' ? [{ Date: '2026-10-07', Time: '10:08:30', X: -3, Y: 4, Z: 5, Battery: 12.5 }] : rows;
        const range = request.range;
        if (range) {
          historyRequests.push(range);
          data = data.filter(row => {
            const timestamp = Date.parse(row.Date + 'T' + row.Time + '+07:00');
            return timestamp >= range.from && timestamp < range.before;
          });
        } else if (limitRecentHistory && towerId === 'TWR-01') {
          data = data.filter(row => row.Date >= '2026-10-07');
        }
        return route.fulfill({ status: fail ? 502 : 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify(fail ? { ok: false, error: 'Sensor data source is unavailable.' }
            : { ok: true, data, meta: { towerId, monitoring: towerId === "TWR-01" ? monitoring : otherMonitoring,
              generatedAt: new Date().toISOString(), range, truncated: !range && limitRecentHistory && towerId === 'TWR-01' } }) });
      }
      // Fonts and unrelated CDNs are intentionally offline in this smoke run.
      return route.fulfill({ contentType: 'text/css', body: '' });
    });
    page = await context.newPage();
    await page.clock.setFixedTime(new Date("2026-10-07T10:09:00+07:00"));
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#towerSelect')?.value === 'TWR-01');
    for (const view of ['List', 'Alerts', 'Towers']) {
      await page.locator(`[data-nav-target="${view}"]`).first().click();
    }
    releaseInitial();
    await page.waitForFunction(() => document.querySelector('#towerCurrentX')?.textContent === '2.84°');
    await assertStableTowerCharts(page);
    assert.equal(calls.length, 1, 'first load and navigation must share one source request');
    assert.equal(await page.locator('#towerSelectedStatus').textContent(), 'Critical');
    assert.equal(await page.locator('#towerTiltAssessment').textContent(), 'Critical');
    assert.equal(await page.locator('#towerLiveNote').isVisible(), false);
    assert.equal(await page.locator('.tower-summary-grid').evaluate(element =>
      getComputedStyle(element).gridTemplateColumns.split(' ').length), 5);
    await page.locator('[data-nav-target="Alerts"]').first().click();
    assert.equal(await page.locator('#alertsTableBody > tr:not(.alerts-detail-row)').count(), 1);
    const timeBar = page.locator('.alerts-time-filters');
    const timeFilter = page.getByRole('group', { name: 'Alert date filters' });
    const dateRange = page.getByRole('group', { name: 'Date Range' });
    assert.equal(await timeBar.getByText('Time period', { exact: true }).count(), 0);
    const allDates = timeFilter.getByRole('radio', { name: 'All dates' });
    assert.equal(await allDates.isChecked(), true);
    assert.equal(await dateRange.isVisible(), false);
    await allDates.focus();
    await allDates.press('ArrowRight');
    assert.equal(await timeFilter.getByRole('radio', { name: 'Day', exact: true }).isChecked(), true);
    assert.equal(await dateRange.isVisible(), true);
    const dayPicker = dateRange.getByLabel('Select alert date');
    await dayPicker.fill('2026-10-07');
    if (screenshots) {
      await dayPicker.blur();
      await timeBar.screenshot({ path: path.join(screenshots, 'alerts-date-range-desktop.png') });
    }
    assert.equal(await page.locator('#alertsCriticalCount').textContent(), '1');
    assert.match(await page.locator('#alertsTableBody').textContent(), /10:08:30/);
    await timeFilter.getByRole('radio', { name: 'Month', exact: true }).check();
    await page.locator('#alertsMonth').fill('2026-11');
    assert.equal(await page.locator('#alertsTotalCount').textContent(), '0');
    assert.match(await page.locator('#alertsLiveSummary').textContent(), /1 Critical/);
    await timeFilter.getByRole('radio', { name: 'Year', exact: true }).check();
    await page.locator('#alertsYear').fill('2026');
    await page.locator('[data-alert-severity="critical"]').click();
    assert.equal(await page.locator('#alertsCriticalCount').textContent(), '1');
    await timeFilter.getByRole('radio', { name: 'Custom', exact: true }).check();
    await page.locator('#alertsStart').fill('2026-10-07');
    await page.locator('#alertsEnd').fill('2026-10-07');
    await page.locator('#alertTypeFilter').selectOption('inclination');
    await page.locator('#alertSortOrder').selectOption('oldest');
    await page.locator('#alertsTableBody .alert-view-button').first().click();
    const event = page.getByRole('list', { name: 'Event timeline' }).getByRole('listitem').first();
    assert.equal(await event.locator('.alert-timeline-state').textContent(), 'Critical');
    assert.match(await event.locator('time').textContent(), /10:08:10/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('#sidebar').getBoundingClientRect().right <= 1);
    assert.ok(await timeBar.evaluate(bar => bar.scrollWidth <= bar.clientWidth));
    assert.equal(await page.locator('#alertsStart').isVisible(), true);
    assert.equal(await page.locator('#alertsEnd').isVisible(), true);
    if (screenshots) {
      await timeBar.screenshot({ path: path.join(screenshots, 'alerts-date-range-mobile.png') });
    }
    await allDates.check();
    assert.equal(await dateRange.isVisible(), false);
    await page.setViewportSize({ width: 1440, height: 1080 });

    await page.locator('[data-nav-target="List"]').first().click();
    assert.equal(await page.locator('#sensorTableBody > tr').count(), 3);
    const downloadEvent = page.waitForEvent('download');
    await page.locator('#listExportButton').click();
    const workbook = await downloadEvent;
    assert.match(workbook.suggestedFilename(), /\.xlsx$/);
    assert.equal(await workbook.failure(), null);
    assert.equal((await fs.readFile(await workbook.path())).subarray(0, 2).toString(), 'PK');

    rows = [...rows, { Date: '2026-10-07', Time: '10:08:40', X: 3.12, Y: 3.88, Z: 4.98, Battery: 13.40 }];
    // Wait on the actual 15-second poll, with no MQTT or manual navigation.
    await page.waitForFunction(() => document.querySelector('#sensorTableBody')?.textContent.includes('10:08:40'), null, { timeout: 25000 });
    await page.locator('[data-nav-target="Towers"]').first().click();
    await page.waitForFunction(() => document.querySelector('#towerCurrentX')?.textContent === '3.12°');

    fail = true;
    await page.locator('#towerRefreshButton').click();
    await page.waitForFunction(() => !document.querySelector('#towerErrorBanner').hidden);
    assert.equal(await page.locator('#towerCurrentX').textContent(), '3.12°');
    fail = false;
    await page.locator('#towerRefreshButton').click();
    await page.waitForFunction(() => document.querySelector('#towerErrorBanner').hidden);
    await page.evaluate(() => { window.orientationLabels.length = 0; });
    await page.locator('#towerSelect').selectOption('TWR-02');
    await page.waitForFunction(() => document.querySelector('#towerCurrentBattery')?.textContent === '12.50 V');
    assert.equal(await page.locator('#towerCurrentX').textContent(), '-3.00°');
    assert.equal(await page.locator('#towerCurrentZ').textContent(), '5.00°');
    assert.match(await page.locator('#towerAbsoluteTilt').textContent(), /Absolute 5.00°/);
    assert.ok(await page.locator('#towerAbsoluteTilt').isVisible());
    assert.equal(await page.locator('#towerResultant').textContent(), '—');
    assert.equal(await page.locator('#towerDirection').textContent(), 'Relative: Unavailable');
    assert.equal(await page.locator('#towerAbsoluteDirection').textContent(), 'Absolute: Toward +X / −Y');
    await page.waitForFunction(() => window.orientationLabels.includes('Absolute direction')
      && window.orientationLabels.some(label => label.startsWith('From +Z ')));
    assert.ok(!await page.evaluate(() => window.orientationLabels.includes('Initial reference')));
    assert.ok(!await page.evaluate(() => window.orientationLabels.includes('Relative direction')));
    assert.equal(await page.locator('#towerBaselineLegend').isVisible(), false);
    assert.equal(await page.locator('#towerSelectedStatus').textContent(), 'Baseline not set');
    assert.equal(await page.locator('#towerTiltAssessment').textContent(), 'Baseline not set');
    assert.ok(!await page.locator('#towerVectorFallback').isVisible());
    if (screenshots) {
      await page.screenshot({ path: path.join(screenshots, 'tower-dashboard-no-baseline.png'), fullPage: true });
    }
    await page.locator('#towerSelect').selectOption('TWR-01');
    await page.waitForFunction(() => document.querySelector('#towerCurrentX')?.textContent === '3.12°');
    await page.waitForFunction(() => window.orientationLabels.includes('Initial reference'));
    assert.equal(await page.locator('#towerBaselineLegend').isVisible(), true);
    const vectorCanvas = page.locator('#towerVectorCanvas');
    const canvasFrame = () => page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      return { pivot: window.orientationPivot, height: window.orientationPivot.y - window.orientationZLabel - 7 };
    });
    await vectorCanvas.focus();
    assert.match(await vectorCanvas.getAttribute('aria-label'), /Zoom 140 percent/);
    const normal = await canvasFrame();
    await vectorCanvas.press('Equal');
    assert.match(await vectorCanvas.getAttribute('aria-label'), /Zoom 150 percent/);
    assert.equal(await page.locator('.tower-vector-wrap :is(button, output)').count(), 0);
    const zoomed = await canvasFrame();
    assert.ok(Math.abs(zoomed.height / normal.height - 150 / 140) < 0.001);

    await vectorCanvas.scrollIntoViewIfNeeded();
    const bounds = await vectorCanvas.boundingBox();
    const dragX = bounds.x + bounds.width * 0.34;
    const dragY = bounds.y + bounds.height * 0.55;
    await page.mouse.move(dragX, dragY);
    await page.mouse.down();
    await page.mouse.move(dragX + bounds.width * 0.42, dragY, { steps: 14 });
    await page.mouse.up();
    assert.doesNotMatch(await vectorCanvas.getAttribute('aria-label'), /View 325 degrees/);
    assert.match(await vectorCanvas.getAttribute('aria-label'), /Zoom 150 percent/);
    assert.deepEqual(await canvasFrame(), zoomed);
    assert.ok(await vectorCanvas.evaluate(async canvas => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const context = canvas.getContext('2d');
      const { width, height } = canvas;
      const alphaClear = (x, y, w, h) =>
        context.getImageData(x, y, w, h).data.every((value, index) => index % 4 !== 3 || value === 0);
      return !alphaClear(3, 3, width - 6, height - 6) &&
        alphaClear(0, 0, width, 3) && alphaClear(0, height - 3, width, 3) &&
        alphaClear(0, 0, 3, height) && alphaClear(width - 3, 0, 3, height);
    }));
    if (screenshots) {
      await vectorCanvas.blur();
      await page.locator('.vector-card').screenshot({ path: path.join(screenshots, 'tower-orientation-fitted.png') });
    }
    await vectorCanvas.press('Home');
    assert.match(await vectorCanvas.getAttribute('aria-label'), /View 325 degrees.*Zoom 140 percent/);
    await vectorCanvas.dispatchEvent('wheel', { deltaY: -80, cancelable: true });
    assert.match(await vectorCanvas.getAttribute('aria-label'), /Zoom 150 percent/);
    await vectorCanvas.press('Minus');
    assert.match(await vectorCanvas.getAttribute('aria-label'), /Zoom 140 percent/);
    await vectorCanvas.blur();
    await page.setViewportSize({ width: 1920, height: 900 });
    await assertStableTowerCharts(page);
    assert.ok(await page.locator('.tower-charts-grid').evaluate(grid => {
      const trend = grid.querySelector('.trend-card').getBoundingClientRect();
      const vector = grid.querySelector('.vector-card').getBoundingClientRect();
      const axes = grid.querySelector('.tower-axis-values').getBoundingClientRect();
      const plot = grid.querySelector('.tower-vector-wrap').getBoundingClientRect();
      const status = grid.querySelector('.tower-orientation-side').getBoundingClientRect();
      return trend.top === vector.top && trend.right < vector.left
        && axes.right < plot.left && plot.right < status.left;
    }), 'desktop layout keeps the orientation plot between its metric columns');
    const trendCanvas = page.locator('#towerTrendCanvas');
    await trendCanvas.focus();
    await trendCanvas.press('ArrowLeft');
    const tooltip = page.locator('#towerTrendTooltip');
    await tooltip.locator('strong').waitFor({ state: 'visible' });
    assert.match(await tooltip.textContent(), /2\.84°.*3\.82°/);
    assert.ok(await tooltip.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const plot = element.parentElement.getBoundingClientRect();
      return rect.top >= plot.top && rect.bottom <= plot.bottom && rect.left >= plot.left && rect.right <= plot.right;
    }));
    await trendCanvas.hover({ position: { x: 5, y: 20 } });
    await trendCanvas.blur();
    if (screenshots) {
      await page.waitForFunction(() => !document.querySelector('#dashboardToast').classList.contains('is-visible'));
      await page.locator('.tower-charts-grid').screenshot({ path: path.join(screenshots, 'tower-charts-desktop.png'), animations: 'disabled', scale: 'css' });
    }
    await page.setViewportSize({ width: 1440, height: 1080 });
    await page.locator('[data-nav-target="System settings"]').first().click();
    const settings = page.locator('#settingsPage');
    assert.equal(await settings.getByText(/Advanced Settings|Measurement Metadata/).count(), 0);
    assert.equal(await settings.locator('#measurementMetadata, #saveMeasurementMetadata').count(), 0);
    assert.equal(await settings.locator('#baselineEffectiveTime').count(), 1);
    assert.equal(await settings.locator('#baselineHistoryFields input[type="checkbox"]').count(), 0);
    const latestSample = settings.locator('#settingsCurrentValues');
    assert.equal(await latestSample.textContent(), '');
    assert.equal(await latestSample.isVisible(), false);
    const read = settings.locator('#settingsReadValues');
    const idleIcon = read.locator('use[href="#icon-refresh"]');
    const spinner = read.locator('use[href="#icon-spinner"]');
    const isDisplayed = icon => icon.evaluate(element => getComputedStyle(element).display !== 'none');
    assert.equal(await isDisplayed(idleIcon), true);
    assert.equal(await isDisplayed(spinner), false);
    if (screenshots) await read.screenshot({ path: path.join(screenshots, 'request-icon-idle.png') });
    let finishReferenceRead;
    releaseReferenceRead = new Promise(resolve => { finishReferenceRead = resolve; });
    const callsBeforeRead = calls.length;
    await read.click();
    assert.equal(await read.isDisabled(), true);
    assert.equal(await read.getAttribute('aria-busy'), 'true');
    assert.match(await latestSample.textContent(), /Reading the latest absolute angles for TWR-01/);
    assert.equal(await isDisplayed(idleIcon), false);
    const frames = await spinner.evaluate(element => {
      const animation = element.getAnimations()[0];
      animation.pause();
      const frames = [0, 200, 400, 600].map(time => {
        animation.currentTime = time;
        const matrix = element.getCTM();
        const center = new DOMPoint(12, 12).matrixTransform(matrix);
        return { x: center.x, y: center.y, angle: Math.atan2(matrix.b, matrix.a) };
      });
      animation.play();
      return frames;
    });
    assert.ok(frames.every(frame => Math.hypot(frame.x - frames[0].x, frame.y - frames[0].y) < 0.01));
    assert.ok(Math.abs(frames[1].angle - Math.PI / 2) < 0.01);
    if (screenshots) await read.screenshot({ path: path.join(screenshots, 'request-icon-loading.png') });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await spinner.evaluate(element => getComputedStyle(element).animationName), 'none');
    assert.equal(await isDisplayed(spinner), true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    finishReferenceRead();
    releaseReferenceRead = null;
    await page.waitForFunction(() => document.querySelector('#settingsCurrentValues').textContent.includes('Sample read'));
    assert.match(await latestSample.textContent(), /TWR-01.*10:08:40 \(UTC\+7\)/);
    assert.equal(await read.getAttribute('aria-busy'), 'false');
    assert.equal(await isDisplayed(idleIcon), true);
    assert.equal(await isDisplayed(spinner), false);
    assert.ok(calls.length > callsBeforeRead);
    assert.equal(settingsWrites.length, 0);
    const save = settings.getByRole('button', { name: 'Save', exact: true });
    assert.equal(await save.getAttribute('id'), 'saveMonitoringSettings');
    const xReference = page.locator('[data-monitoring-value="baseline.x"]');
    const yReference = page.locator('[data-monitoring-value="baseline.y"]');
    const zReference = page.locator('[data-monitoring-value="baseline.z"]');
    const relativeWarning = page.locator('[data-monitoring-value="inclination.relativeWarning"]');
    await page.waitForFunction(() => !document.querySelector('[data-monitoring-value="baseline.x"]').disabled);
    assert.deepEqual(await Promise.all([xReference.inputValue(), yReference.inputValue(), zReference.inputValue()]),
      ['3.12', '3.88', '4.98']);
    assert.equal(await save.isEnabled(), true);
    await xReference.fill('0.08');
    await yReference.fill('0.14');
    await zReference.fill('0.16');
    await relativeWarning.fill('0.80');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Relative Critical must exceed Relative Warning'));
    assert.equal(settingsWrites.length, 0);
    await relativeWarning.fill('0.35');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Settings saved for TWR-01'));
    assert.deepEqual(settingsWrites, [{ towerId: 'TWR-01', action: 'write-monitoring', revision: 0, changes: {
      baseline: { x: 0.08, y: 0.14, z: 0.16 },
      inclination: { x: 0.5, y: 0.5, relativeWarning: 0.35, relativeCritical: 0.75 }
    } }]);

    await page.locator('#monitoringTower').selectOption('TWR-02');
    await relativeWarning.fill('0.4');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Settings saved for TWR-02'));
    assert.equal(settingsWrites.length, 2);
    assert.deepEqual(settingsWrites[1], { towerId: 'TWR-02', action: 'write-monitoring', revision: 0, changes: {
      inclination: { x: 0.5, y: 0.5, relativeWarning: 0.4, relativeCritical: 0.75 }
    } });
    assert.equal(await xReference.inputValue(), '');
    await read.click();
    await page.waitForFunction(() => document.querySelector('#settingsCurrentValues').textContent.includes('current X/Y convention for TWR-02'));
    assert.deepEqual(await Promise.all([xReference.inputValue(), yReference.inputValue(), zReference.inputValue()]),
      ['', '', '']);
    assert.equal(settingsWrites.length, 2);
    await xReference.fill('0.1');
    await yReference.fill('0.2');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Initial Z'));
    assert.equal(settingsWrites.length, 2);
    await zReference.fill('0.23');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('No verified X/Y convention'));
    assert.equal(settingsWrites.length, 3);
    assert.equal(await xReference.inputValue(), '0.1');
    await page.locator('#monitoringTower').selectOption('TWR-01');
    await page.waitForFunction(() => document.querySelector('[data-monitoring-value="baseline.x"]').value === '0.08');
    if (screenshots) {
      await page.screenshot({ path: path.join(screenshots, 'mpu6050-settings.png'), fullPage: true, animations: 'disabled' });
    }
    await page.locator('#towerManagementId').fill('TWR-03');
    await page.locator('#towerManagementName').fill('Tower Smoke');
    await page.locator('#towerManagementLocation').fill('Test position');
    await page.locator('#towerManagementSave').click();
    await page.waitForFunction(() => document.querySelector('#towerManagementTableBody').textContent.includes('TWR-03'));
    await page.locator('[data-nav-target="Towers"]').first().click();
    await page.locator('#towerSelect').selectOption('TWR-01');
    await page.waitForFunction(() => document.querySelector('#towerCurrentX')?.textContent === '3.12°');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => {
      const canvas = document.querySelector('#towerVectorCanvas');
      return canvas.clientWidth > 150 && canvas.clientWidth <= window.innerWidth
        && document.querySelector('#sidebar').getBoundingClientRect().right <= 1;
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await assertStableTowerCharts(page);
    assert.ok(await vectorCanvas.evaluate(canvas => {
      const plot = canvas.getBoundingClientRect();
      const layout = canvas.closest('.tower-vector-layout');
      const axes = layout.querySelector('.tower-axis-values').getBoundingClientRect();
      const status = layout.querySelector('.tower-orientation-side').getBoundingClientRect();
      return axes.bottom < plot.top && plot.bottom < status.top && plot.width === axes.width;
    }), 'mobile layout keeps readings above the plot and orientation status below');
    await vectorCanvas.scrollIntoViewIfNeeded();
    const mobilePlot = await vectorCanvas.boundingBox();
    const touch = await context.newCDPSession(page);
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    const centerX = mobilePlot.x + mobilePlot.width / 2;
    const centerY = mobilePlot.y + mobilePlot.height / 2;
    const fingers = gap => [
      { x: centerX - gap / 2, y: centerY, id: 1 },
      { x: centerX + gap / 2, y: centerY, id: 2 }
    ];
    const startFingers = fingers(80);
    const mobileDefault = await canvasFrame();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [startFingers[0]] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: startFingers });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(64) });
    await page.waitForFunction(() => document.getElementById('towerVectorCanvas').ariaLabel.includes('Zoom 112 percent'));
    assert.match(await vectorCanvas.getAttribute('aria-label'), /View 325 degrees.*Zoom 112 percent/);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(96) });
    await page.waitForFunction(() => document.getElementById('towerVectorCanvas').ariaLabel.includes('Zoom 150 percent'));
    assert.match(await vectorCanvas.getAttribute('aria-label'), /View 325 degrees.*Zoom 150 percent/);
    assert.ok((await canvasFrame()).height > mobileDefault.height);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await touch.detach();
    await vectorCanvas.press('Home');
    await vectorCanvas.blur();
    if (screenshots) {
      await page.waitForFunction(() => !document.querySelector('#dashboardToast').classList.contains('is-visible'));
      await page.mouse.move(0, 0);
      await page.locator('.tower-charts-grid').screenshot({
        path: path.join(screenshots, 'tower-charts-mobile.png'), animations: 'disabled', scale: 'css',
        style: '.topbar, .skip-link { visibility: hidden }'
      });
    }
    await page.clock.setFixedTime(new Date("2026-10-07T12:00:00+07:00"));
    await page.locator('#towerRefreshButton').click();
    await page.locator('#towerLiveNote').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#towerSelectedStatus').textContent(), 'Baseline date unavailable');
    assert.equal(await page.locator('#towerCurrentX').textContent(), '3.12°');
    assert.equal(await page.locator('#towerResultant').textContent(), '—');
    assert.ok(!await page.locator('#towerVectorFallback').isVisible());
    limitRecentHistory = true;
    await page.locator('#towerRefreshButton').click();
    await page.locator('#towerRefreshButton').waitFor({ state: 'visible' });
    for (const [day, pitch, z] of [['2026-09-09', '0.14°', '0.16°'], ['2026-09-10', '0.15°', '0.17°']]) {
      await page.locator('#towerDayPicker').fill(day);
      await page.waitForFunction(({ pitch, z }) => document.querySelector('#towerCurrentY').textContent === pitch
        && document.querySelector('#towerCurrentZ').textContent === z, { pitch, z });
      assert.equal(await page.locator('#towerCurrentX').textContent(), '0.07°');
      assert.equal(await page.locator('#towerResultant').textContent(), '0.01°');
      assert.equal(await page.locator('#towerVectorX').textContent(), '0.07°');
      assert.equal(await page.locator('#towerVectorY').textContent(), pitch);
      assert.equal(await page.locator('#towerVectorZ').textContent(), z);
      assert.equal(await page.locator('#towerVectorResultant').textContent(), '0.01°');
      assert.equal(await page.locator('#towerDirection').textContent(), 'Relative: Toward +X / −Y');
      assert.equal(await page.locator('#towerAbsoluteDirection').textContent(), 'Absolute: Toward +X / +Y');
      assert.equal(await page.locator('#towerSelectedStatus').textContent(), 'Stable');
      assert.equal(await page.locator('#towerTiltAssessment').textContent(), 'Stable');
      assert.equal(await page.locator('#towerLiveNote').textContent(), 'No recent data');
      assert.equal(await page.locator('#towerLiveNote').isVisible(), true);
      assert.match(await page.locator('#towerLastReading').textContent(), /3-sample window/);
      await page.waitForFunction(() => window.orientationLabels.includes('Avg tilt 0.01°')
        && window.orientationLabels.includes('Relative direction'));
      if (screenshots) {
        await page.setViewportSize({ width: 1440, height: 1080 });
        await page.evaluate(() => {
          document.activeElement?.blur();
          window.scrollTo({ top: 0, behavior: 'instant' });
        });
        await page.waitForFunction(() => !document.querySelector('#dashboardToast').classList.contains('is-visible'));
        await page.screenshot({ path: path.join(screenshots, day + '-paper-dashboard.png'), fullPage: true, animations: 'disabled' });
      }
    }
    assert.ok(historyRequests.length >= 1, "the chart recovered paper rows beyond the latest snapshot");
    await page.setViewportSize({ width: 1440, height: 1080 });
    await page.locator('[data-nav-target="List"]').first().click();
    await page.locator('#listDayPicker').fill('2026-09-09');
    await page.waitForFunction(() => document.querySelector('#sensorTableBody').textContent.includes('09/09/2026'));
    await page.locator('[data-nav-target="Towers"]').first().click();
    monitoring.baseline.effectiveFrom = Date.parse('2026-10-07T00:00:00+07:00');
    await page.locator('#towerDayPicker').fill('2026-10-07');
    await page.locator('#towerRefreshButton').click();
    await page.waitForFunction(() => document.querySelector('#towerSelectedStatus')?.textContent === 'Critical');
    assert.equal(await page.locator('#towerTiltAssessment').textContent(), 'Critical');
    assert.equal(await page.locator('#towerLiveNote').isVisible(), true);

    await page.locator('#towerDayPicker').fill('2026-09-12');
    assert.equal(await page.locator('#towerSelectedStatus').textContent(), 'Unavailable');
    assert.equal(await page.locator('#towerTiltAssessment').textContent(), 'Unavailable');
    assert.equal(await page.locator('#towerBaselineLegend').isVisible(), false);
    monitoring.baselineConfigError = true;
    await page.locator('#towerDayPicker').fill('2026-10-07');
    await page.locator('#towerRefreshButton').click();
    await page.waitForFunction(() => document.querySelector('#towerSelectedStatus').textContent === 'Baseline configuration error');
    assert.notEqual(await page.locator('#towerCurrentX').textContent(), '—');
    assert.equal(await page.locator('#towerResultant').textContent(), '—');
    monitoring.baselineConfigError = false;
    await page.locator('[data-nav-target="System settings"]').first().click();
    await page.locator('#reloadMonitoringSettings').click();
    await page.locator('#baselineEffectiveTime').fill('2026-10-07T10:00:00');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Settings saved for TWR-01'));
    assert.equal(settingsWrites.at(-1).changes.baselineEffectiveFrom, Date.parse('2026-10-07T10:00:00+07:00'));
    assert.deepEqual(settingsWrites.at(-1).changes.historicalBaseline, { confirmed: true });
    await page.locator('#baselineSavedTime').waitFor({ state: 'visible' });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#towerCurrentX').textContent === '3.12°');
    await page.locator('[data-nav-target="System settings"]').first().click();
    await page.locator('#settingsPage').waitFor({ state: 'visible' });
    await page.locator('#monitoringTower').selectOption('TWR-01');
    await page.locator('#baselineSavedTime').waitFor({ state: 'visible' });
    assert.match(await page.locator('#baselineSavedTime').textContent(), /07\/10\/2026.*10:00:00/);
    assert.equal(await xReference.inputValue(), '0.08');
    await page.locator('#baselineHistory').selectOption('0');
    assert.equal(await xReference.isDisabled(), true);
    await page.locator('#baselineEffectiveTime').fill('2026-10-07T09:59:00');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Settings saved for TWR-01'));
    assert.deepEqual(settingsWrites.at(-1).changes.historicalBaseline, {
      confirmed: true, corrects: Date.parse('2026-10-07T10:00:00+07:00')
    });
    // Run the real Apps Script and Edge handlers against a Sheets fixture.
    const sourceRows = paperRows.map(row => [row.Date, row.Time, row.X, row.Y, row.Z, row.Battery]);
    sourceRows.push(['2026-12-10', '08:13:17', -3, 4, 5, 13], ['2026-12-19', '09:11:52', -3, 4, 5, 13]);
    const gas = appsHarness(sourceRows, undefined, true);
    const simulatedNow = Date.parse('2028-03-01T00:05:00+07:00');
    gas.context.Date = class FixedDate extends Date { static now() { return simulatedNow; } };
    const towerId = 'TWR-01';
    const firmware = 'node-folded-pitch-spatial-tilt';
    const convention = 'roll-folded-pitch';
    const firmwareFrom = Date.parse('2026-12-18T12:05:00+07:00');
    const oldBaselineFrom = Date.parse('2026-05-08T22:24:36+07:00');
    Object.assign(gas.properties, {
      ['SENSOR_TELEMETRY_SOURCE:' + towerId]: firmware,
      ['SENSOR_MEASUREMENT_PERIODS:' + towerId]: JSON.stringify({
        revision: 7, periods: monitoring.measurementPeriods.concat({
          towerId, firmware: 'verified-closed-build', coordinateConvention: convention,
          zConvention: 'structural-tilt', aggregation: 'raw', baseline: null,
          effectiveFrom: Date.parse('2026-12-10T00:00:00+07:00'),
          effectiveThrough: Date.parse('2026-12-10T23:59:59+07:00')
        })
      }),
      ['SENSOR_MONITORING_SETTINGS:' + towerId]: JSON.stringify([{
        towerId, coordinateConvention: convention, scope: JSON.stringify([firmware, convention, 0]),
        measurementPeriod: { firmware, effectiveFrom: 0, effectiveThrough: monitoring.measurementPeriods[0].effectiveFrom - 1 },
        effectiveFrom: oldBaselineFrom, baseline: { x: -3, y: 4, z: 5 }
      }, {
        towerId, coordinateConvention: convention,
        scope: JSON.stringify([firmware, convention, firmwareFrom]),
        measurementPeriod: { firmware, effectiveFrom: firmwareFrom, effectiveThrough: null },
        effectiveFrom: firmwareFrom, automaticPeriod: true, baseline: { x: 0, y: 0, z: 0 }
      }])
    });
    backend = edgeHarness();
    backend.env.GOOGLE_APPS_SCRIPT_SHARED_SECRET = 'secret';
    backend.advance(simulatedNow - Date.parse('2026-10-07T02:00:00Z'));
    backend.respond(async (_url, options) => Response.json(gas.read(JSON.parse(options.body))));
    await page.clock.setFixedTime(new Date(simulatedNow));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#towerCurrentZ')?.textContent === '5.00°');
    assert.equal(await page.locator('#towerBaselineLegend').isVisible(), true);
    await page.locator('#towerDayPicker').fill('2026-12-10');
    await page.waitForFunction(() => document.querySelector('#towerCurrentZ').textContent === '5.00°' &&
      document.querySelector('#towerResultant').textContent === '—');
    assert.equal(await page.locator('#towerSelectedStatus').textContent(), 'No baseline for this measurement period');
    assert.equal(await page.locator('#towerBaselineLegend').isVisible(), false);
    assert.equal(await page.locator('#towerVectorFallback').isVisible(), false);
    await page.waitForFunction(() => window.orientationLabels.some(label => label.startsWith('From +Z ')));
    await page.locator('[data-tower-period="month"]').click();
    await page.locator('#towerMonthPicker').fill('2026-12');
    assert.notEqual(await page.locator('#towerResultant').textContent(), '—');
    await page.locator('[data-tower-period="custom"]').click();
    await page.locator('#towerCustomEnd').fill('2026-12-19');
    await page.locator('#towerCustomStart').fill('2026-12-10');
    assert.equal(await page.locator('#towerCurrentZ').textContent(), '5.00°');
    assert.notEqual(await page.locator('#towerResultant').textContent(), '—');
    await page.locator('[data-tower-period="day"]').click();

    const appendedDay = '2028-02-29';
    sourceRows.push([appendedDay, '23:57:32', -179, 0, 179, 13.1]);
    const savedProperties = { ...gas.properties };
    backend.advance(4000);
    await page.evaluate(() => { window.orientationLabels.length = 0; });
    await page.locator('#towerDayPicker').fill(appendedDay);
    await page.locator('#towerRefreshButton').click();
    await page.waitForFunction(() => document.querySelector('#towerCurrentZ')?.textContent === '179.00°');
    await page.waitForFunction(() => window.orientationLabels.some(label => label.startsWith('Physical tilt 179.00°')));
    assert.equal(await page.locator('#towerResultant').textContent(), '179.00°');
    assert.equal(await page.locator('#towerBaselineLegend').isVisible(), true);
    const historyRange = { from: Date.parse(appendedDay + 'T00:00:00+07:00'), before: simulatedNow };
    const history = await (await backend.request(towerId, 'operator', backendOrigin, { range: historyRange })).json();
    assert.deepEqual(history.meta.range, historyRange);
    assert.equal(history.data.length, 1);
    sourceRows.push(['2026-12-18', '21:45:05', 0, 0, 0, 6.3], ['2026-12-18', '22:16:05', 0, 0, 0, 6.3]);
    backend.advance(4000);
    await page.locator('[data-nav-target="Alerts"]').first().click();
    await page.locator('#alertsRefreshButton').click();
    await page.locator('#alertTypeFilter').selectOption('battery');
    const batteryAlert = page.locator('#alertsTableBody tr[data-alert-id]').filter({ hasText: '6.30 V' });
    assert.equal(await batteryAlert.locator('.alert-status-badge').textContent(), 'Stale');
    await batteryAlert.getByRole('button', { name: /View details/ }).click();
    const details = page.locator('.alerts-detail-row');
    const expiredEvent = details.getByRole('listitem').filter({ hasText: 'No new reading within 90 minutes' });
    assert.match(await expiredEvent.locator('time').textContent(), /18\/12\/2026.*23:46:05/);
    assert.match(await details.locator('.alert-detail-grid').textContent(), /Last reading.*22:16:05/);
    if (screenshots) await details.getByRole('list', { name: 'Event timeline' }).screenshot({ path: path.join(screenshots, 'alert-stale-timeline.png') });
    assert.deepEqual(gas.properties, savedProperties);
    assert.deepEqual(gas.propertyWrites, []);

    const writeSecret = 'smoke-historical-baseline-write-secret';
    gas.properties.SENSOR_MONITORING_WRITE_SECRET = writeSecret;
    backend.env.SENSOR_MONITORING_WRITE_SECRET = writeSecret;
    backend.advance(4000);
    await page.locator('[data-nav-target="System settings"]').first().click();
    await page.locator('#reloadMonitoringSettings').click();
    await page.locator('#baselineEffectiveTime').waitFor({ state: 'visible' });
    const historySelect = page.locator('#baselineHistory');
    await historySelect.selectOption({ label: '08/05/2026, 22:24:36' });
    const writesBeforeReuse = gas.propertyWrites.length;
    await page.getByRole('button', { name: 'Use values for another date' }).click();
    assert.equal(await historySelect.inputValue(), '');
    assert.equal(await xReference.inputValue(), '-3');
    await save.click();
    assert.match(await page.locator('#monitoringSettingsStatus').textContent(), /Enter the verified effective time/);
    assert.equal(gas.propertyWrites.length, writesBeforeReuse);
    await page.locator('#baselineEffectiveTime').fill('2026-12-10T08:00:00');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Settings saved for TWR-01'));
    if (screenshots) {
      await page.locator('[data-monitoring-editor]').screenshot({ path: path.join(screenshots, 'baseline-history.png') });
    }
    await page.locator('[data-nav-target="Towers"]').first().click();
    await page.locator('#towerDayPicker').fill('2026-12-10');
    await page.waitForFunction(() => document.querySelector('#towerResultant').textContent === '0.00°');
    await page.locator('[data-nav-target="System settings"]').first().click();
    const propertyWritesBeforeSelection = gas.propertyWrites.length;
    await historySelect.selectOption({ label: '08/05/2026, 22:24:36' });
    await save.click();
    await historySelect.selectOption({ label: '10/12/2026, 08:00:00' });
    await save.click();
    assert.equal(await page.locator('#monitoringSettingsStatus').textContent(), 'Baseline selection saved for this browser.');
    assert.equal(gas.propertyWrites.length, propertyWritesBeforeSelection, 'selecting a baseline does not change server settings');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#towerCurrentX').textContent === '-179.00°');
    await page.locator('[data-nav-target="System settings"]').first().click();
    await page.waitForFunction(() => document.querySelector('#baselineHistory').selectedOptions[0]?.textContent === '10/12/2026, 08:00:00');
    assert.equal(await xReference.inputValue(), '-3');
    assert.match(await page.locator('#baselineSavedTime').textContent(), /Selected baseline 10\/12\/2026, 08:00:00/);
    await page.locator('#reloadMonitoringSettings').click();
    await page.waitForFunction(() => document.querySelector('#baselineHistory').selectedOptions[0]?.textContent === '10/12/2026, 08:00:00' &&
      !document.querySelector('#baselineEffectiveTime').disabled);
    await page.locator('#baselineEffectiveTime').fill('2026-12-10T08:20:00');
    await save.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent.includes('Settings saved for TWR-01'));
    assert.match(await page.locator('#baselineSavedTime').textContent(), /Selected baseline 10\/12\/2026, 08:20:00/);
    const persisted = JSON.parse(gas.properties['SENSOR_MONITORING_SETTINGS:' + towerId]);
    assert.equal(persisted.length, 4);
    assert.equal(persisted.at(-1).baselineCorrectionOf, Date.parse('2026-12-10T08:00:00+07:00'));
    await page.locator('[data-nav-target="Towers"]').first().click();
    await page.locator('#towerDayPicker').fill('2026-12-10');
    await page.waitForFunction(() => document.querySelector('#towerCurrentZ').textContent === '5.00°' &&
      document.querySelector('#towerResultant').textContent === '—');
    await page.locator('#towerDayPicker').fill('2026-12-19');
    await page.waitForFunction(() => document.querySelector('#towerResultant').textContent === '5.00°');
    await page.locator('[data-nav-target="System settings"]').first().click();
    const correctedOption = '10/12/2026, 08:20:00';
    assert.equal(await historySelect.locator('optgroup').count(), 0);
    await historySelect.selectOption({ label: correctedOption });
    const deleteBaseline = page.getByRole('button', { name: 'Delete baseline', exact: true });
    if (screenshots) {
      await page.locator('[data-monitoring-editor]').screenshot({ path: path.join(screenshots, 'baseline-history-delete.png') });
    }
    page.once('dialog', dialog => dialog.dismiss());
    await deleteBaseline.click();
    assert.deepEqual(JSON.parse(gas.properties['SENSOR_MONITORING_SETTINGS:' + towerId]), persisted);
    page.once('dialog', dialog => dialog.accept());
    await deleteBaseline.click();
    await page.waitForFunction(() => document.querySelector('#monitoringSettingsStatus').textContent === 'Baseline deleted for TWR-01.');
    assert.equal(await historySelect.inputValue(), '');
    assert.equal(await historySelect.locator('option').filter({ hasText: correctedOption }).count(), 0);
    const afterDeletion = JSON.parse(gas.properties['SENSOR_MONITORING_SETTINGS:' + towerId]);
    assert.deepEqual(afterDeletion.slice(0, -1), persisted);
    assert.equal(afterDeletion.at(-1).baselineRemovedFrom, Date.parse('2026-12-10T08:20:00+07:00'));
    await page.locator('[data-nav-target="Towers"]').first().click();
    await page.locator('#towerDayPicker').fill('2026-12-10');
    await page.waitForFunction(() => document.querySelector('#towerCurrentZ').textContent === '5.00°' &&
      document.querySelector('#towerResultant').textContent === '—');
    assert.deepEqual(errors, []);
    console.log('BROWSER_SMOKE_OK: shared polling, Excel, tower management, 3D with and without baseline, history, Figure 11 workbook rows, baseline and threshold saves, desktop/mobile, Apps Script → Edge → canvas after append; source requests=' + calls.length);
  } catch (error) {
    console.error('BROWSER_DIAGNOSTICS', consoleErrors);
    console.error('BROWSER_PAGE', page?.url());
    console.error('BROWSER_ERRORS', errors);
    console.error('BROWSER_STATE', await page?.evaluate(() => ({ ready: document.readyState,
      auth: document.documentElement.className, towerOptions: document.querySelector('#towerSelect')?.innerHTML,
      settingsVisible: !document.querySelector('#settingsPage')?.hidden,
      settingsTower: document.querySelector('#monitoringTower')?.value,
      settingsStatus: document.querySelector('#monitoringSettingsStatus')?.textContent,
      baselineSavedTime: document.querySelector('#baselineSavedTime')?.textContent,
      modules: [...document.querySelectorAll('script')].map(script => script.src) })));
    throw error;
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
