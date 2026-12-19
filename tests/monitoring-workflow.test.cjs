const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");

const hour = 3600000;
const timestamp = (date, time = "00:00:00") => Date.parse(`${date}T${time}+07:00`);
const fixtureStart = timestamp("2026-12-19");
const fixtureEnd = timestamp("2026-12-20");
const baseline = { x: .08, y: .14, z: .16 };
const station = { id: "BENCH", online: true };
const thresholds = { x: .30, y: .30, relativeWarning: .30, relativeCritical: .75 };
const config = {
  towerId: station.id,
  measurementPeriods: [{ towerId: station.id, firmware: "node-folded-pitch-spatial-tilt",
    effectiveFrom: fixtureStart - 24 * hour, effectiveThrough: null,
    coordinateConvention: "roll-folded-pitch", zConvention: "structural-tilt", aggregation: "raw", baseline: null }],
  inclination: thresholds, battery: { warning: 12.8, critical: 10 }
};
const firmwareStart = config.measurementPeriods[0].effectiveFrom;
config.settingsRevisions = [{ towerId: station.id, baseline,
  effectiveFrom: fixtureEnd, baselineEffectiveFrom: fixtureStart,
  coordinateConvention: "roll-folded-pitch", scope: JSON.stringify(["node-folded-pitch-spatial-tilt", "roll-folded-pitch", firmwareStart]),
  measurementPeriod: { firmware: "node-folded-pitch-spatial-tilt", effectiveFrom: firmwareStart, effectiveThrough: null }
}];

const modules = Promise.all([
  import("../js/logic/sensorDataProcessor.js"),
  import("../js/logic/towerMonitoringProcessor.js"),
  import("../js/logic/alertProcessor.js"),
  import("../js/logic/historyPeriods.js"),
  import("../js/logic/monitoringTime.js")
]).then(all => Object.assign({}, ...all));

function fixtureRows() {
  const lines = readFileSync(join(__dirname, "fixtures", "node-2026-12-19.tsv"), "utf8").trim().split(/\r?\n/);
  const fields = lines.shift().split("\t");
  return lines.map(line => Object.fromEntries(line.split("\t").map((value, index) => [fields[index], value])));
}

test("all 24 supplied samples agree across Website, Apps Script and alert reconstruction", async () => {
  const { normalizeSensorListPayload, createTowerViewModel, createAlertsFromReadings, filterAndSortAlerts } = await modules;
  const rows = normalizeSensorListPayload(fixtureRows()).readings;
  assert.equal(rows.length, 24);
  const now = fixtureEnd;
  const expected = [[0, .16, 0, "normal"], [11, .51, .354, "warning"], [14, .75, .594, "warning"],
    [15, .89, .735, "warning"], [16, 1, .849, "alert"], [19, .44, .283, "normal"], [23, .16, 0, "normal"]];
  const models = rows.map((reading, index) => createTowerViewModel(station, rows.slice(0, index + 1), { configuration: config, now }));
  for (const [at, z, angle, severity] of expected) {
    const model = models[at];
    assert.equal(model.structuralTiltDegrees, z);
    assert.ok(Math.abs(model.relativeTiltDegrees - angle) < .00051);
    assert.equal(model.readingStatus, severity);
  }
  const script = readFileSync(join(__dirname, "..", "google-apps-script", "Code.gs"), "utf8");
  const appsScript = JSON.parse(runInNewContext(script + `\nJSON.stringify(rows.map(reading => {
    const sample = MeasurementPeriods.evaluate(reading, config, now, config.towerId);
    return [sample.structuralTiltDegrees, sample.orientation.absoluteTiltDegrees, sample.orientation.relativeTiltDegrees, sample.assessment.level];
  }));`, { rows, config, now }));
  assert.deepEqual(appsScript, models.map(model => [
    model.structuralTiltDegrees, model.absoluteTiltDegrees, model.relativeTiltDegrees, model.assessment.level
  ]));
  assert.ok(models.every((model, index) => model.latest === rows[index] && model.latest.averageSampleCount === undefined));

  const [alert] = createAlertsFromReadings(rows, { configuration: config, defaultTowerId: station.id, now });
  assert.equal(alert.timestamp, fixtureStart + 11 * hour);
  assert.equal(alert.resolvedAt, fixtureStart + 19 * hour);
  assert.equal(alert.peakSeverity, "critical");
  assert.deepEqual(alert.transitions.map(change => [change.timestamp, change.severity]), [
    [11, "warning"], [16, "critical"], [17, "warning"], [19, "resolved"]
  ].map(([h, severity]) => [fixtureStart + h * hour, severity]));
  assert.equal(filterAndSortAlerts([alert], { severity: "critical", now, time: { period: "day", day: "2026-12-19" } })[0].status, "resolved");
});

test("history uses Vietnam day, month and year boundaries, including state before a later escalation", async () => {
  const { createAlertsFromReadings, filterAndSortAlerts, monitoringRange } = await modules;
  const began = timestamp("2026-12-31", "22:00:00");
  const now = timestamp("2027-01-01", "04:00:00");
  const readings = [.4, .5, .8, .85, .4, 0].map((offset, index) => ({
    x: baseline.x + offset, y: baseline.y, z: baseline.z, timestamp: began + hour * index, battery: 13
  }));
  const alerts = createAlertsFromReadings(readings, { configuration: config, defaultTowerId: station.id, now });
  assert.equal(alerts.length, 1);
  const december = { period: "month", month: "2026-12" };
  const january = { period: "month", month: "2027-01" };
  assert.equal(monitoringRange(december).before, timestamp("2027-01-01"));
  const [decemberView] = filterAndSortAlerts(alerts, { time: december, now });
  assert.equal(decemberView.status, "active");
  assert.equal(decemberView.peakSeverity, "warning");
  assert.equal(decemberView.resolvedAt, null);
  assert.deepEqual(filterAndSortAlerts(alerts, { time: december, severity: "critical", now }), []);
  for (const time of [january, { period: "year", year: "2027" },
    { period: "custom", startDate: "2027-01-01", endDate: "2027-01-01" }]) {
    const [view] = filterAndSortAlerts(alerts, { time, type: "inclination", severity: "critical", sort: "oldest", now });
    assert.equal(view.timestamp, began);
    assert.equal(view.status, "resolved");
    assert.equal(view.peakSeverity, "critical");
  }
  const gap = createAlertsFromReadings([readings[0], readings.at(-1)], { configuration: config, defaultTowerId: station.id, now });
  assert.equal(gap[0].status, "stale");
  assert.equal(gap[0].resolvedAt, null);
  assert.equal(filterAndSortAlerts(gap, { time: january, now }).length, 0);
  assert.equal(monitoringRange({ period: "day", day: "2026-02-30" }), null);
});

test("unrelated dates and towers use explicit scopes; future, invalid and duplicate rows stay consistent", async () => {
  const { normalizeSensorListPayload, createTowerViewModel, createAlertsFromReadings } = await modules;
  let seed = 653;
  const date = (year, offset) => new Date(Date.UTC(year, 0, offset)).toISOString().slice(0, 10);
  const days = ["2026-09-02", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-26", "2026-10-02"];
  for (let index = 0; index < 8; index += 1) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    days.push(date(2027, 1 + seed % 365));
  }
  for (const day of days) {
    const activeFrom = timestamp(day);
    const now = activeFrom + hour;
    const active = { ...config, measurementPeriods: [{ ...config.measurementPeriods[0], effectiveFrom: activeFrom - hour, baseline }],
      settingsRevisions: [] };
    const base = { Date: day, Time: "00:00:00", X: baseline.x, Y: baseline.y, Z: .16, Battery: 13 };
    const records = normalizeSensorListPayload([
      { ...base, Time: "23:00:00", X: 179 },
      { ...base, Time: "00:30:00", X: -.92, Z: "-" },
      base,
      { ...base, Time: "00:30:00", X: -.82, Z: null },
      { ...base, Time: "00:30:00", X: "invalid" }
    ]).readings;
    const view = createTowerViewModel(station, records, { configuration: active, now, filter: { period: "day", day } });
    assert.equal(view.visibleReadings.length, 2);
    assert.equal(view.latest.x, -.82);
    assert.equal(view.structuralTiltDegrees, null);
    assert.equal(view.readingStatus, "alert");
    assert.equal(createAlertsFromReadings(records, { configuration: active, defaultTowerId: station.id, now }).length, 1);

    const other = { id: "OTHER", online: true };
    const incompatible = createTowerViewModel(other, records, { configuration: active, now });
    assert.equal(incompatible.baselineStatus, "metadata-incompatible");
    assert.equal(incompatible.relativeTiltDegrees, null);
    const independent = { ...active, towerId: other.id, measurementPeriods: [
      { ...active.measurementPeriods[0], towerId: other.id, baseline: { x: -.82, y: baseline.y } }
    ] };
    assert.equal(createTowerViewModel(other, records, { configuration: independent, now }).relativeTiltDegrees, 0);
  }
  const before = { x: 179.999, y: -179.999, timestamp: fixtureStart - 1000, z: 179.99 };
  const historical = createTowerViewModel(station, [before], { configuration: config, now: fixtureEnd });
  assert.equal(historical.baselineStatus, "before-effective");
  assert.ok(historical.absoluteTiltDegrees > 179.99);
  assert.equal(historical.relativeTiltDegrees, null);
});

test("stale timeline preserves the last measurement and explains the same expiry with or without a later reading", async () => {
  const { createAlertsFromReadings, expireAlert, filterAndSortAlerts } = await import("../js/logic/alertProcessor.js");
  const triggered = Date.parse("2026-12-18T21:45:05+07:00");
  const lastReading = Date.parse("2026-12-18T22:16:05+07:00");
  const expired = Date.parse("2026-12-18T23:46:05+07:00") + 1;
  const now = expired + 2 * 60 * 60 * 1000;
  const at = (timestamp, battery) => ({ towerId: "TWR-01", timestamp, battery, x: 0, y: 0 });
  const readings = [at(triggered, 6.3), at(lastReading, 6.3)];
  const [active] = createAlertsFromReadings(readings, { now });
  assert.equal(expireAlert(active, expired - 1).status, "active");
  const stale = expireAlert(active, expired);
  const [fromHistory] = createAlertsFromReadings([...readings, at(expired + 1000, 13)], { now });
  assert.deepEqual(stale, fromHistory);
  assert.equal(stale.status, "stale");
  assert.equal(stale.updatedAt, lastReading);
  assert.equal(stale.resolvedAt, null);
  assert.equal(stale.peakSeverity, "critical");
  assert.deepEqual(stale.transitions.map(({ timestamp, status, reason }) => [timestamp, status, reason]), [
    [triggered, "active", undefined], [expired, "stale", "reading-expired"]
  ]);
  const [filtered] = filterAndSortAlerts([active], { now, time: { period: "day", day: "2026-12-18" } });
  assert.deepEqual(filtered, stale);
});

test("orientation keeps its pivot and scale through a full rotation and visibly enlarges at maximum zoom", async () => {
  const { TowerVectorChart } = await import("../js/components/TowerVectorChart.js");
  const chart = Object.create(TowerVectorChart.prototype);
  const groundPoints = [
    { x: 1, y: 1 }, { x: -1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: -1 },
    { x: 1.12 }, { x: -1.12 }, { y: 1.12 }, { y: -1.12 }
  ];
  for (const [width, height] of [[220, 360], [344, 420], [600, 300]]) {
    for (const actual of [{ x: 0.08, y: 0, z: 0.9968 }, { x: 0.71, y: 0.7, z: -0.08 }, { x: 0, y: 0, z: -1 }]) {
      const baseline = { x: 0, y: 0.12, z: 0.9928 };
      chart.viewAzimuthDegrees = 0;
      chart.zoomLevel = 1;
      const normal = chart.fitScene(width, height, actual, baseline);
      chart.zoomLevel = 1.5;
      const zoomed = chart.fitScene(width, height, actual, baseline);
      const axisLength = scene => scene.origin.y - scene.project({ z: 1 }).y;
      assert.ok(axisLength(zoomed) >= axisLength(normal) * 1.49);
      if (width === 344 && actual.z > 0.9) {
        assert.ok(axisLength(zoomed) >= height * 0.6, 'upright tower uses the open vertical area at maximum zoom');
      }
      for (let azimuth = 0; azimuth < 360; azimuth += 5) {
        chart.viewAzimuthDegrees = azimuth;
        const rotated = chart.fitScene(width, height, actual, baseline);
        assert.deepEqual(rotated.origin, zoomed.origin);
        assert.equal(axisLength(rotated), axisLength(zoomed));
        const projected = [
          ...groundPoints.map(rotated.projectGround),
          ...[{ z: -0.18 }, { z: 1 }, actual, baseline].map(rotated.project)
        ];
        for (const { x, y } of projected) {
          assert.ok(x >= 27.99 && x <= width - 27.99);
          assert.ok(y >= 23.99 && y <= height - 23.99);
        }
      }
    }
  }
});
