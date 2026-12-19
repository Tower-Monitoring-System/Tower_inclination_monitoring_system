import { MonitoringSettings } from "./monitoringSettings.js?v=20261220.25";
import { GravityTilt } from "./gravityTilt.js?v=20261220.12";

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
          ![structural, "yaw", unknown].includes(zConvention) ||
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
    if (configuration.towerId && configuration.towerId !== towerId) return ambiguous;
    const period = periodAt(configuration.measurementPeriods, towerId, timestamp);
    if (period) return period;
    const boundary = lastPeriodEnd(configuration.measurementPeriods, towerId, timestamp);
    const legacyBaseline = configuration.baseline;
    const baseline = boundary >= 0 && Number.isFinite(legacyBaseline?.effectiveFrom) && legacyBaseline.effectiveFrom <= boundary ? null
      : GravityTilt.baselineAt(legacyBaseline, timestamp, now);
    const xyFrom = Number.isFinite(configuration.coordinateFrom) && configuration.coordinateFrom > boundary ? configuration.coordinateFrom : null;
    const zFrom = Number.isFinite(configuration.spatialTiltFrom) && configuration.spatialTiltFrom > boundary ? configuration.spatialTiltFrom : null;
    const coordinateConvention = baseline ||
      (Number.isFinite(xyFrom) && timestamp >= xyFrom) ? folded : unknown;
    return { baseline, coordinateConvention, effectiveFrom: zFrom,
      zConvention: Number.isFinite(zFrom) ? structural : unknown };
  }

  function referenceScope(periods, towerId, timestamp) {
    const period = periodAt(periods, towerId, timestamp);
    if (period === ambiguous || period?.coordinateConvention === unknown) return null;
    if (period) return JSON.stringify([period.firmware, period.coordinateConvention, period.effectiveFrom]);
    // A settings revision cannot cross even a finished firmware or calibration period.
    return "unprofiled:" + lastPeriodEnd(periods, towerId, timestamp);
  }

  function hasOverlappingPeriods(periods, towerId, timestamp) {
    return periodAt(periods, towerId, timestamp) === ambiguous;
  }

  function lastPeriodEnd(periods, towerId, timestamp) {
    return (periods ?? []).reduce((latest, entry) =>
      entry.towerId === towerId && entry.effectiveThrough !== null && entry.effectiveThrough < timestamp
        ? Math.max(latest, entry.effectiveThrough) : latest, -1);
  }

  function selectedSettings(configuration, timestamp, towerId, now = timestamp) {
    const policy = policyAt({ timestamp }, configuration, now, towerId);
    if (configuration.baselineConfigError) return { policy, baseline: null, inclination: null };
    if (!configuration.settingsRevisions?.length || (configuration.towerId && configuration.towerId !== towerId)) {
      return { policy, baseline: policy.baseline, inclination: configuration.inclination };
    }
    const scope = referenceScope(configuration.measurementPeriods, towerId, timestamp);
    const { reference, limits } = MonitoringSettings.at(configuration.settingsRevisions, timestamp, scope);
    const convention = reference?.coordinateConvention;
    const incompatible = convention && policy.coordinateConvention !== unknown && convention !== policy.coordinateConvention;
    return {
      policy,
      reference,
      baseline: incompatible ? null : reference?.baseline ?? policy.baseline ?? null,
      inclination: limits ?? configuration.inclination
    };
  }

  function evaluate(reading, configuration, now, towerId) {
    if (!GravityTilt.isPlausibleTimestamp(reading?.timestamp, now)) return {};
    const { policy, reference, baseline: selectedBaseline, inclination } =
      selectedSettings(configuration, reading.timestamp, towerId, now);
    // A saved reference carries verified X/Y provenance even after an undated fallback expires.
    const convention = policy.coordinateConvention === unknown && selectedBaseline
      ? reference?.coordinateConvention ?? unknown : policy.coordinateConvention;
    const angles = coordinateReading(reading, convention);
    const baseline = coordinateReading(selectedBaseline, convention);
    const frame = GravityTilt.referenceFrame(baseline);
    const revisions = configuration.settingsRevisions ?? [];
    const knownReference = revisions.some(item => item.baseline) || Boolean(configuration.baseline);
    const scope = referenceScope(configuration.measurementPeriods, towerId, reading.timestamp);
    const scheduled = !frame && (MonitoringSettings.activeReferences(revisions).some(item => item.scope === scope &&
      MonitoringSettings.referenceStart(item) > reading.timestamp) ||
      (Number.isFinite(configuration.baseline?.effectiveFrom) && configuration.baseline.effectiveFrom > reading.timestamp));
    const baselineStatus = configuration.baselineConfigError ? "configuration-error"
      : configuration.metadataUnavailable ? "sync-error"
      : !angles ? "metadata-incompatible"
      : frame ? "available"
      : scheduled ? "before-effective"
      : configuration.baseline && !Number.isFinite(configuration.baseline.effectiveFrom) && !GravityTilt.isFresh(reading.timestamp, now)
        ? "undated"
      : knownReference ? "outside-baseline-period"
      : "not-set";
    const currentVector = GravityTilt.gravity(angles);
    const orientation = GravityTilt.measureVector(currentVector, frame);
    return {
      scope: reference ?? (policy.firmware ? policy : convention === unknown ? ambiguous : baseline),
      orientation,
      currentVector,
      baselineVector: frame?.vertical ?? null,
      baselineFrame: frame,
      baselineStatus,
      referenceKey: baseline ? JSON.stringify([
        scope, reference ? MonitoringSettings.referenceStart(reference) : selectedBaseline.effectiveFrom ?? null,
        baseline.x, baseline.y
      ]) : null,
      assessment: inclination ? GravityTilt.assess(orientation, inclination) : null,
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

  function projectHistoricalReadings(readings, periods, now, defaultTowerId, revisions) {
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
      const reference = revisions?.length
        ? MonitoringSettings.at(revisions, reading.timestamp, referenceScope(periods, towerId, reading.timestamp)).reference
        : null;
      let state = windows.get(towerId);
      if (state?.period !== period || state.reference !== reference || reading.timestamp - state.window.at(-1).timestamp > maximumGapMs ||
          reading.timestamp < state.window.at(-1).timestamp) {
        state = { period, reference, window: [] };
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

  return Object.freeze({ archiveLookbackMs: (windowSize - 1) * maximumGapMs, normalize, evaluate, referenceScope, hasOverlappingPeriods, selectedSettings, archiveRevision, projectHistoricalReadings });
})();
