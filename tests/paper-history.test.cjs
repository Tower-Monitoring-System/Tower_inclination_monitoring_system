const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const rows = JSON.parse(execFileSync(process.env.PYTHON || "python", [
  path.join(__dirname, "read-paper-workbook.py")
], { encoding: "utf8" }));
const appsScript = fs.readFileSync(path.join(__dirname, "../google-apps-script/Code.gs"), "utf8");
const profiles = JSON.parse(vm.runInNewContext(
  appsScript + '\nJSON.stringify(getMeasurementPeriods_({ getProperty: () => null }, "TWR-01"));'
));
const [profile] = profiles;
const now = Date.parse("2026-12-01T00:00:00+07:00");
const tower = { id: "TWR-01", online: true };

async function setup() {
  const [{ GravityTilt }, processor] = await Promise.all([
    import("../js/logic/gravityTilt.js"),
    import("../js/logic/towerMonitoringProcessor.js")
  ]);
  const readings = processor.mergeTowerReadings([], rows.map(row => ({
    stationId: tower.id, date: row.Date, timestamp: GravityTilt.timestamp(row.Date, row.Time),
    x: row.X, y: row.Y, z: row.Z, battery: row.Battery
  })));
  const configuration = { baseline: { x: 1, y: 2, effectiveFrom: now - 60_000 },
    inclination: GravityTilt.defaults, measurementPeriods: profiles };
  return { ...processor, GravityTilt, readings, configuration };
}

test("Figure 11 and the 66-hour means use actual TWR-01 workbook rows", async () => {
  const { createTowerViewModel, GravityTilt, readings, configuration } = await setup();
  const original = JSON.stringify(readings);
  assert.equal(profile.effectiveFrom, GravityTilt.timestamp("2026-09-08", "14:03:33"));
  assert.equal(profile.effectiveThrough, GravityTilt.timestamp("2026-09-11", "08:03:34"));
  const run = readings.filter(row => row.timestamp >= profile.effectiveFrom && row.timestamp <= profile.effectiveThrough);
  assert.equal(run.length, 67);
  assert.deepEqual([run[0].x, run[0].y, run[0].z], [profile.baseline.x, profile.baseline.y, profile.baseline.z]);
  const means = ["x", "y", "z"].map(axis => run.reduce((sum, row) => sum + row[axis], 0) / run.length);
  assert.deepEqual(means.map(value => value.toFixed(2)), ["0.08", "0.14", "0.16"]);
  for (const [day, expected] of [
    ["2026-09-09", ["0.07", "0.14", "0.16", "0.01"]],
    ["2026-09-10", ["0.07", "0.15", "0.17", "0.01"]]
  ]) {
    const view = createTowerViewModel(tower, readings, { configuration, now, filter: { period: "day", day } });
    assert.deepEqual([view.latest.x, view.latest.y, view.structuralTiltDegrees, view.relativeTiltDegrees]
      .map(value => value.toFixed(2)), expected);
    assert.equal(view.latest, view.visibleReadings.at(-1));
    assert.equal(view.visibleReadings.length, 24);
    const first = view.visibleReadings[0];
    assert.notEqual(first.x, run.find(row => row.timestamp === first.timestamp).x, "window spans midnight");
    assert.equal(view.absoluteDirection, "Toward +X / +Y");
    assert.equal(view.relativeDirection, "Toward +X / −Y");
    assert.equal(view.status, "offline");
    assert.deepEqual(view.currentVector, GravityTilt.gravity(view.latest));
  }
  assert.equal(JSON.stringify(readings), original, "keep raw history unchanged");
});

test("the reference applies only inside its tower, calibration period and adjacency limit", async () => {
  const { createTowerViewModel, GravityTilt, readings, configuration } = await setup();
  const [first, second, third] = readings;
  const lateDifferentRegime = readings.find(row => row.timestamp > profile.effectiveThrough);
  const outside = createTowerViewModel(tower, [lateDifferentRegime], { configuration, now });
  assert.equal(outside.latest, lateDifferentRegime);
  assert.equal(outside.relativeTiltDegrees, null);
  assert.equal(outside.structuralTiltDegrees, null);
  const other = { ...second, stationId: "TWR-02" };
  const foreign = createTowerViewModel({ id: other.stationId }, [other], { configuration, now });
  assert.equal(foreign.latest, other);
  const gap = createTowerViewModel(tower, [third, first], { configuration, now });
  assert.equal(gap.latest.x, third.x, "a two-hour gap starts a fresh window");
  const nextBaseline = { ...profile, effectiveFrom: second.timestamp, baseline: { x: 0.2, y: 0.3, z: 0.4 } };
  const before = { ...profile, effectiveThrough: first.timestamp };
  const changed = createTowerViewModel(tower, [second, first], {
    configuration: { ...configuration, measurementPeriods: [before, nextBaseline] }, now
  });
  assert.equal(changed.latest.x, second.x);
  assert.deepEqual(changed.baselineVector, GravityTilt.gravity(nextBaseline.baseline));
  const fresh = { ...lateDifferentRegime, x: 1.01, y: 2.01, z: 2.25, timestamp: now - 10_000 };
  const includeHistory = createTowerViewModel(tower, [...readings, fresh], { configuration, now });
  const liveOnly = createTowerViewModel(tower, [fresh], { configuration, now });
  for (const field of ["latest", "status", "currentVector", "baselineVector", "structuralTiltDegrees", "relativeTiltDegrees"]) {
    assert.deepEqual(includeHistory[field], liveOnly[field], field);
  }
});
