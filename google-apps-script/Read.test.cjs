const assert = require('node:assert/strict');
const vm = require('node:vm');
const { test } = require('node:test');

const { harness, headers } = require('../tests/helpers/apps-script.cjs');

function sample(index, x = 1) {
  const timestamp = new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString();
  return [timestamp.slice(0, 10), timestamp.slice(11, 19), x, 0, 0, 13.2];
}

test('reads the latest 20000 valid timestamps across all chunks despite out-of-order rows', () => {
  const rows = Array.from({ length: 20030 }, (_, index) => sample(index)).reverse();
  rows.push(sample(20029, 9), sample(30, 11), ['2030-01-01', '00:00:00', 'invalid', 0, 0, 13.2]);
  rows.push(['', '', '', '', '', '']);
  const h = harness(rows);
  const result = h.read();
  assert.equal(result.ok, true);
  assert.equal(result.data.length, 20000);
  assert.deepEqual(result.data[0], { Date: '2026-01-01', Time: '00:30:00', X: 11, Y: 0, Z: 0, Battery: 13.2 });
  assert.deepEqual(result.data.at(-1), { Date: '2026-01-14', Time: '21:49:00', X: 9, Y: 0, Z: 0, Battery: 13.2 });
  assert.equal(result.meta.rejected, 1);
  assert.equal(result.meta.towerId, 'TWR-01');
  assert.equal(result.meta.truncated, true);
  assert.ok(h.ranges.some(range => range.start > 20001), 'rows after the former hard cutoff are read');
  assert.ok(h.ranges.every(range => range.count <= 20000), 'bulk reads stay bounded');
});

test('newer readings appended beyond the previous cutoff replace the oldest retained timestamps', () => {
  const h = harness(Array.from({ length: 40001 }, (_, index) => sample(index)));
  const result = h.read();
  assert.equal(result.data.length, 20000);
  assert.deepEqual(result.data[0], { Date: '2026-01-14', Time: '21:21:00', X: 1, Y: 0, Z: 0, Battery: 13.2 });
  assert.deepEqual(result.data.at(-1), { Date: '2026-01-28', Time: '18:40:00', X: 1, Y: 0, Z: 0, Battery: 13.2 });
  assert.equal(result.meta.omitted, 20001);
  assert.equal(result.meta.truncated, true);
  assert.ok(h.ranges.length <= 4, 'one header read and bulk data reads avoid excess Sheet round trips');
});

test('last valid physical duplicate wins and an invalid later row cannot hide it', () => {
  const h = harness([sample(2, 3), sample(0, 1), sample(2, 7), sample(2, 'invalid'), sample(1, 2)]);
  const result = h.read();
  assert.deepEqual(result.data.map(row => row.X), [1, 2, 7]);
  assert.equal(result.meta.rejected, 1);
  assert.equal(result.meta.truncated, false);
});

test('duplicate rows beyond the physical 20000-row boundary do not mark history as truncated', () => {
  const rows = Array.from({ length: 20000 }, (_, index) => sample(index));
  rows.push(sample(100, 4), sample(19999, 5));
  const result = harness(rows).read();
  assert.equal(result.data.length, 20000);
  assert.equal(result.meta.omitted, 2);
  assert.equal(result.meta.truncated, false);
  assert.equal(result.data[100].X, 4);
  assert.equal(result.data.at(-1).X, 5);
});

test('data reads include only the necessary column span while reordered headers remain supported', () => {
  const sheetHeaders = ['Notes', 'Battery', 'Y', 'Date', 'Z', 'Time', 'X', ...Array(100).fill('Unused')];
  const h = harness([['ignored', '13,2', 2, '07/10/2026', 3, '09:00', 1]], sheetHeaders);
  const result = h.read();
  assert.deepEqual(result.data, [{ Date: '2026-10-07', Time: '09:00:00', X: 1, Y: 2, Z: 3, Battery: 13.2 }]);
  assert.ok(h.ranges.filter(range => range.start > 1).every(range => range.column === 2 && range.width === 6));
  assert.ok(h.ranges.some(range => range.start > 1), 'header and data reads are separate');
});

test('unauthorized reads never open Sheets and missing tower or headers retain explicit error codes', () => {
  const h = harness([sample(1)]);
  assert.equal(h.read({ token: 'wrong', towerId: 'TWR-01' }).errorCode, 'UNAUTHORIZED');
  assert.equal(h.opens, 0);
  assert.equal(h.read({ token: 'secret', towerId: 'TWR-02' }).errorCode, 'SHEET_NOT_FOUND');
  assert.equal(h.read({ token: 'secret', towerId: 'twr-01' }).errorCode, 'INVALID_TOWER_ID');
  assert.equal(h.ranges.length, 0);
  assert.equal(h.read({ token: 'secret', towerId: 'bad/name' }).errorCode, 'INVALID_TOWER_ID');
  assert.equal(harness([], ['Date', 'Time']).read().errorCode, 'INVALID_SHEET_HEADERS');
});

test('fallback requests, empty sheets, and native Sheet dates and numeric times still normalize', () => {
  assert.deepEqual(harness([]).read({ token: 'secret' }).data, []);
  const h = harness([[new Date('2026-10-06T17:00:00Z'), 0.375, 1, 2, 3, 13.2]]);
  assert.deepEqual(h.read().data, [{ Date: '2026-10-07', Time: '09:00:00', X: 1, Y: 2, Z: 3, Battery: 13.2 }]);
});

test('a configured metadata catalog replaces seed periods without applying another tower’s baseline', () => {
  const h = harness([sample(1)]);
  h.properties.SENSOR_MEASUREMENT_PERIODS = JSON.stringify([{
    towerId: "TWR-01", firmware: "rev-b", effectiveFrom: "2026-10-07T08:30:00+07:00", effectiveThrough: null,
    coordinateConvention: "roll-principal-pitch", zConvention: "unknown", aggregation: "raw",
    baseline: { x: 2, y: -3, z: 12 }
  }, {
    towerId: "TWR-02", firmware: "rev-c", effectiveFrom: "2026-10-07T08:30:00+07:00", effectiveThrough: null,
    coordinateConvention: "unknown", zConvention: "unknown", aggregation: "raw", baseline: null
  }]);
  const metadata = h.read().meta.monitoring;
  assert.equal(metadata.baseline, null);
  assert.equal(metadata.measurementPeriods.length, 1);
  assert.equal(metadata.measurementPeriods[0].firmware, "rev-b");
  assert.deepEqual(metadata.measurementPeriods[0].baseline, { x: 2, y: -3 });
  h.properties.SENSOR_MEASUREMENT_PERIODS = 'broken';
  const invalid = h.read();
  assert.equal(invalid.meta.monitoring.measurementPeriods[0].coordinateConvention, 'unknown');
  assert.equal(invalid.data.length, 1);
});

test('authorized reads expose the confirmed baseline and export distinct start times for baseline and Z', () => {
  const h = harness([['2026-10-07', '09:00:00', 3, -2, 179, 13.2]]);
  Object.assign(h.properties, {
    ALERT_INITIAL_X: '0', ALERT_INITIAL_Y: '0', ALERT_INITIAL_Z: '12',
    ALERT_BASELINE_EFFECTIVE_FROM: '2026-10-07T08:30:00+07:00',
    SENSOR_SPATIAL_TILT_FROM: '2026-10-07T07:00:00+07:00',
    ALERT_TILT_Z: '5', ALERT_RELATIVE_TILT_WARNING: '0.6', ALERT_RELATIVE_TILT_CRITICAL: '0.9',
    EMAILJS_PRIVATE_KEY: 'hidden-key'
  });
  const unconfirmed = h.read();
  assert.equal(unconfirmed.meta.monitoring.baseline, null);
  assert.equal(unconfirmed.data[0].Z, 179);
  h.properties.ALERT_BASELINE_CONFIRMED = 'true';
  const confirmed = h.read();
  assert.deepEqual(confirmed.meta.monitoring, {
    baseline: { x: 0, y: 0, z: 12, effectiveFrom: Date.parse("2026-10-07T08:30:00+07:00") },
    spatialTiltFrom: Date.parse("2026-10-07T07:00:00+07:00"),
    measurementPeriods: [{
      towerId: "TWR-01", firmware: "field-build-unversioned", coordinateConvention: "roll-folded-pitch",
      effectiveFrom: Date.parse("2026-09-08T14:03:33+07:00"),
      effectiveThrough: Date.parse("2026-09-11T08:03:34+07:00"),
      baseline: { x: 0.08, y: 0.14, z: 0.16 },
      zConvention: "structural-tilt",
      aggregation: "three-records"
    }],
    inclination: { x: 0.3, y: 0.3, relativeWarning: 0.6, relativeCritical: 0.9 }
  });
  assert.equal(JSON.stringify(confirmed).includes('hidden-key'), false);
  assert.equal(h.read({ token: 'wrong', towerId: 'TWR-01' }).meta, undefined);
  h.properties.ALERT_INITIAL_X = '';
  assert.equal(h.read().meta.monitoring.baseline, null);
  assert.equal(h.read().meta.monitoring.inclination.relativeWarning, 0.6);
  h.properties.SENSOR_SPATIAL_TILT_FROM = '2026-02-30T07:00:00+07:00';
  assert.equal(h.read().meta.monitoring.spatialTiltFrom, undefined);
});

test('a busy monitoring write leaves the revision untouched and can be retried', () => {
  const h = harness([sample(1)], headers, true);
  const writeToken = 'mock-settings-lock-write-secret-00001';
  h.properties.SENSOR_MONITORING_WRITE_SECRET = writeToken;
  let lockAvailable = false;
  let releases = 0;
  h.context.LockService = { getScriptLock: () => ({
    tryLock(timeout) { assert.equal(timeout, 8000); return lockAvailable; },
    releaseLock() { releases++; }
  }) };
  const patch = { token: 'secret', writeToken, towerId: 'TWR-01', action: 'write-monitoring', revision: 0,
    changes: { inclination: { x: .3, y: .3, relativeWarning: .45, relativeCritical: .75 } } };
  assert.equal(h.read(patch).errorCode, 'BUSY');
  assert.equal(h.read().meta.monitoring.settings.revision, 0);
  assert.deepEqual(h.propertyWrites, []);
  assert.equal(releases, 0);

  lockAvailable = true;
  assert.equal(h.read(patch).meta.monitoring.settings.revision, 1);
  assert.equal(releases, 1);
  assert.deepEqual(h.propertyWrites, ['SENSOR_MONITORING_SETTINGS:TWR-01']);
});

test("authorized reference and threshold edits use a revision and take effect on new samples only", () => {
  const h = harness([sample(1)], headers, true);
  const writeToken = "mock-private-write-secret-for-tests-0001";
  Object.assign(h.properties, {
    SENSOR_MONITORING_WRITE_SECRET: writeToken, ALERT_BASELINE_CONFIRMED: "true",
    ALERT_INITIAL_X: "1", ALERT_INITIAL_Y: "2", ALERT_BASELINE_EFFECTIVE_FROM: "2026-10-01T00:00:00+07:00",
    SENSOR_SPATIAL_TILT_FROM: "2026-10-01T00:00:00+07:00"
  });
  const patch = { token: 'secret', towerId: "TWR-01", action: "write-monitoring", revision: 0,
    changes: { baseline: { x: 2, y: 2, z: 3 }, inclination: { x: .3, y: .35, relativeWarning: .4, relativeCritical: .6 } } };
  assert.equal(h.read().meta.monitoring.settings.revision, 0);
  assert.equal(h.read({ ...patch, writeToken: 'secret' }).errorCode, 'UNAUTHORIZED');
  const invalid = { ...patch.changes, baseline: { x: 2 } };
  assert.equal(h.read({ ...patch, writeToken, changes: invalid }).errorCode, 'INVALID_SETTINGS');
  const saved = h.read({ ...patch, writeToken });
  assert.equal(saved.meta.action, 'write-monitoring');
  assert.equal(saved.meta.monitoring.settings.revision, 1);
  assert.deepEqual(saved.meta.monitoring.settings.baseline, patch.changes.baseline);
  assert.deepEqual(saved.meta.monitoring.settings.inclination, patch.changes.inclination);
  assert.equal(h.read({ ...patch, writeToken }).errorCode, 'SETTINGS_CONFLICT');
  const monitoring = h.read().meta.monitoring;
  const [change] = monitoring.settingsRevisions;
  assert.deepEqual(monitoring.measurementPeriods[0].baseline, { x: .08, y: .14, z: .16 });
  assert.equal(h.properties.ALERT_INITIAL_X, '1');
  assert.equal(h.read({ ...patch, writeToken, towerId: 'TWR-02' }).errorCode, 'SHEET_NOT_FOUND');
  Object.assign(h.context, { monitoring, from: change.effectiveFrom });
  const [old, next] = JSON.parse(vm.runInContext(
    `JSON.stringify([from - 1000, from].map(timestamp =>
      MeasurementPeriods.evaluate({ x: 2, y: 2, timestamp }, monitoring, from, 'TWR-01')))`, h.context));
  assert.ok(old.orientation.relativeTiltDegrees > .99);
  assert.equal(old.assessment.threshold, .3);
  assert.equal(next.orientation.relativeTiltDegrees, 0);
  assert.equal(next.assessment.threshold, .3);
  assert.equal(h.read().data[0].X, 1);
});

test('corrupt baseline history blocks fallback and can be restored from a verified backup', () => {
  const h = harness([sample(1)], headers, true);
  const writeToken = 'test-monitoring-write-secret-with-32-bytes';
  Object.assign(h.properties, {
    SENSOR_MONITORING_WRITE_SECRET: writeToken, ALERT_BASELINE_CONFIRMED: 'true',
    ALERT_INITIAL_X: '1', ALERT_INITIAL_Y: '2'
  });
  const patch = { token: 'secret', writeToken, towerId: 'TWR-01', action: 'write-monitoring',
    revision: 0, changes: { baseline: { x: 2, y: 2 } } };
  const key = 'SENSOR_MONITORING_SETTINGS:TWR-01';
  const saved = h.read(patch);
  assert.equal(saved.ok, true);
  const backup = h.properties[key];
  const [revision] = saved.meta.monitoring.settingsRevisions;
  assert.equal(revision.towerId, 'TWR-01');
  assert.equal(revision.coordinateConvention, 'roll-folded-pitch');
  assert.equal(revision.measurementPeriod, null);
  for (const invalid of ['', '{', 'null', JSON.stringify([{ ...revision, towerId: 'TWR-02' }]),
    JSON.stringify([{ ...revision, baseline: { x: '2', y: 2 },
      inclination: { x: .3, y: .3, relativeWarning: .3, relativeCritical: .75 } }]),
    JSON.stringify([revision, { ...revision, effectiveFrom: revision.effectiveFrom - 1 }])]) {
    h.properties[key] = invalid;
    const bad = h.read();
    assert.equal(bad.meta.monitoring.baselineConfigError, true);
    assert.equal(bad.meta.monitoring.baseline, null);
    assert.equal(bad.data.length, 1);
    assert.equal(h.read(patch).errorCode, 'SETTINGS_UNAVAILABLE');
    assert.equal(h.properties[key], invalid);
  }
  h.properties[key] = backup;
  const monitoring = h.read().meta.monitoring;
  const captured = revision.effectiveFrom;
  Object.assign(h.context, { monitoring, captured });
  const measurements = JSON.parse(vm.runInContext(`JSON.stringify([captured-1, captured, captured+7200000].map(timestamp =>
    MeasurementPeriods.evaluate({ x: 2, y: 2, timestamp }, monitoring, captured+7200000, 'TWR-01').orientation?.relativeTiltDegrees))`, h.context));
  assert.deepEqual(measurements, [null, 0, 0]);
  assert.equal(monitoring.baselineConfigError, undefined);
});

test('measurement metadata is stored for its tower, enables orientation before baseline and rejects overlap', () => {
  const h = harness([sample(1)], headers, true);
  const writeToken = 'another-test-monitoring-write-key-0000';
  h.properties.SENSOR_MONITORING_WRITE_SECRET = writeToken;
  const now = Date.now();
  h.context.Date = class FixedDate extends Date {
    static now() { return now; }
  };
  const period = {
    firmware: "verified-build", coordinateConvention: "roll-principal-pitch", zConvention: "yaw",
    aggregation: "raw", effectiveFrom: Math.floor(now / 1000) * 1000 - 60000, effectiveThrough: null, closeOpenPeriod: false
  };
  const request = { token: 'secret', writeToken, towerId: 'TWR-01', action: 'write-monitoring', revision: 0 };
  const baseline = { ...request, changes: { baseline: { x: 1, y: 2 } } };
  assert.equal(h.read(baseline).errorCode, 'BASELINE_COORDINATE_REQUIRED');
  assert.equal(h.read({ ...request, towerId: 'TWR-25', changes: { period } }).errorCode, 'SHEET_NOT_FOUND');
  const written = h.read({ ...request, changes: { period } });
  assert.equal(written.ok, true);
  assert.equal(written.meta.monitoring.metadataEditor.revision, 1);
  assert.equal(written.meta.monitoring.measurementPeriods[0].firmware, "field-build-unversioned");
  assert.equal(written.meta.monitoring.measurementPeriods.at(-1).zConvention, 'yaw');
  assert.ok(h.properties['SENSOR_MEASUREMENT_PERIODS:TWR-01']);
  assert.equal(h.properties.SENSOR_MEASUREMENT_PERIODS, undefined);
  assert.equal(h.read().meta.monitoring.metadataEditor.revision, 1);
  assert.equal(h.read({ ...request, revision: 1, changes: { period } }).errorCode, 'METADATA_OVERLAP');
  assert.equal(h.read({ ...request, changes: { period } }).errorCode, 'SETTINGS_CONFLICT');

  const monitoring = written.meta.monitoring;
  const reading = { x: 2, y: 3, z: 4, timestamp: period.effectiveFrom + 1000 };
  Object.assign(h.context, { monitoring, reading, now });
  const tilt = JSON.parse(vm.runInContext(
    'JSON.stringify(MeasurementPeriods.evaluate(reading, monitoring, now, "TWR-01"))', h.context));
  assert.ok(tilt.orientation.absoluteTiltDegrees > 0);
  assert.equal(tilt.orientation.relativeTiltDegrees, null);
  assert.equal(tilt.structuralTiltDegrees, null);
  assert.equal(h.read({ ...baseline, changes: { baseline: { x: 1, y: 95 } } }).errorCode, 'BASELINE_PITCH_RANGE');
  const writes = h.propertyWrites.length;
  const initialZ = { x: 1, y: 2, z: 3 };
  assert.equal(h.read({ ...baseline, changes: { baseline: initialZ } }).errorCode, 'BASELINE_Z_CONVENTION');
  assert.equal(h.read({ ...baseline, changes: { baseline: initialZ, confirmCompatibleNode: true } }).errorCode,
    'BASELINE_Z_CONVENTION');
  assert.equal(h.propertyWrites.length, writes);
  assert.equal(h.read(baseline).ok, true);
  const at = Math.floor(now / 1000) * 1000 + 60000;
  const replacement = { ...period, firmware: 'new-build', effectiveFrom: at, closeOpenPeriod: true };
  const handover = h.read({ ...request, revision: 1, changes: { period: replacement } });
  assert.equal(handover.ok, true);
  assert.equal(handover.meta.monitoring.measurementPeriods.at(-2).effectiveThrough, at - 1000);
  assert.equal(handover.meta.monitoring.measurementPeriods.at(-1).effectiveFrom, at);
  assert.equal(handover.meta.monitoring.settingsRevisions.length, 1);
});

test('server-verified Node dates bind one baseline save without browser confirmation or historical backfill', () => {
  const rows = [sample(1)];
  const h = harness(rows, headers, true);
  const writeToken = 'mock-compatible-node-write-secret-00000';
  h.properties.SENSOR_MONITORING_WRITE_SECRET = writeToken;
  let now = Date.parse('2026-11-20T10:00:00.500+07:00');
  h.context.Date = class FixedDate extends Date {
    static now() { return now; }
  };
  const request = { token: 'secret', writeToken, towerId: 'TWR-01', action: 'write-monitoring', revision: 0 };
  const baseline = { x: .1, y: .2, z: .23 };
  const changes = { baseline };
  const original = h.read();
  const paper = original.meta.monitoring.measurementPeriods[0];
  assert.equal(h.read({ ...request, changes }).errorCode, 'BASELINE_COORDINATE_REQUIRED');
  assert.equal(h.read({ ...request, changes: { ...changes, confirmCompatibleNode: true } }).errorCode,
    'BASELINE_COORDINATE_REQUIRED');
  h.properties.SENSOR_COORDINATE_FROM = '2026-11-20T09:59:00+07:00';
  h.properties.SENSOR_SPATIAL_TILT_FROM = '2026-11-20T10:15:00+07:00';
  assert.equal(h.read({ ...request, changes }).errorCode, 'BASELINE_Z_CONVENTION');
  assert.deepEqual(h.propertyWrites, []);

  h.properties.SENSOR_SPATIAL_TILT_FROM = '2026-11-20T09:59:00+07:00';
  h.properties['SENSOR_NODE_FIRMWARE_FROM:TWR-01'] = '2026-11-20T09:59:00+07:00';
  const firmwareFrom = Date.parse(h.properties['SENSOR_NODE_FIRMWARE_FROM:TWR-01']);
  const beforeSave = h.read().meta.monitoring;
  assert.equal(beforeSave.measurementPeriods.at(-1).effectiveFrom, firmwareFrom);
  assert.equal(beforeSave.settings.baseline, null);
  const saved = h.read({ ...request, changes });
  assert.equal(saved.ok, true);
  const key = 'SENSOR_MONITORING_SETTINGS:TWR-01';
  assert.deepEqual(h.propertyWrites, [key]);
  const [first] = saved.meta.monitoring.settingsRevisions;
  const from = first.effectiveFrom;
  assert.equal(from, Date.parse('2026-11-20T10:00:01+07:00'));
  assert.equal(first.automaticPeriod, undefined);
  assert.deepEqual(saved.meta.monitoring.settings.baseline, baseline);
  assert.deepEqual(saved.meta.monitoring.measurementPeriods, [paper, {
    towerId: 'TWR-01', firmware: 'node-folded-pitch-spatial-tilt', effectiveFrom: firmwareFrom, effectiveThrough: null,
    coordinateConvention: 'roll-folded-pitch', zConvention: 'structural-tilt', aggregation: 'raw', baseline: null
  }]);

  now += 65_000;
  const next = h.read({ ...request, revision: 1, changes: { ...changes, baseline: { x: .2, y: .3, z: .36 } } });
  assert.equal(next.ok, true);
  assert.deepEqual(next.meta.monitoring.measurementPeriods, saved.meta.monitoring.measurementPeriods);
  assert.equal(next.meta.monitoring.settingsRevisions[1].automaticPeriod, undefined);
  assert.deepEqual(h.propertyWrites, [key, key]);

  const restarted = harness(rows, headers, true);
  Object.assign(restarted.properties, h.properties);
  const read = restarted.read();
  assert.deepEqual(read.data, original.data);
  assert.deepEqual(read.meta.monitoring.measurementPeriods, next.meta.monitoring.measurementPeriods);
  assert.deepEqual(read.meta.monitoring.settingsRevisions, next.meta.monitoring.settingsRevisions);
  const second = next.meta.monitoring.settingsRevisions[1].effectiveFrom;
  Object.assign(restarted.context, { from, second, monitoring: read.meta.monitoring });
  const angles = JSON.parse(vm.runInContext(`JSON.stringify([
    [from - 120_000, 'TWR-01'], [from - 1, 'TWR-01'], [from, 'TWR-01'],
    [second, 'TWR-01'], [from, 'TWR-02']
  ].map(([timestamp, tower]) => {
    const { orientation, structuralTiltDegrees } = MeasurementPeriods.evaluate(
      { x: .1, y: .2, z: .23, timestamp }, { ...monitoring, towerId: 'TWR-01' }, second + 7_200_000, tower);
    return [orientation?.relativeTiltDegrees, structuralTiltDegrees];
  }))`, restarted.context));
  assert.deepEqual(angles[0], [null, null]);
  assert.deepEqual(angles[1], [null, .23]);
  assert.deepEqual(angles[2], [0, .23]);
  assert.ok(angles[3][0] > .14);
  assert.equal(angles[3][1], .23);
  assert.deepEqual(angles[4], [null, null]);

  const future = from + 86_400_000;
  const replacement = { firmware: 'legacy-yaw', coordinateConvention: 'roll-principal-pitch', zConvention: 'yaw',
    aggregation: 'raw', effectiveFrom: future, effectiveThrough: null, closeOpenPeriod: true };
  const handover = h.read({ ...request, changes: { period: replacement } });
  assert.equal(handover.ok, true);
  assert.equal(handover.meta.monitoring.measurementPeriods.at(-2).effectiveThrough, future - 1000);
  now = future + 400;
  const propertiesBefore = { ...h.properties };
  assert.equal(h.read({ ...request, revision: 2, changes }).errorCode, 'BASELINE_Z_CONVENTION');
  assert.deepEqual(h.properties, propertiesBefore);
  assert.deepEqual(h.read().meta.monitoring.measurementPeriods, handover.meta.monitoring.measurementPeriods);

  const verifiedFrom = future + 60_000;
  const verified = { ...replacement, firmware: 'verified-node', effectiveFrom: verifiedFrom,
    coordinateConvention: 'roll-folded-pitch', zConvention: 'structural-tilt' };
  const updatedCatalog = h.read({ ...request, revision: 1, changes: { period: verified } });
  assert.equal(updatedCatalog.ok, true);
  now = verifiedFrom;
  const savedInVerifiedPeriod = h.read({ ...request, revision: 2, changes });
  assert.equal(savedInVerifiedPeriod.ok, true);
  const periods = savedInVerifiedPeriod.meta.monitoring.measurementPeriods;
  assert.deepEqual(periods, updatedCatalog.meta.monitoring.measurementPeriods);
  assert.equal(periods.at(-2).zConvention, 'yaw');
  assert.equal(periods.at(-2).effectiveThrough, verifiedFrom - 1000);
  assert.equal(periods.at(-1).firmware, 'verified-node');
  assert.deepEqual(periods[0], paper);
  const latestReference = savedInVerifiedPeriod.meta.monitoring.settingsRevisions.at(-1);
  assert.equal(latestReference.measurementPeriod.firmware, 'verified-node');
  assert.equal(latestReference.automaticPeriod, undefined);
});

test('a confirmed baseline time is tied to an independently verified firmware period', () => {
  const h = harness([sample(1)], headers, true);
  const firmwareFrom = Date.parse('2026-12-18T00:00:00+07:00');
  const baselineEffectiveFrom = Date.parse('2026-12-19T00:00:00+07:00');
  const now = Date.parse('2026-12-19T23:59:00+07:00');
  h.context.Date = class FixedDate extends Date { static now() { return now; } };
  const writeToken = 'mock-dated-reference-write-secret-00000';
  h.properties.SENSOR_MONITORING_WRITE_SECRET = writeToken;
  h.properties['SENSOR_NODE_FIRMWARE_FROM:TWR-01'] = '2026-12-18T00:00:00+07:00';
  const request = { token: 'secret', writeToken, towerId: 'TWR-01', action: 'write-monitoring', revision: 0 };
  const baseline = { x: .08, y: .14, z: .16 };
  const inclination = { x: .4, y: .4, relativeWarning: .4, relativeCritical: .8 };
  const historicalBaseline = { confirmed: true };
  const write = time => h.read({ ...request, changes: { baseline, baselineEffectiveFrom: time, inclination, historicalBaseline } });
  assert.equal(write(firmwareFrom - 1000).ok, false);
  assert.equal(write(now + 1000).errorCode, 'BASELINE_EFFECTIVE_TIME');
  assert.equal(write(baselineEffectiveFrom).ok, true);
  assert.equal(h.read({ ...request, revision: 1, changes: { baseline, baselineEffectiveFrom, historicalBaseline } }).errorCode, 'BASELINE_EFFECTIVE_TIME');
  const reopened = harness([sample(1)], headers, true);
  Object.assign(reopened.properties, h.properties);
  reopened.context.Date = h.context.Date;
  const { monitoring } = reopened.read().meta;
  assert.deepEqual(monitoring.settings.baseline, baseline);
  assert.equal(monitoring.settings.baselineEffectiveFrom, baselineEffectiveFrom);
  assert.equal(monitoring.measurementPeriods.at(-1).effectiveFrom, firmwareFrom);
  Object.assign(reopened.context, { monitoring, baselineEffectiveFrom, now });
  const evaluated = JSON.parse(vm.runInContext(`JSON.stringify(
    [baselineEffectiveFrom - 1000, baselineEffectiveFrom, now + 1000].map(timestamp => {
      const { baseline, inclination } = MeasurementPeriods.selectedSettings(monitoring, timestamp, "TWR-01", now);
      return { baseline: baseline ?? null, warning: inclination.relativeWarning };
    }))`, reopened.context));
  assert.deepEqual(evaluated, [
    { baseline: null, warning: 0.30 }, { baseline, warning: 0.30 }, { baseline, warning: 0.40 }
  ]);
});

test('historical baseline insertions and time corrections preserve neighbors, firmware scopes and saved records', () => {
  const h = harness([sample(1)], headers, true);
  const towerId = 'TWR-01';
  const writeToken = 'historical-reference-write-secret-00000';
  h.properties.SENSOR_MONITORING_WRITE_SECRET = writeToken;
  const start = Date.parse('2026-11-01T00:00:00+07:00');
  const now = start + 20_000;
  const t = seconds => start + seconds * 1000;
  h.context.Date = class FixedDate extends Date { static now() { return now; } };
  const raw = { firmware: 'past-build', coordinateConvention: 'roll-principal-pitch', zConvention: 'yaw',
    aggregation: 'raw', effectiveFrom: start, effectiveThrough: t(9), closeOpenPeriod: false };
  const request = { token: 'secret', writeToken, towerId, action: 'write-monitoring' };
  const write = (revision, changes) => h.read({ ...request, revision, changes });
  assert.equal(write(0, { period: raw }).ok, true);
  assert.equal(write(1, { period: { ...raw, firmware: 'new-build', coordinateConvention: 'roll-folded-pitch',
    effectiveFrom: t(12), effectiveThrough: null } }).ok, true);
  const before = h.read();
  const confirmed = (revision, from, x, corrects) => write(revision, {
    baseline: { x, y: 0 }, baselineEffectiveFrom: from,
    historicalBaseline: { confirmed: true, ...(corrects === undefined ? {} : { corrects }) }
  });
  assert.equal(confirmed(0, t(7), 7).ok, true);
  assert.equal(confirmed(1, t(3), 3).ok, true);
  assert.equal(confirmed(2, t(13), 13).ok, true);
  const key = 'SENSOR_MONITORING_SETTINGS:' + towerId;
  const original = JSON.parse(h.properties[key]);
  assert.match(write(3, { baseline: { x: 3, y: 0 }, baselineEffectiveFrom: t(4) }).error, /Confirm/);
  assert.match(confirmed(3, t(7), 3).error, /already starts/);
  assert.match(confirmed(3, t(8), 3, t(3)).error, /past another/);
  assert.match(confirmed(3, t(14), 3, t(3)).error, /firmware period/);
  assert.match(confirmed(3, t(4), 4, t(3)).error, /retain the saved baseline values/);
  assert.equal(confirmed(3, t(11), 3).ok, false, 'unverified gap');
  assert.equal(confirmed(3, t(21), 3).errorCode, 'BASELINE_EFFECTIVE_TIME');
  assert.match(confirmed(3, Date.parse('2026-09-09T00:00:00+07:00'), 3).error, /protected catalog baseline/);
  assert.equal(confirmed(2, t(4), 3, t(3)).errorCode, 'SETTINGS_CONFLICT');
  assert.deepEqual(JSON.parse(h.properties[key]), original);

  const corrected = confirmed(3, t(4), 3, t(3));
  assert.equal(corrected.ok, true, corrected.error);
  const written = JSON.parse(h.properties[key]);
  assert.deepEqual(written.slice(0, 3), original);
  assert.equal(written[3].baselineCorrectionOf, t(3));
  assert.equal(corrected.meta.monitoring.settings.baselineEffectiveFrom, t(13));
  assert.deepEqual(corrected.meta.monitoring.settings.baselineHistory.map(item => item.from).sort(), [t(4), t(7), t(13)]);
  assert.deepEqual(h.read().data, before.data);
  assert.deepEqual(h.read().meta.monitoring.measurementPeriods, before.meta.monitoring.measurementPeriods);
  const otherTower = harness([], undefined, false, 'TWR-02');
  Object.assign(otherTower.properties, h.properties);
  assert.equal(otherTower.read().meta.monitoring.settingsRevisions, undefined);

  const reopened = harness([sample(1)], headers, true);
  Object.assign(reopened.properties, h.properties);
  reopened.context.Date = h.context.Date;
  Object.assign(reopened.context, { monitoring: reopened.read().meta.monitoring, now,
    times: [t(3), t(4), t(6), t(7), t(9), t(10), t(12), t(13)] });
  const physical = JSON.parse(vm.runInContext(`JSON.stringify(times.map(timestamp => {
    const value = MeasurementPeriods.evaluate({ timestamp, x: 10, y: 0, z: 4 }, monitoring, now, "TWR-01");
    return value.orientation?.relativeTiltDegrees == null ? null : Math.round(value.orientation.relativeTiltDegrees);
  }))`, reopened.context));
  assert.deepEqual(physical, [null, 7, 7, 3, 3, null, null, 3]);
  assert.equal(confirmed(4, t(3), 3, t(4)).ok, true, 'a later correction can restore an earlier effective time');

  const beforeDeletion = JSON.parse(h.properties[key]);
  assert.equal(write(4, { removeBaselineFrom: t(7) }).errorCode, 'SETTINGS_CONFLICT');
  assert.equal(write(5, { removeBaselineFrom: Date.parse('2026-09-08T14:03:33+07:00') }).errorCode,
    'BASELINE_REMOVAL_CONFLICT', 'the catalog baseline is protected');
  const removal = write(5, { removeBaselineFrom: t(7) });
  assert.equal(removal.ok, true, removal.error);
  const updated = JSON.parse(h.properties[key]);
  assert.deepEqual(updated.slice(0, -1), beforeDeletion);
  assert.equal(updated.at(-1).baselineRemovedFrom, t(7));
  assert.deepEqual(removal.meta.monitoring.settings.baselineHistory.map(item => item.from).sort(), [t(3), t(13)]);
  assert.equal(write(6, { removeBaselineFrom: t(7) }).errorCode, 'BASELINE_REMOVAL_CONFLICT', 'repeat delete does not remove another baseline');

  const evaluateAt = (monitoring, timestamp) => {
    Object.assign(h.context, { monitoring, timestamp, now });
    const tilt = vm.runInContext('MeasurementPeriods.evaluate({ timestamp, x: 10, y: 0, z: 4 }, monitoring, now, "TWR-01").orientation.relativeTiltDegrees', h.context);
    return tilt === null ? null : Math.round(tilt);
  };
  assert.equal(evaluateAt(removal.meta.monitoring, t(7)), 7, 'fall back to the preceding baseline in the same period');
  const removeCorrection = write(6, { removeBaselineFrom: t(3) });
  assert.equal(removeCorrection.ok, true, removeCorrection.error);
  assert.equal(evaluateAt(removeCorrection.meta.monitoring, t(7)), null, 'a deleted correction cannot revive the original revision');
  assert.equal(evaluateAt(removeCorrection.meta.monitoring, t(13)), 3, 'the next firmware period keeps its baseline');
  assert.deepEqual(h.read().data, before.data);
  assert.deepEqual(h.read().meta.monitoring.measurementPeriods, before.meta.monitoring.measurementPeriods);
});

test('bounded history queries page past 20000 rows, excluding future samples and retaining the last valid duplicate', () => {
  const total = 20012;
  const rows = Array.from({ length: total }, (_, index) => sample(index)).reverse();
  rows.push(sample(1, 7), ['2035-01-01', '00:00:00', .2, .2, 0, 13]);
  const h = harness(rows);
  const start = Date.parse('2026-01-01T00:00:00+07:00');
  const request = { token: 'secret', towerId: 'TWR-01' };
  const first = h.read({ ...request, range: { from: start, before: start + total * 60_000 } });
  assert.equal(first.meta.truncated, true);
  assert.equal(first.data.length, 20000);
  const before = Date.parse(first.data[0].Date + 'T' + first.data[0].Time + '+07:00');
  const older = h.read({ ...request, range: { from: start, before } });
  assert.equal(older.meta.truncated, false);
  assert.equal(older.data.length, total - 20000);
  assert.equal(older.data[1].X, 7);
  assert.equal(older.data.at(-1).Time, '00:11:00');
  assert.equal(h.read(request).data.at(-1).Date, first.data.at(-1).Date);
  assert.equal(h.read({ ...request, range: { from: before, before } }).errorCode, 'INVALID_HISTORY_RANGE');
});

test('a verified firmware source covers later samples even when the historical tower catalog has a revision', async () => {
  const towerId = 'TWR-01';
  const firmwareFrom = Date.parse('2026-12-01T00:00:00+07:00');
  const baselineFrom = Date.parse('2026-12-18T00:00:00+07:00');
  const now = Date.parse('2027-04-01T00:00:00+07:00');
  const rows = [
    ...Array.from({ length: 8 }, (_, index) =>
      [`2026-12-${10 + index}`, '09:13:17', -3, 4, '5', 13]),
    ['2026-12-19', '11:23:47', -3, 4, 5, 13],
    ['2027-03-17', '20:01:03', '-3', '4', 5, 13],
  ];
  const h = harness(rows);
  h.context.Date = class FixedDate extends Date { static now() { return now; } };
  const archive = h.read().meta.monitoring.measurementPeriods;
  h.properties['SENSOR_MEASUREMENT_PERIODS:TWR-01'] = JSON.stringify({ revision: 4, periods: archive });
  h.properties['SENSOR_NODE_FIRMWARE_FROM:TWR-01'] = '2026-12-01T00:00:00+07:00';
  const firmware = 'node-folded-pitch-spatial-tilt';
  const coordinateConvention = 'roll-folded-pitch';
  h.properties['SENSOR_MONITORING_SETTINGS:TWR-01'] = JSON.stringify([{
    baseline: { x: 0, y: 0 }, effectiveFrom: baselineFrom, towerId, coordinateConvention,
    scope: JSON.stringify([firmware, coordinateConvention, firmwareFrom]),
    measurementPeriod: { firmware, effectiveFrom: firmwareFrom, effectiveThrough: null }
  }]);
  const result = h.read();
  assert.equal(result.ok, true);
  assert.equal(result.meta.monitoring.metadataEditor.revision, 4);
  assert.deepEqual(result.meta.monitoring.measurementPeriods[0], archive[0]);
  const { normalizeSensorListPayload } = await import('../js/logic/sensorDataProcessor.js');
  const { createTowerViewModel } = await import('../js/logic/towerMonitoringProcessor.js');
  const records = normalizeSensorListPayload(result).readings;
  const views = records.map(reading => createTowerViewModel({ id: towerId }, records, {
    configuration: { ...result.meta.monitoring, towerId }, now, filter: { period: 'day', day: reading.date }
  }));
  assert.equal(views.length, 10);
  assert.ok(views.every(view => view.structuralTiltDegrees === 5 && view.currentVector && view.absoluteTiltDegrees > 0));
  assert.ok(views.slice(0, 8).every(view => view.relativeTiltDegrees === null));
  assert.equal(views[8].relativeTiltDegrees, views[9].relativeTiltDegrees);
  assert.ok(views[9].relativeTiltDegrees > 0);
  assert.deepEqual(h.propertyWrites, []);
});

test('source dry run preserves declared boundaries, old generated scopes and legacy reference dates', async () => {
  const towerId = 'TWR-01';
  const h = harness([]);
  const at = value => Date.parse(value + '+07:00');
  const start = '2026-10-01T00:00:00';
  const legacyFrom = at('2026-10-02T08:00:00');
  const savedFrom = at('2026-12-19T10:00:00');
  const changeover = at('2027-01-01T00:00:00');
  const now = at('2027-02-01T00:00:00');
  h.context.Date = class FixedDate extends Date { static now() { return now; } };
  const firmware = 'node-folded-pitch-spatial-tilt';
  const coordinateConvention = 'roll-folded-pitch';
  const [archive] = h.read().meta.monitoring.measurementPeriods;
  const legacy = { towerId, firmware: 'different-firmware', coordinateConvention: 'roll-principal-pitch',
    zConvention: 'yaw', aggregation: 'raw', effectiveFrom: changeover, effectiveThrough: changeover + 30_000, baseline: null };
  const storedReference = { towerId, effectiveFrom: savedFrom, scope: JSON.stringify([firmware, coordinateConvention, savedFrom]),
    coordinateConvention, baseline: { x: 3, y: 4, z: 5 }, automaticPeriod: true,
    measurementPeriod: { firmware, effectiveFrom: savedFrom, effectiveThrough: null } };

  Object.assign(h.properties, {
    SENSOR_COORDINATE_FROM: start + '+07:00', SENSOR_SPATIAL_TILT_FROM: start + '+07:00',
    'SENSOR_MONITORING_SETTINGS:TWR-01': JSON.stringify([
      { effectiveFrom: legacyFrom, scope: 'unprofiled:' + archive.effectiveThrough, baseline: { x: 1, y: 2 } },
      storedReference
    ]),
    'SENSOR_MEASUREMENT_PERIODS:TWR-01': JSON.stringify({ revision: 7, periods: [legacy, archive] })
  });
  const backups = { ...h.properties };
  const preview = JSON.parse(vm.runInContext(
    `JSON.stringify(previewMonitoringSource_("TWR-01", ${JSON.stringify(start + '+07:00')}))`, h.context));
  assert.deepEqual(h.properties, backups);
  assert.deepEqual(h.propertyWrites, []);
  assert.equal(preview.references[0].sameBaseline, true);
  assert.equal(preview.references[1].storedScope, preview.references[1].afterScope);
  h.properties['SENSOR_NODE_FIRMWARE_FROM:TWR-01'] = start + '+07:00';
  const configuration = h.read().meta.monitoring;
  assert.deepEqual(configuration.measurementPeriods, preview.afterPeriods);
  assert.deepEqual(configuration.measurementPeriods, h.read().meta.monitoring.measurementPeriods);
  assert.equal(configuration.measurementPeriods.at(-2).effectiveThrough, changeover - 1);
  assert.deepEqual(configuration.measurementPeriods.at(-1), legacy);
  assert.deepEqual(configuration.measurementPeriods[0], archive);
  assert.deepEqual(configuration.settingsRevisions[1], storedReference);
  assert.equal(h.properties['SENSOR_MONITORING_SETTINGS:TWR-01'], backups['SENSOR_MONITORING_SETTINGS:TWR-01']);
  const { MeasurementPeriods } = await import('../js/logic/historyPeriods.js');
  const evaluate = (timestamp, z = 5) => MeasurementPeriods.evaluate({ timestamp, x: 1, y: 2, z }, configuration, now, towerId);
  assert.equal(evaluate(at(start) - 1).orientation, null);
  assert.equal(evaluate(legacyFrom - 1).orientation.relativeTiltDegrees, null);
  assert.equal(evaluate(legacyFrom).orientation.relativeTiltDegrees, 0);
  assert.ok(evaluate(savedFrom).orientation.relativeTiltDegrees > 0);
  assert.equal(evaluate(changeover - 1).structuralTiltDegrees, 5);
  assert.equal(evaluate(changeover).structuralTiltDegrees, null);
  assert.equal(evaluate(legacy.effectiveThrough + 1).orientation, null);
  assert.equal(evaluate(savedFrom, -1).structuralTiltDegrees, null);
  assert.equal(evaluate(savedFrom, null).structuralTiltDegrees, null);
  assert.ok(evaluate(savedFrom, null).currentVector);

  h.properties['SENSOR_MEASUREMENT_PERIODS:TWR-01'] = JSON.stringify({ revision: 8, periods: [
    archive, legacy, { ...legacy, firmware: 'conflicting-source' }
  ] });
  const conflicting = h.read().meta.monitoring;
  assert.equal(MeasurementPeriods.evaluate({ timestamp: changeover, x: 1, y: 2, z: 5 },
    conflicting, now, towerId).orientation, null);

  h.properties['SENSOR_NODE_FIRMWARE_FROM:TWR-01'] = '2026-02-30T00:00:00+07:00';
  const invalidSource = h.read().meta.monitoring;
  assert.equal(invalidSource.metadataEditor.invalid, true);
  assert.deepEqual(invalidSource.measurementPeriods[0], archive, 'an invalid source date cannot erase verified history');
});

test('seeded coverage and vector invariants for 1200 readings across three independently verified towers', async () => {
  const { MeasurementPeriods } = await import('../js/logic/historyPeriods.js');
  const { normalizeSensorListPayload } = await import('../js/logic/sensorDataProcessor.js');
  let seed = 831_063;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const start = Date.parse('2024-01-01T00:00:00+07:00');
  const now = Date.parse('2031-01-01T00:00:00+07:00');
  const day = 86_400_000;
  const firmware = 'node-folded-pitch-spatial-tilt';
  const coordinateConvention = 'roll-folded-pitch';
  const closeness = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, actual + ' != ' + expected);

  for (const towerId of ['TWR-05', 'TWR-12', 'TWR-28']) {
    const reference = { x: random() * 360 - 180, y: random() * 360 - 180 };
    const rows = [];
    const h = harness(rows, undefined, false, towerId);
    h.context.Date = class FixedDate extends Date { static now() { return now; } };
    h.properties['SENSOR_NODE_FIRMWARE_FROM:' + towerId] = '2024-01-01T00:00:00+07:00';
    h.properties['SENSOR_MEASUREMENT_PERIODS:' + towerId] = JSON.stringify({ revision: 13, periods: [] });
    h.properties['SENSOR_MONITORING_SETTINGS:' + towerId] = JSON.stringify([{
      towerId, effectiveFrom: start, baseline: reference, coordinateConvention,
      scope: JSON.stringify([firmware, coordinateConvention, start]),
      measurementPeriod: { firmware, effectiveFrom: start, effectiveThrough: null }
    }]);
    const boundaries = [[0, 0, 0], [-90, 90, 90], [179.99999999, -179.99999999, 180],
      [-180, 180, 0], [1e-10, -1e-10, 90], [reference.x, reference.y, 180]];
    for (let index = 0; index < 400; index += 1) {
      const local = new Date(Math.floor((start + Math.floor(random() * 1800) * day + index * 60000 + 7 * 3600000) / 1000) * 1000).toISOString();
      const [x, y, z] = boundaries[index] ?? [random() * 360 - 180, random() * 360 - 180, random() * 180];
      rows.unshift([local.slice(0, 10), local.slice(11, 19), x, y, z, 13]);
    }
    const result = h.read();
    const records = normalizeSensorListPayload(result).readings;
    assert.equal(records.length, 400);
    const configuration = { ...result.meta.monitoring, towerId };
    Object.assign(h.context, { records, configuration, now, towerId });
    const backend = JSON.parse(vm.runInContext('JSON.stringify(records.map(record => MeasurementPeriods.evaluate(record, configuration, now, towerId)))', h.context));
    records.forEach((reading, index) => {
      const evaluation = MeasurementPeriods.evaluate(reading, configuration, now, towerId);
      const shifted = MeasurementPeriods.evaluate({ ...reading, timestamp: reading.timestamp + day }, configuration, now, towerId);
      const { x, y, z } = evaluation.currentVector;
      closeness(Math.hypot(x, y, z), 1);
      const { absoluteTiltDegrees, relativeTiltDegrees } = evaluation.orientation;
      assert.ok(Number.isFinite(absoluteTiltDegrees) && absoluteTiltDegrees >= 0 && absoluteTiltDegrees <= 180);
      assert.ok(Number.isFinite(relativeTiltDegrees) && relativeTiltDegrees >= 0 && relativeTiltDegrees <= 180);
      assert.equal(evaluation.structuralTiltDegrees, reading.z);
      if (reading.x === reference.x && reading.y === reference.y) closeness(relativeTiltDegrees, 0);
      assert.deepEqual(evaluation.currentVector, shifted.currentVector);
      assert.deepEqual(evaluation.orientation, shifted.orientation);
      const fixedDate = MeasurementPeriods.evaluate({ ...reading, timestamp: start + day }, configuration, now, towerId);
      assert.deepEqual(fixedDate.currentVector, evaluation.currentVector);
      assert.deepEqual(fixedDate.orientation, evaluation.orientation);
      assert.deepEqual(evaluation.orientation, backend[index].orientation);
    });
    assert.equal(MeasurementPeriods.evaluate(records[0], configuration, now, 'UNVERIFIED').orientation, null);
    assert.deepEqual(h.propertyWrites, []);
  }
});

test('a source profile covers previously unclassified rows while keeping historical and baseline boundaries', async () => {
  const towerId = 'TWR-01';
  const h = harness([], undefined, true);
  const at = date => Date.parse(date + 'T00:00:00+07:00');
  const now = at('2028-03-12');
  h.context.Date = class FixedDate extends Date { static now() { return now; } };
  const node = 'node-folded-pitch-spatial-tilt';
  const coordinateConvention = 'roll-folded-pitch';
  const baselineFrom = at('2026-12-19');
  const [archive] = h.read().meta.monitoring.measurementPeriods;
  const unknown = { towerId, firmware: 'unclassified-import', coordinateConvention: 'unknown',
    zConvention: 'unknown', aggregation: 'raw', effectiveFrom: at('2027-01-07'),
    effectiveThrough: at('2027-01-08'), baseline: null };
  const saved = { towerId, effectiveFrom: baselineFrom, baseline: { x: 1, y: 2, z: 3 },
    automaticPeriod: true, coordinateConvention, scope: JSON.stringify([node, coordinateConvention, baselineFrom]),
    measurementPeriod: { firmware: node, effectiveFrom: baselineFrom, effectiveThrough: null } };
  h.properties['SENSOR_MEASUREMENT_PERIODS:TWR-01'] = JSON.stringify({ revision: 4, periods: [archive, unknown] });
  h.properties['SENSOR_MONITORING_SETTINGS:TWR-01'] = JSON.stringify([saved]);

  const { MeasurementPeriods } = await import('../js/logic/historyPeriods.js');
  const read = configuration => (timestamp, x = 1, z = 3) =>
    MeasurementPeriods.evaluate({ timestamp, x, y: 2, z }, configuration, now, towerId);
  assert.equal(read(h.read().meta.monitoring)(at('2026-12-10')).orientation, null);

  const beforeProperties = { ...h.properties };
  const preview = JSON.parse(vm.runInContext('JSON.stringify(previewMonitoringSource_("TWR-01"))', h.context));
  assert.deepEqual(h.properties, beforeProperties);
  assert.deepEqual(h.propertyWrites, []);
  assert.equal(preview.wholeSource, true);
  assert.equal(preview.verifiedFrom, null);
  assert.deepEqual(preview.overlaps, []);
  assert.equal(preview.references[0].sameBaseline, true);

  h.properties['SENSOR_TELEMETRY_SOURCE:TWR-01'] = node;
  h.properties['SENSOR_NODE_FIRMWARE_FROM:TWR-01'] = '2026-12-20T00:00:00+07:00';
  const monitoring = h.read().meta.monitoring;
  assert.deepEqual(monitoring.measurementPeriods, preview.afterPeriods);
  assert.ok(monitoring.measurementPeriods.some(period => period.firmware === node && period.effectiveThrough === null));
  assert.deepEqual(monitoring.settingsRevisions, [saved]);
  assert.deepEqual(monitoring.measurementPeriods.find(period => period.firmware === archive.firmware), archive);
  assert.deepEqual(monitoring.measurementPeriods.find(period => period.firmware === unknown.firmware), unknown);

  const evaluate = read(monitoring);
  const samples = ['2024-02-29', '2026-12-10', '2026-12-16', '2028-02-29'].map(date => evaluate(at(date)));
  for (const sample of samples) {
    assert.deepEqual(sample.currentVector, samples[0].currentVector);
    assert.equal(sample.orientation.absoluteTiltDegrees, samples[0].orientation.absoluteTiltDegrees);
    assert.equal(sample.structuralTiltDegrees, 3);
    assert.equal(sample.orientation.relativeTiltDegrees, null);
    assert.equal(sample.assessment, null);
  }
  assert.equal(evaluate(baselineFrom - 1).orientation.relativeTiltDegrees, null);
  assert.equal(evaluate(baselineFrom).orientation.relativeTiltDegrees, 0);
  assert.ok(evaluate(baselineFrom + 1000, 2).orientation.relativeTiltDegrees > 0);
  assert.equal(evaluate(baselineFrom, 1, null).structuralTiltDegrees, null);
  assert.ok(evaluate(baselineFrom, 1, null).currentVector);
  assert.equal(evaluate(unknown.effectiveFrom).orientation, null);
  assert.equal(evaluate(unknown.effectiveThrough).orientation, null);
  assert.equal(evaluate(unknown.effectiveThrough + 1000).structuralTiltDegrees, 3);

  const other = harness([], undefined, false, 'TWR-02');
  Object.assign(other.properties, h.properties);
  assert.equal(other.read().meta.monitoring.measurementPeriods, undefined);
  h.properties['SENSOR_MONITORING_SETTINGS:TWR-01'] = 'corrupt';
  const corrupt = h.read().meta.monitoring;
  assert.equal(corrupt.baselineConfigError, true);
  assert.ok(read(corrupt)(baselineFrom).currentVector);
  assert.equal(read(corrupt)(baselineFrom).orientation.relativeTiltDegrees, null);
  h.properties['SENSOR_TELEMETRY_SOURCE:TWR-01'] = 'unknown-profile';
  assert.equal(h.read().meta.monitoring.metadataEditor.invalid, true);
  assert.equal(read(h.read().meta.monitoring)(at('2026-12-10')).orientation, null);
});

test('a source profile permits a verified bounded exception without rewriting the source or existing baseline', () => {
  const h = harness([], undefined, true);
  const towerId = 'TWR-01';
  const from = Date.parse('2026-11-10T12:00:00+07:00');
  const period = { firmware: 'legacy-yaw-sensor', coordinateConvention: 'roll-principal-pitch',
    zConvention: 'yaw', aggregation: 'raw', effectiveFrom: from, effectiveThrough: from + 60_000, closeOpenPeriod: false };
  const key = 'SENSOR_TELEMETRY_SOURCE:' + towerId;
  const writeToken = 'tests-source-profile-write-secret-00001';
  h.properties[key] = 'node-folded-pitch-spatial-tilt';
  h.properties.SENSOR_MONITORING_WRITE_SECRET = writeToken;
  const request = { token: 'secret', writeToken, towerId, action: 'write-monitoring', revision: 0, changes: { period } };
  const saved = h.read(request);
  assert.equal(saved.ok, true);
  assert.equal(saved.meta.monitoring.measurementPeriods.find(entry => entry.firmware === period.firmware).zConvention, 'yaw');
  assert.equal(saved.meta.monitoring.measurementPeriods.at(-1).effectiveFrom, period.effectiveThrough + 1);
  assert.equal(h.properties[key], 'node-folded-pitch-spatial-tilt');
  assert.equal(h.read({ ...request, revision: 1 }).errorCode, 'METADATA_OVERLAP');
  assert.deepEqual(h.propertyWrites, ['SENSOR_MEASUREMENT_PERIODS:TWR-01']);
});
