import { GravityTilt } from "./gravityTilt.js?v=20261220.3";

export const MeasurementPeriods = (() => {
  const maximumGapMs = 90 * 60 * 1000;
  const windowSize = 3;
  const folded = "roll-folded-pitch";
  const principal = "roll-principal-pitch";
  const unknown = "unknown";
  const structural = "structural-tilt";
  const ambiguous = { coordinateConvention: unknown };

  function normalize(value, towerId) {
    if (!Array.isArray(value)) return [];
    return value.flatMap(period => {
      const { firmware, coordinateConvention, zConvention, aggregation,
        effectiveFrom, effectiveThrough, baseline } = period ?? {};
      if (period?.towerId !== towerId || typeof firmware !== "string" || !firmware.trim() ||
          !Number.isSafeInteger(effectiveFrom) || effectiveFrom < 0 ||
          !(effectiveThrough === null ||
            (Number.isSafeInteger(effectiveThrough) && effectiveThrough >= effectiveFrom)) ||
          ![folded, principal, unknown].includes(coordinateConvention) ||
          ![structural, unknown].includes(zConvention) ||
          !["raw", "three-records"].includes(aggregation) ||
          (aggregation === "three-records" && effectiveThrough === null)) return [];

      const verifiedBaseline = coordinateReading(baseline, coordinateConvention)
        ? { x: baseline.x, y: baseline.y,
            ...(zConvention === structural && GravityTilt.isAngle(baseline.z) && baseline.z >= 0 ? { z: baseline.z } : {}) }
        : null;
      return [{ towerId, firmware: firmware.trim(), coordinateConvention, zConvention, aggregation,
        effectiveFrom, effectiveThrough, baseline: verifiedBaseline }];
    });
  }

  function coordinateReading(reading, convention) {
    if (!GravityTilt.hasAngles(reading) || convention === unknown) return null;
    if (convention === principal) return Math.abs(reading.y) <= 90 ? { x: reading.x, y: -reading.y } : null;
    return reading;
  }

  function periodAt(periods, towerId, timestamp) {
    let match = null;
    for (const period of periods ?? []) {
      if (period.towerId !== towerId || timestamp < period.effectiveFrom ||
          (period.effectiveThrough !== null && timestamp > period.effectiveThrough)) continue;
      if (match) return ambiguous; // Overlap cannot establish which firmware or baseline applies.
      match = period;
    }
    return match;
  }

  function policyAt(reading, configuration, now, towerId) {
    const timestamp = reading.timestamp;
    const period = periodAt(configuration.measurementPeriods, towerId, timestamp);
    if (period) return period;

    if (configuration.towerId && configuration.towerId !== towerId) return ambiguous;
    const baseline = GravityTilt.baselineAt(configuration.baseline, timestamp, now);
    const xyFrom = configuration.coordinateFrom ?? configuration.spatialTiltFrom;
    const coordinateConvention = baseline || GravityTilt.isFresh(timestamp, now) ||
      (Number.isFinite(xyFrom) && timestamp >= xyFrom) ? folded : unknown;
    return { baseline, coordinateConvention, effectiveFrom: configuration.spatialTiltFrom,
      zConvention: Number.isFinite(configuration.spatialTiltFrom) ? structural : unknown };
  }

  function evaluate(reading, configuration, now, towerId) {
    if (!GravityTilt.isPlausibleTimestamp(reading?.timestamp, now)) return {};
    const policy = policyAt(reading, configuration, now, towerId);
    const angles = coordinateReading(reading, policy.coordinateConvention);
    const baseline = coordinateReading(policy.baseline, policy.coordinateConvention);
    const frame = GravityTilt.referenceFrame(baseline);
    const currentVector = GravityTilt.gravity(angles);
    const orientation = GravityTilt.measureVector(currentVector, frame);
    return {
      scope: policy.firmware ? policy : policy.coordinateConvention === unknown ? ambiguous : baseline,
      orientation,
      currentVector,
      baselineVector: frame?.vertical ?? null,
      assessment: configuration.inclination ? GravityTilt.assess(orientation, configuration.inclination) : null,
      structuralTiltDegrees: policy.zConvention === structural
        ? GravityTilt.structuralTiltAt(reading, policy.effectiveFrom, now, policy.effectiveThrough) : null
    };
  }

  function wrapDegrees180(value) {
    return value >= -180 && value < 180 ? value : (((value + 180) % 360 + 360) % 360) - 180;
  }

  function averageWrappedAxis(window, axis) {
    let last = window[0][axis];
    let sum = last;
    for (let index = 1; index < window.length; index += 1) {
      last += wrapDegrees180(window[index][axis] - last);
      sum += last;
    }
    return wrapDegrees180(sum / window.length);
  }

  function canReplay(period, now) {
    return period?.aggregation === "three-records" && period.effectiveThrough < now &&
      !GravityTilt.isFresh(period.effectiveThrough, now);
  }

  function archiveRevision(periods, now) {
    return periods?.filter(period => canReplay(period, now)).length ?? 0;
  }

  function projectHistoricalReadings(readings, periods, now, defaultTowerId) {
    if (!archiveRevision(periods, now)) return readings;
    const windows = new Map();
    return readings.map(reading => {
      const towerId = reading.stationId || reading.towerId || defaultTowerId;
      const period = periodAt(periods, towerId, reading.timestamp);
      if (!canReplay(period, now) || !GravityTilt.isPlausibleTimestamp(reading.timestamp, now) ||
          !coordinateReading(reading, period.coordinateConvention)) {
        windows.delete(towerId);
        return reading;
      }
      let state = windows.get(towerId);
      if (state?.period !== period || reading.timestamp - state.window.at(-1).timestamp > maximumGapMs ||
          reading.timestamp < state.window.at(-1).timestamp) {
        state = { period, window: [] };
        windows.set(towerId, state);
      }
      const { window } = state;
      window.push(reading);
      if (window.length > windowSize) window.shift();
      const hasVerifiedZ = period.zConvention === structural &&
        window.every(item => GravityTilt.isAngle(item.z) && item.z >= 0);
      return { ...reading, x: averageWrappedAxis(window, "x"), y: averageWrappedAxis(window, "y"),
        z: hasVerifiedZ ? window.reduce((sum, item) => sum + item.z, 0) / window.length : null,
        averageSampleCount: window.length };
    });
  }

  return Object.freeze({ normalize, evaluate, archiveRevision, projectHistoricalReadings });
})();
