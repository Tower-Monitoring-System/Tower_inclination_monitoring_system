
import { GravityTilt } from "./gravityTilt.js?v=20261220.1";

const MAXIMUM_GAP_MS = 90 * 60 * 1000;
const WINDOW_SIZE = 3;

export function normalizeHistoryPeriods(value, towerId) {
  if (!Array.isArray(value) || typeof towerId !== "string") return [];
  return value.flatMap(period => {
    const { baseline, effectiveFrom, effectiveThrough, zConvention, aggregation } = period ?? {};
    if (period?.towerId !== towerId || !Number.isSafeInteger(effectiveFrom) || effectiveFrom < 0 ||
        !Number.isSafeInteger(effectiveThrough) || effectiveThrough < effectiveFrom ||
        zConvention !== "structural-tilt" || aggregation !== "three-records" ||
        !GravityTilt.hasAngles(baseline) || !GravityTilt.isAngle(baseline.z) || baseline.z < 0) return [];
    const { x, y, z } = baseline;
    return [{ towerId, effectiveFrom, effectiveThrough, baseline: { x, y, z }, zConvention, aggregation }];
  });
}

function historyPeriodAt(periods, reading) {
  let match = null;
  for (const period of periods) {
    if (period.towerId !== reading.stationId || reading.timestamp < period.effectiveFrom ||
        reading.timestamp > period.effectiveThrough) continue;
    if (match) return null; // Overlapping references cannot establish which calibration produced the sample.
    match = period;
  }
  return match;
}

function wrapDegrees180(value) {
  if (value >= -180 && value < 180) return value;
  return (((value + 180) % 360 + 360) % 360) - 180;
}

function averageWrappedAxis(window, axis, reference) {
  let last = reference;
  let sum = 0;
  for (const reading of window) {
    last += wrapDegrees180(reading[axis] - last);
    sum += last;
  }
  return wrapDegrees180(sum / window.length);
}

export function projectHistoricalReadings(readings, periods, now) {
  if (!periods?.length) return readings;
  const windowsByTower = new Map();
  return [...readings].sort((a, b) => a.timestamp - b.timestamp).map(reading => {
    const period = historyPeriodAt(periods, reading);
    if (!period || !GravityTilt.isPlausibleTimestamp(reading.timestamp, now)) {
      windowsByTower.delete(reading.stationId);
      return reading;
    }

    const z = GravityTilt.structuralTiltAt(reading, period.effectiveFrom, now, period.effectiveThrough);
    if (!GravityTilt.hasAngles(reading) || z === null) {
      windowsByTower.delete(reading.stationId);
      return { ...reading, historyPeriod: period, z: null };
    }
    let state = windowsByTower.get(reading.stationId);
    if (state?.period !== period || reading.timestamp - state.window.at(-1).timestamp > MAXIMUM_GAP_MS) {
      state = { period, window: [] };
      windowsByTower.set(reading.stationId, state);
    }
    const { window } = state;
    window.push(reading);
    if (window.length > WINDOW_SIZE) window.shift();
    return {
      ...reading,
      x: averageWrappedAxis(window, "x", period.baseline.x),
      y: averageWrappedAxis(window, "y", period.baseline.y),
      z: window.reduce((sum, sample) => sum + sample.z, 0) / window.length,
      historyPeriod: period
    };
  });
}
