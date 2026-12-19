const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const now = Date.parse("2026-12-19T12:00:00+07:00");
const hour = 3600 * 1000;
const start = now - 10 * hour;
const towerId = "TWR-09";
const station = { id: towerId, online: true };
const readScript = () => fs.readFileSync(new URL("../google-apps-script/Code.gs", require("node:url").pathToFileURL(__filename)), "utf8");
const period = {
  towerId, firmware: "v1", coordinateConvention: "roll-folded-pitch", zConvention: "unknown",
  aggregation: "three-records", effectiveFrom: start, effectiveThrough: start + 4 * hour,
  baseline: { x: 0, y: 0 }
};
const reading = (hours, values = {}) => ({
  stationId: towerId, timestamp: start + hours * hour, x: 0.2, y: 0.4, z: 0.45, battery: 13, ...values
});
const getModules = async () => ({
  ...await import("../js/logic/gravityTilt.js"),
  ...await import("../js/logic/historyPeriods.js"),
  ...await import("../js/logic/towerMonitoringProcessor.js"),
  ...await import("../js/logic/alertProcessor.js")
});

test("firmware conventions, baseline changes and unknown Z have distinct measurement semantics", async () => {
  const { MeasurementPeriods, createTowerViewModel, GravityTilt } = await getModules();
  const next = { ...period, firmware: "v2", coordinateConvention: "roll-principal-pitch",
    zConvention: "structural-tilt", aggregation: "raw", effectiveFrom: start + 5 * hour,
    effectiveThrough: null, baseline: { x: 0.2, y: -0.4, z: 0.45 } };
  const measurementPeriods = MeasurementPeriods.normalize([period, next], towerId);
  const configuration = { measurementPeriods, inclination: GravityTilt.defaults, towerId };
  const raw = reading(1, { z: -7 });
  const historical = createTowerViewModel(station, [raw], { configuration, now });
  assert.equal(raw.z, -7, "raw Z is retained for List and export");
  assert.equal(historical.structuralTiltDegrees, null);
  assert.ok(historical.absoluteTiltDegrees > 0);
  assert.ok(historical.relativeTiltDegrees > 0);

  const live = createTowerViewModel(station, [reading(9, { y: -0.4 })], { configuration, now });
  assert.equal(live.latest.averageSampleCount, undefined);
  assert.equal(live.relativeTiltDegrees, 0);
  assert.equal(live.structuralTiltDegrees, 0.45);
  assert.deepEqual(live.currentVector, GravityTilt.gravity(raw));
  const otherTower = MeasurementPeriods.evaluate(raw, configuration, now, "TWR-08");
  assert.equal(otherTower.orientation, null);
  const gap = MeasurementPeriods.evaluate(reading(4.5), configuration, now, towerId);
  assert.equal(gap.orientation, null);

  const noProof = MeasurementPeriods.evaluate(reading(9), { baseline: { x: 0, y: 0 } }, now, towerId);
  assert.equal(noProof.structuralTiltDegrees, null, "a positive fresh Z alone is insufficient");
  const overlap = { ...next, effectiveFrom: start + hour };
  const conflicting = { ...configuration, measurementPeriods: [period, overlap] };
  assert.equal(MeasurementPeriods.evaluate(raw, conflicting, now, towerId).orientation, null);
  const noAxes = { ...configuration, measurementPeriods: [{ ...next, coordinateConvention: "unknown" }] };
  assert.equal(MeasurementPeriods.evaluate(reading(9), noAxes, now, towerId).orientation, null);
});

test("absolute and relative directions keep separate frames across baseline states", async () => {
  const { createTowerViewModel, GravityTilt } = await getModules();
  const raw = { ...period, aggregation: "raw", effectiveThrough: null };
  const baseline = { x: 30, y: 0 };
  const view = (x, reference) => createTowerViewModel(station, [reading(10, { x, y: 0 })], {
    now, configuration: { measurementPeriods: [{ ...raw, baseline: reference }], inclination: GravityTilt.defaults }
  });

  const tilted = view(20, baseline);
  assert.equal(tilted.absoluteDirection, "Toward +Y");
  assert.equal(tilted.relativeDirection, "Toward −Y");
  const tangent = tilted.relativeDirectionInNode;
  assert.ok(Math.abs(tangent.y + Math.sqrt(3) / 2) < 1e-12);
  assert.ok(Math.abs(tangent.z - 0.5) < 1e-12);
  assert.ok(Math.abs(tangent.x) < 1e-12);

  const upright = view(0, baseline);
  assert.equal(upright.absoluteDirection, "No direction");
  assert.equal(upright.relativeDirection, "Toward −Y");
  for (const x of [30, -150]) {
    const collinear = view(x, baseline);
    assert.equal(collinear.relativeDirection, "No direction");
    assert.equal(collinear.relativeDirectionRadians, null);
    assert.equal(collinear.relativeDirectionInNode, null);
    assert.match(collinear.absoluteDirection, /^Toward /);
  }
  const withoutBaseline = view(20, null);
  assert.equal(withoutBaseline.absoluteDirection, tilted.absoluteDirection);
  assert.equal(withoutBaseline.absoluteTiltDegrees, tilted.absoluteTiltDegrees);
  assert.equal(withoutBaseline.relativeDirection, "Unavailable");
  assert.equal(withoutBaseline.relativeDirectionRadians, null);
  assert.equal(withoutBaseline.relativeTiltDegrees, null);
  assert.equal(view(180, null).absoluteDirection, "No direction");
});

test("archived windows are chronological and independent of missing Z, gaps and the live path", async () => {
  const { MeasurementPeriods } = await getModules();
  const first = reading(0, { x: 0.1, z: null });
  const second = reading(1, { x: 0.3 });
  const gap = reading(4, { x: 0.9 });
  const source = [first, second, gap];
  const verified = { ...period, zConvention: "structural-tilt" };
  const replay = MeasurementPeriods.projectHistoricalReadings(source, [verified], now, towerId);
  assert.equal(replay[1].x, 0.2);
  assert.equal(replay[1].z, null);
  assert.equal(replay[2].averageSampleCount, 1);
  assert.equal(replay[2].z, 0.45);
  assert.equal(first.z, null);
  assert.equal(second.x, 0.3);
  assert.equal(MeasurementPeriods.projectHistoricalReadings(source, [verified], start + 5 * hour, towerId), source);
});

test("browser and Apps Script agree; an archived alarm does not continue into a new baseline", async () => {
  const { MeasurementPeriods, createAlertsFromReadings, GravityTilt, createTowerViewModel } = await getModules();
  const next = { ...period, firmware: "v2", coordinateConvention: "roll-folded-pitch",
    aggregation: "raw", effectiveFrom: start + 5 * hour, effectiveThrough: null, baseline: { x: 2, y: 0 } };
  const measurementPeriods = MeasurementPeriods.normalize([period, next], towerId);
  const config = { measurementPeriods, inclination: GravityTilt.defaults, battery: { warning: 12.8, critical: 10 } };
  const data = [reading(1, { x: 2, y: 0 }), reading(2, { x: 2, y: 0 }), reading(9, { x: 2, y: 0 })];
  const alerts = createAlertsFromReadings(data, { configuration: config, defaultTowerId: towerId, now });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].status, "stale");
  assert.equal(alerts[0].resolvedAt, null);
  const [replay] = MeasurementPeriods.projectHistoricalReadings(data, measurementPeriods, now, towerId);
  assert.equal(alerts[0].measurement, createTowerViewModel(station, [replay], { configuration: config, now }).assessment.value);

  const context = { data, config, now, towerId };
  const server = JSON.parse(vm.runInNewContext(readScript() +
    "\nJSON.stringify(MeasurementPeriods.evaluate(data.at(-1), config, now, towerId));", context));
  const browser = MeasurementPeriods.evaluate(data.at(-1), config, now, towerId);
  assert.deepEqual(server, JSON.parse(JSON.stringify(browser)));
});

test("all instrumented workbook towers are readable in Day, Month and Custom", async () => {
  const { createTowerViewModel, mergeTowerReadings, GravityTilt } = await getModules();
  const workbook = JSON.parse(execFileSync(process.env.PYTHON || "python", [
    require("node:path").join(__dirname, "read-paper-workbook.py"), "--all-towers"
  ], { maxBuffer: 4 * 1024 * 1024 }));
  assert.deepEqual(Object.keys(workbook), ["TWR-01", "TWR-02", "TWR-03"]);
  assert.equal(workbook["TWR-01"].length, 381);
  for (const [id, rows] of Object.entries(workbook)) {
    const station = { id, online: true };
    const measurementPeriods = JSON.parse(vm.runInNewContext(readScript() +
      "\nJSON.stringify(getMeasurementPeriods_({ getProperty: () => null }, towerId));", { towerId: id }));
    const ordered = mergeTowerReadings([], rows.map(row => ({
      stationId: id, date: row.Date, timestamp: GravityTilt.timestamp(row.Date, row.Time),
      x: row.X, y: row.Y, z: row.Z, battery: row.Battery
    })), 20000);
    const selections = [...new Set(ordered.map(row => row.date))];
    const configuration = { measurementPeriods, towerId: id, inclination: GravityTilt.defaults };
    for (const day of selections) {
      const options = { now, configuration };
      const daily = createTowerViewModel(station, ordered, { ...options, filter: { period: "day", day } });
      const monthly = createTowerViewModel(station, ordered, { ...options, filter: { period: "month", month: day.slice(0, 7) } });
      const custom = createTowerViewModel(station, ordered, { ...options, filter: { period: "custom", startDate: day, endDate: day } });
      assert.ok(daily.latest, [id, day].join(" "));
      assert.deepEqual(daily, custom);
      assert.ok(monthly.visibleReadings.some(row => row.timestamp === daily.latest.timestamp));
      if (id !== "TWR-01") {
        assert.equal(daily.structuralTiltDegrees, null);
        assert.equal(daily.relativeTiltDegrees, null);
      }
    }
  }
});

test("plot positions and hover use time rather than array index", async () => {
  const { TowerTrendChart } = await import("../js/components/TowerTrendChart.js");
  const chart = Object.create(TowerTrendChart.prototype);
  chart.context = new Proxy({}, { get: () => () => {} });
  chart.period = "day";
  chart.hoverIndex = null;
  chart.readings = [reading(0), reading(1), reading(4)];
  chart.drawChart(470, 200);
  const { xAt } = chart.metrics;
  assert.equal((xAt(1) - xAt(0)) / (xAt(2) - xAt(0)), 0.25);
  assert.equal(chart.nearestReading(start + 2 * hour), 1);
  assert.equal(chart.nearestReading(start + 3 * hour), 2);
});

test("unverified metadata and Yaw never promote raw Z or freshness into a coordinate proof", async () => {
  const { MeasurementPeriods, GravityTilt } = await getModules();
  const recent = reading(9);
  assert.equal(MeasurementPeriods.evaluate(recent, {}, now, towerId).orientation, null);
  const yaw = { ...period, zConvention: "yaw", aggregation: "raw", effectiveThrough: null };
  const measurementPeriods = MeasurementPeriods.normalize([yaw], towerId);
  const config = { measurementPeriods, inclination: GravityTilt.defaults, spatialTiltFrom: start };
  const sample = MeasurementPeriods.evaluate(recent, config, now, towerId);
  assert.ok(sample.orientation.absoluteTiltDegrees > 0);
  assert.equal(sample.structuralTiltDegrees, null);
  assert.equal(MeasurementPeriods.evaluate(recent, config, now, "TWR-08").orientation, null);
  const conflicting = { ...config, coordinateFrom: start, measurementPeriods: [yaw, { ...yaw, firmware: "other" }] };
  const result = MeasurementPeriods.evaluate(recent, conflicting, now, towerId);
  assert.equal(result.orientation, null);
  assert.equal(result.structuralTiltDegrees, null);
});

test('a corrupt tower baseline history keeps raw, absolute tilt and battery alerts available', async () => {
  const { createTowerViewModel, createAlertsFromReadings, GravityTilt } = await getModules();
  const active = { ...period, zConvention: 'structural-tilt', aggregation: 'raw', effectiveThrough: null };
  const record = reading(9, { x: 4, y: 0, battery: 9 });
  const configuration = { towerId, baselineConfigError: true, measurementPeriods: [active],
    inclination: GravityTilt.defaults, battery: { warning: 12.8, critical: 10 } };
  const view = createTowerViewModel(station, [record], { configuration, now });
  assert.equal(view.latest, record);
  assert.equal(view.baselineConfigError, true);
  assert.equal(view.relativeTiltDegrees, null);
  assert.equal(view.assessment, null);
  assert.ok(view.absoluteTiltDegrees > 0);
  assert.deepEqual(createAlertsFromReadings([record], { configuration, defaultTowerId: towerId, now })
    .map(alert => alert.type), ['battery']);
});

test('a bound historical reference is valid only for its recorded tower, period and effective times', async () => {
  const { MeasurementPeriods } = await getModules();
  const active = { ...period, aggregation: 'raw', effectiveThrough: null };
  const changed = {
    towerId, coordinateConvention: active.coordinateConvention, effectiveFrom: start + hour,
    measurementPeriod: { firmware: active.firmware, effectiveFrom: start, effectiveThrough: start + 3 * hour },
    scope: JSON.stringify([active.firmware, active.coordinateConvention, start]), baseline: { x: .2, y: .4 }
  };
  const settings = await import('../js/logic/monitoringSettings.js');
  assert.equal(settings.MonitoringSettings.revisions([changed], 'TWR-08'), null);
  const configuration = { measurementPeriods: [active], settingsRevisions: [changed] };
  assert.ok(MeasurementPeriods.evaluate(reading(0), configuration, now, towerId).orientation.relativeTiltDegrees > 0);
  assert.equal(MeasurementPeriods.evaluate(reading(2), configuration, now, towerId).orientation.relativeTiltDegrees, 0);
  assert.ok(MeasurementPeriods.evaluate(reading(4), configuration, now, towerId).orientation.relativeTiltDegrees > 0);
});

test("paper averaging restarts across baseline boundaries and preserves raw live samples", async () => {
  const { MeasurementPeriods } = await getModules();
  const scope = MeasurementPeriods.referenceScope([period], towerId, start + hour);
  const revisions = [{ effectiveFrom: start + 2 * hour, baseline: { x: 0, y: 0 }, scope }];
  const source = [reading(0), reading(1), reading(2), reading(3)];
  const replay = MeasurementPeriods.projectHistoricalReadings(source, [period], now, towerId, revisions);
  assert.deepEqual(replay.map(sample => sample.averageSampleCount), [1, 2, 1, 2]);
  assert.equal(MeasurementPeriods.projectHistoricalReadings(source, [period], start + 4 * hour, towerId, revisions), source);
});

test("reference read selects the newest complete raw absolute sample in the current firmware scope", async () => {
  const { latestReferenceSample } = await import("../js/pages/monitoringSettingsEditor.js");
  const active = { ...period, firmware: "node-current", zConvention: "structural-tilt", aggregation: "raw",
    effectiveFrom: start + 5 * hour, effectiveThrough: null, baseline: { x: 1, y: 2, z: 3 } };
  const meta = { towerId, monitoring: { measurementPeriods: [period, active] } };
  const complete = reading(8, { x: 0, y: -0.7, z: 0.71, relativeTiltDegrees: 1 });
  const rows = [reading(9.5, { z: null }), reading(11), complete, reading(9, { z: -1 }),
    reading(4), reading(7), reading(9.25, { x: null })];
  assert.deepEqual(latestReferenceSample({ readings: rows, meta }, towerId, now),
    { timestamp: complete.timestamp, x: 0, y: -0.7, z: 0.71 }, "an older in-scope sample remains usable");
  assert.throws(() => latestReferenceSample({ readings: rows, meta: { ...meta, towerId: "TWR-08" } }, towerId, now),
    /did not match Tower/);
  assert.throws(() => latestReferenceSample({ readings: [], meta }, towerId, now), /no sensor readings/);
  assert.throws(() => latestReferenceSample({ readings: [reading(4)], meta }, towerId, now), /No complete absolute/);
  for (const zConvention of ["yaw", "unknown"]) {
    assert.throws(() => latestReferenceSample({ readings: rows,
      meta: { ...meta, monitoring: { measurementPeriods: [{ ...active, zConvention }] } } }, towerId, now),
    /no verified absolute Spatial Tilt Z/);
  }
  const principal = { ...active, coordinateConvention: "roll-principal-pitch" };
  assert.deepEqual(latestReferenceSample({ readings: [reading(9, { y: 100 }), complete],
    meta: { ...meta, monitoring: { measurementPeriods: [principal] } } }, towerId, now),
    { timestamp: complete.timestamp, x: 0, y: -0.7, z: 0.71 });
});

test("reference read requires timestamped legacy Z provenance and rejects overlapping measurement periods", async () => {
  const { latestReferenceSample } = await import("../js/pages/monitoringSettingsEditor.js");
  const candidate = reading(9, { x: 0, y: 0, z: 0 });
  const measured = { timestamp: candidate.timestamp, x: 0, y: 0, z: 0 };
  const select = monitoring => latestReferenceSample({ readings: [candidate], meta: { towerId, monitoring } }, towerId, now);
  const legacy = { coordinateFrom: start, spatialTiltFrom: start };
  assert.deepEqual(select(legacy), measured);
  assert.throws(() => select({ ...legacy, spatialTiltFrom: now + hour }), /no verified absolute/);
  assert.throws(() => select({ ...legacy, coordinateFrom: now }), /No complete absolute/);
  const open = { ...period, aggregation: "raw", effectiveThrough: null, zConvention: "structural-tilt" };
  assert.throws(() => select({ measurementPeriods: [open, { ...open, effectiveFrom: start + hour }] }), /conflicts/);
});
