const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const enginePromise = import('../js/logic/gravityTilt.js');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync('google-apps-script/Code.gs', 'utf8'), context);
const appsScript = vm.runInContext('GravityTilt', context);
const zero = { x: 0, y: 0 };
const tolerance = 1e-9;
const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance,
    `${message}: expected ${expected}, got ${actual}`);
};

// Each expected angle comes from a known rotation, or from an independently
// calculated vertical dot product (0.75 for the two 30-degree angles).
const vectors = [
  ['vertical', zero, zero, 0, 0, null],
  ['positive Roll', zero, { x: 5, y: 0 }, 5, 5, Math.PI / 2],
  ['negative Roll', zero, { x: -5, y: 0 }, 5, 5, -Math.PI / 2],
  ['positive Legacy Pitch', zero, { x: 0, y: 5 }, 5, 5, 0],
  ['negative Legacy Pitch', zero, { x: 0, y: -5 }, 5, 5, Math.PI],
  ['two axes', zero, { x: 30, y: 30 }, 41.40962210927086, 41.40962210927086, 0.7137243789447656],
  ['nonzero reference', { x: 0, y: 20 }, { x: 0, y: 35 }, 35, 15, 0],
  ['opposite tilt directions with equal absolute tilt', { x: 0, y: -20 }, { x: 0, y: 20 }, 20, 40, 0],
  ['at +90 pitch', zero, { x: 160, y: 90 }, 90, 90, 0],
  ['at −90 pitch', zero, { x: -160, y: -90 }, 90, 90, Math.PI],
  ['past +90 pitch', zero, { x: 180, y: 120 }, 120, 120, 0],
  ['past −90 pitch', zero, { x: -180, y: -120 }, 120, 120, Math.PI],
  ['at +180 roll and pitch', zero, { x: 180, y: 180 }, 180, 180, null],
  ['at −180 roll and pitch', zero, { x: -180, y: -180 }, 180, 180, null],
  ['across the ±180 roll seam', { x: 179.9, y: 0 }, { x: -179.9, y: 0 }, 179.9, 0.2, Math.PI / 2],
  ['near coincident', { x: 12, y: 0 }, { x: 12.0000001, y: 0 }, 12.0000001, 0.0000001, Math.PI / 2],
  ['near antipodes', zero, { x: 179.99999, y: 0 }, 179.99999, 179.99999, Math.PI / 2],
  ['baseline at the +X pole', { x: 0, y: 90 }, { x: 0, y: 89 }, 89, 1, Math.PI],
  ['upright with unrelated yaw', zero, { x: 0, y: 0, z: 179 }, 0, 0, null],
  ['yaw reset', zero, { x: 0, y: 0, z: 0 }, 0, 0, null]
];

test('shared geometry vectors agree on browser module and generated Apps Script', async () => {
  const { GravityTilt: browser } = await enginePromise;
  let maximumDifference = 0;
  for (const [name, baseline, reading, absolute, relative, direction] of vectors) {
    const first = browser.measure(reading, browser.referenceFrame(baseline));
    const second = appsScript.measure(reading, appsScript.referenceFrame(baseline));
    close(first.absoluteTiltDegrees, absolute, name);
    close(first.relativeTiltDegrees, relative, name);
    if (direction === null) {
      assert.equal(first.directionRadians, null, name);
    } else {
      close(Math.cos(first.directionRadians), Math.cos(direction), name);
      close(Math.sin(first.directionRadians), Math.sin(direction), name);
    }
    for (const field of ['absoluteTiltDegrees', 'relativeTiltDegrees', 'directionRadians']) {
      maximumDifference = Math.max(maximumDifference, Math.abs(first[field] - second[field]));
    }
    assert.deepEqual(first, JSON.parse(JSON.stringify(second)), name);
  }
  assert.ok(maximumDifference < 0.000001, `Max angular difference: ${maximumDifference}°`);
});

test('component signs and inclusive relative severity thresholds are shared', async () => {
  const { GravityTilt: browser } = await enginePromise;
  for (const engine of [browser, appsScript]) {
    const frame = engine.referenceFrame(zero);
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const measured = engine.measure({ x, y }, frame);
      close(measured.components.x, x, 'Roll component');
      close(measured.components.y, y, 'Legacy Pitch component');
    }
    for (const [angle, expected] of [
      [0.299999, 'normal'], [0.3, 'warning'], [0.300001, 'warning'],
      [0.749999, 'warning'], [0.75, 'critical'], [0.750001, 'critical']
    ]) {
      const thresholds = { ...engine.defaults, x: 10, y: 10 };
      const reference = engine.referenceFrame({ x: 15, y: 0 });
      const measured = engine.measure({ x: 15 + angle, y: 0 }, reference);
      assert.equal(engine.assess(measured, thresholds).level, expected, String(angle));
    }
    const twoAxes = engine.measure({ x: 0.4, y: -0.4 }, frame);
    assert.equal(engine.assess(twoAxes).level, 'warning');
    assert.equal(engine.assess(engine.measure({ x: 0.5, y: 0 }, frame)).levels.x, 'warning');
    assert.equal(engine.assess(engine.measure({ x: 0.45, y: 0 }, frame)).level, 'warning');
    assert.equal(engine.assess(engine.measure({ x: 0, y: -0.75 }, frame)).levels.y, 'warning');
  }
});

test('missing, nonfinite and out-of-range angles do not create readings or baselines', async () => {
  const { GravityTilt: browser } = await enginePromise;
  for (const engine of [browser, appsScript]) {
    for (const reading of [null, {}, { x: null, y: 0 }, { x: 0 }, { x: '', y: 0 }, { x: NaN, y: 0 },
      { x: 0, y: Infinity }, { x: 181, y: 0 }]) {
      assert.equal(engine.measure(reading), null);
      assert.equal(engine.referenceFrame(reading), null);
    }
    const absoluteOnly = engine.measure({ x: 12, y: 0 }, engine.referenceFrame(null));
    close(absoluteOnly.absoluteTiltDegrees, 12, 'absolute tilt without baseline');
    assert.equal(absoluteOnly.relativeTiltDegrees, null);
    assert.equal(engine.assess(absoluteOnly), null);
    const now = Date.parse('2026-10-07T09:00:00+07:00');
    assert.equal(engine.timestamp('2026-10-07', '09:00:00'), now);
    assert.equal(engine.isFresh(now - 90 * 60_000, now), true);
    assert.equal(engine.isFresh(now - 90 * 60_000 - 1, now), false);
    assert.equal(engine.isFresh(now + 60_001, now), false);
    assert.equal(engine.isFresh(null, now), false);
  }
});

test('website picks the last valid timestamp match and filters stale or far future measurements', async () => {
  const { createTowerViewModel, mergeTowerReadings } = await import('../js/logic/towerMonitoringProcessor.js');
  const { createAlertsFromReadings } = await import('../js/logic/alertProcessor.js');
  const now = Date.parse('2026-10-07T09:00:00+07:00');
  const station = { id: 'TWR-01', online: true };
  const reading = (x, timestamp, z = 179) => ({ stationId: station.id, x, y: 0, z, battery: 13, timestamp });
  const readings = [
    reading(0.75, now), reading(2, now - 60_000),
    reading(0, now, 0), reading(15, now + 3600_000)
  ];
  const configuration = { baseline: zero, inclination: (await enginePromise).GravityTilt.defaults,
    battery: { warning: 12.8, critical: 10 } };
  const merged = mergeTowerReadings([], readings);
  const view = createTowerViewModel(station, merged, { configuration, now });
  assert.equal(view.latest.x, 0);
  assert.equal(view.status, 'normal');
  const alerts = createAlertsFromReadings([...readings, reading(null, now)], { configuration, now });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].status, 'resolved');
  assert.equal(alerts[0].updatedAt, now);
  const stale = createTowerViewModel(station, merged.slice(0, -1), { configuration, now: now + 91 * 60_000 });
  assert.equal(stale.latest.x, 0);
  assert.equal(stale.relativeTiltDegrees, null);
  assert.equal(stale.baselineVector, null);
  assert.equal(stale.currentVector, null);
  assert.equal(stale.status, 'offline');
  const verified = { ...configuration, baseline: { ...zero, effectiveFrom: now } };
  const historical = createTowerViewModel(station, merged.slice(0, -1), { configuration: verified, now: now + 91 * 60_000 });
  assert.equal(historical.relativeTiltDegrees, 0);
  assert.deepEqual(historical.baselineVector, historical.currentVector);
});
