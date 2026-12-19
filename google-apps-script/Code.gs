// BEGIN GENERATED GRAVITY TILT
const GravityTilt = (() => {
  const radiansPerDegree = Math.PI / 180;
  const degreesPerRadian = 180 / Math.PI;
  const directionEpsilon = 1e-12;
  const maximumAgeMs = 90 * 60 * 1000;
  const futureToleranceMs = 60 * 1000;
  const defaults = Object.freeze({
    x: 0.30, y: 0.30, relativeWarning: 0.30, relativeCritical: 0.75
  });

  function isAngle(value) {
    return Number.isFinite(value) && value >= -180 && value <= 180;
  }

  function hasAngles(reading) {
    return isAngle(reading?.x) && isAngle(reading?.y);
  }

  function baselineAt(baseline, sampleTime, now) {
    if (!hasAngles(baseline) || !isPlausibleTimestamp(sampleTime, now)) return null;
    if (Number.isFinite(baseline.effectiveThrough) && sampleTime > baseline.effectiveThrough) return null;
    if (Number.isFinite(baseline.effectiveFrom)) return sampleTime >= baseline.effectiveFrom ? baseline : null;
    // Older deployments provide only today's confirmed setup. Do not associate it with archived data.
    return isFresh(sampleTime, now) ? baseline : null;
  }

  function gravity(reading) {
    if (!hasAngles(reading)) return null;
    const roll = reading.x * radiansPerDegree;
    const pitch = reading.y * radiansPerDegree;
    // The Node pitch convention extends through the inverted hemisphere. Roll supplies the sign of Z.
    const yz = Math.abs(Math.cos(pitch));
    return {
      x: Math.sin(pitch),
      y: Math.sin(roll) * yz,
      z: Math.cos(roll) * yz
    };
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function cross(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x
    };
  }

  function unit(v) {
    const length = Math.hypot(v.x, v.y, v.z);
    return { x: v.x / length, y: v.y / length, z: v.z / length };
  }

  function referenceFrame(baseline) {
    const vertical = gravity(baseline);
    if (!vertical) return null;
    const nodeX = { x: 1, y: 0, z: 0 };
    const nodeY = { x: 0, y: 1, z: 0 };
    // Anchor the chart to projected Node +X. At its pole, use Node +Y to define the plane.
    const normal = cross(vertical, nodeX);
    const x = Math.hypot(normal.x, normal.y, normal.z) > directionEpsilon
      ? unit(cross(normal, vertical))
      : unit(cross(nodeY, vertical));
    return { vertical, x, y: unit(cross(vertical, x)) };
  }

  function measure(reading, frame = null) {
    return measureVector(gravity(reading), frame);
  }

  function measureVector(current, frame = null) {
    if (!current) return null;
    const absoluteTiltDegrees = Math.atan2(Math.hypot(current.x, current.y), current.z) * degreesPerRadian;
    if (!frame) return { absoluteTiltDegrees, relativeTiltDegrees: null, directionRadians: null, components: null };

    const normal = cross(frame.vertical, current);
    const sine = Math.hypot(normal.x, normal.y, normal.z);
    const cosine = dot(frame.vertical, current);
    const relativeTiltDegrees = Math.atan2(sine, cosine) * degreesPerRadian;
    if (sine <= directionEpsilon) {
      // Collinear vectors have no direction in the reference plane.
      const components = cosine > 0 ? { x: 0, y: 0 } : null;
      return { absoluteTiltDegrees, relativeTiltDegrees, directionRadians: null, components };
    }

    const alongX = dot(current, frame.x);
    const alongY = dot(current, frame.y);
    const planarLength = Math.hypot(alongX, alongY);
    const directionRadians = Math.atan2(alongY, alongX);
    // Keep the threshold names tied to the telemetry fields: Roll (X) tips toward +Y,
    // Pitch (Y) tips toward +X. Resolve the angular displacement in that frame.
    const components = {
      x: relativeTiltDegrees * (alongY / planarLength),
      y: relativeTiltDegrees * (alongX / planarLength)
    };
    return { absoluteTiltDegrees, relativeTiltDegrees, directionRadians, components };
  }

  function level(value, warning, critical) {
    // Inclusive boundaries tolerate floating-point error in vector reconstruction.
    if (critical !== null && value >= critical - 1e-12) return "critical";
    return value >= warning - 1e-12 ? "warning" : "normal";
  }

  function assess(measurement, thresholds = defaults) {
    if (!Number.isFinite(measurement?.relativeTiltDegrees)) return null;
    const { components, relativeTiltDegrees } = measurement;
    const { x, y, relativeWarning, relativeCritical } = thresholds;
    const candidates = [
      ["x", Math.abs(components?.x), x, null],
      ["y", Math.abs(components?.y), y, null],
      ["relative", relativeTiltDegrees, relativeWarning, relativeCritical]
    ];
    const levels = {};
    let highest = null;
    let priority = -1;
    for (const [axis, value, threshold, criticalThreshold] of candidates) {
      if (!Number.isFinite(value)) {
        levels[axis] = "unavailable";
        continue;
      }
      // Per-axis limits are Warning only. Critical is decided by the relative vector angle.
      const severity = level(value, threshold, criticalThreshold);
      const rank = severity === "critical" ? 2 : severity === "warning" ? 1 : 0;
      const ratio = value / (rank === 2 ? criticalThreshold : threshold);
      levels[axis] = severity;
      if (rank > priority || (rank === priority && ratio > highest.ratio + 1e-12)) {
        highest = { axis, value, threshold, criticalThreshold, level: severity, ratio };
        priority = rank;
      }
    }
    return { ...highest, components, levels };
  }

  function freshThrough(timestamp) {
    return timestamp + maximumAgeMs;
  }

  function isFresh(timestamp, now) {
    return isPlausibleTimestamp(timestamp, now) && now <= freshThrough(timestamp);
  }

  function plausibleThrough(now) {
    return now + futureToleranceMs;
  }

  function isPlausibleTimestamp(timestamp, now) {
    return Number.isFinite(timestamp) && timestamp >= 0 && timestamp <= plausibleThrough(now);
  }

  function structuralTiltAt(reading, effectiveFrom, now = Date.now(), effectiveThrough = null) {
    if (!isAngle(reading?.z) || reading.z < 0 || !isPlausibleTimestamp(reading.timestamp, now)) return null;
    if (Number.isFinite(effectiveThrough) && reading.timestamp > effectiveThrough) return null;
    const known = Number.isFinite(effectiveFrom) && reading.timestamp >= effectiveFrom;
    return known ? reading.z : null;
  }

  function timestamp(date, time) {
    // Master writes Vietnam civil time, independent of the viewer's time zone.
    return Date.parse(date + "T" + time + "+07:00");
  }

  return Object.freeze({ defaults, hasAngles, isAngle, gravity, baselineAt, structuralTiltAt, referenceFrame, measure, measureVector, assess, isFresh, freshThrough, isPlausibleTimestamp, plausibleThrough, timestamp });
})();
// END GENERATED GRAVITY TILT

// BEGIN GENERATED MEASUREMENT METADATA
const MeasurementPeriods = (() => {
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
// END GENERATED MEASUREMENT METADATA

// BEGIN GENERATED MEASUREMENT PERIODS
const DEFAULT_MEASUREMENT_PERIODS = [
  {
    "towerId": "TWR-01",
    "firmware": "field-build-unversioned",
    "coordinateConvention": "roll-folded-pitch",
    "zConvention": "structural-tilt",
    "aggregation": "three-records",
    "effectiveFrom": "2026-09-08T14:03:33+07:00",
    "effectiveThrough": "2026-09-11T08:03:34+07:00",
    "baseline": {
      "x": 0.08,
      "y": 0.14,
      "z": 0.16
    }
  }
];
// END GENERATED MEASUREMENT PERIODS

// BEGIN GENERATED MONITORING SETTINGS
const MonitoringSettings = (() => {
  const compatibleNode = Object.freeze({
    firmware: "node-folded-pitch-spatial-tilt",
    coordinateConvention: "roll-folded-pitch",
    zConvention: "structural-tilt",
    aggregation: "raw"
  });
  const valid = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;

  function baseline(value) {
    if (!valid(value?.x, -180, 180) || !valid(value?.y, -180, 180) ||
        (value.z != null && !valid(value.z, 0, 180))) return null;
    return { x: value.x, y: value.y, ...(value.z == null ? {} : { z: value.z }) };
  }

  function inclination(value) {
    if (!valid(value?.x, 0.1, 90) || !valid(value?.y, 0.1, 90) ||
        !valid(value?.relativeWarning, 0.1, 180) || !valid(value?.relativeCritical, 0.1, 180) ||
        value.relativeCritical <= value.relativeWarning) return null;
    return { x: value.x, y: value.y, relativeWarning: value.relativeWarning, relativeCritical: value.relativeCritical };
  }

  function changes(input) {
    if (!input || typeof input !== "object") return null;
    const reference = input.baseline === undefined ? undefined : baseline(input.baseline);
    const limits = input.inclination === undefined ? undefined : inclination(input.inclination);
    if (reference === null || limits === null || (!reference && !limits)) return null;
    const baselineEffectiveFrom = input.baselineEffectiveFrom;
    if (baselineEffectiveFrom !== undefined && (!reference || !Number.isSafeInteger(baselineEffectiveFrom) ||
        baselineEffectiveFrom < 0 || baselineEffectiveFrom % 1000 !== 0)) return null;
    return { ...(reference ? { baseline: reference } : {}), ...(limits ? { inclination: limits } : {}),
      ...(baselineEffectiveFrom === undefined ? {} : { baselineEffectiveFrom }) };
  }

  function referenceStart(change) {
    return change.baselineEffectiveFrom ?? change.effectiveFrom;
  }

  function activeReferences(revisions) {
    const references = [];
    let superseded;
    // Each correction or deletion skips one earlier occurrence of that start in the same period.
    for (let index = (revisions?.length ?? 0) - 1; index >= 0; index -= 1) {
      const change = revisions[index];
      if (change.baseline && !superseded?.delete(JSON.stringify([change.scope, referenceStart(change)]))) references.push(change);
      const replaced = change.baselineRemovedFrom ?? change.baselineCorrectionOf;
      if (replaced !== undefined) {
        if (!superseded) superseded = new Set();
        superseded.add(JSON.stringify([change.scope, replaced]));
      }
    }
    return references;
  }

  function parseScope(scope) {
    if (typeof scope !== "string" || scope.length > 512) return null;
    if (/^unprofiled:(?:-1|[0-9]+)$/.test(scope)) return [];
    try {
      const key = JSON.parse(scope);
      if (Array.isArray(key) && key.length === 3 && typeof key[0] === "string" && key[0].trim() &&
          ["roll-folded-pitch", "roll-principal-pitch"].includes(key[1]) &&
          Number.isSafeInteger(key[2]) && key[2] >= 0) return key;
    } catch {
      return null;
    }
    return null;
  }

  function binding(change, towerId, key) {
    if (!Object.hasOwn(change, "towerId") && !Object.hasOwn(change, "coordinateConvention") &&
        !Object.hasOwn(change, "measurementPeriod")) return {};
    const { coordinateConvention, measurementPeriod } = change;
    if (change.towerId !== towerId || !["roll-folded-pitch", "roll-principal-pitch"].includes(coordinateConvention) ||
        (coordinateConvention === "roll-principal-pitch" && Math.abs(change.baseline.y) > 90)) return null;
    if (!key.length) return measurementPeriod === null ? { towerId, coordinateConvention, measurementPeriod: null } : null;
    if (measurementPeriod?.firmware !== key[0] || coordinateConvention !== key[1] ||
        measurementPeriod?.effectiveFrom !== key[2] || referenceStart(change) < key[2]) return null;
    const end = measurementPeriod.effectiveThrough;
    if (end !== null && (!Number.isSafeInteger(end) || end < referenceStart(change))) return null;
    return { towerId, coordinateConvention, measurementPeriod: {
      firmware: key[0], effectiveFrom: key[2], effectiveThrough: end
    } };
  }

  function revisions(value, towerId) {
    if (!Array.isArray(value)) return null;
    const result = [];
    let previous = -1;
    for (const change of value) {
      if (!Number.isSafeInteger(change?.effectiveFrom) || change.effectiveFrom < 0 || change.effectiveFrom < previous) return null;
      if (Object.hasOwn(change, "baselineRemovedFrom")) {
        const { effectiveFrom, scope, baselineRemovedFrom } = change;
        if (!Number.isSafeInteger(baselineRemovedFrom) || baselineRemovedFrom < 0 || baselineRemovedFrom > effectiveFrom ||
            change.towerId !== towerId || !parseScope(scope)?.length ||
            Object.keys(change).some(key => !["effectiveFrom", "scope", "towerId", "baselineRemovedFrom"].includes(key))) return null;
        const targets = activeReferences(result).filter(item => item.scope === scope && referenceStart(item) === baselineRemovedFrom);
        if (targets.length !== 1 || !targets[0].measurementPeriod) return null;
        previous = effectiveFrom;
        result.push({ effectiveFrom, scope, towerId, baselineRemovedFrom });
        continue;
      }
      const edits = changes(change);
      if (!edits || referenceStart(change) > change.effectiveFrom) return null;
      let reference = {};
      if (edits.baseline) {
        const key = parseScope(change.scope);
        if (!key || (key.length && (referenceStart(change) < key[2] ||
            (key[1] === "roll-principal-pitch" && Math.abs(edits.baseline.y) > 90)))) return null;
        const savedBinding = binding(change, towerId, key);
        if (!savedBinding) return null;
        const correction = change.baselineCorrectionOf;
        if (correction !== undefined) {
          const existing = activeReferences(result).filter(item => item.scope === change.scope);
          const targets = existing.filter(item => referenceStart(item) === correction);
          if (!savedBinding.measurementPeriod || targets.length !== 1 || !targets[0].measurementPeriod || !Number.isSafeInteger(correction) ||
              edits.baselineEffectiveFrom === undefined ||
              existing.some(item => referenceStart(item) === edits.baselineEffectiveFrom) ||
              JSON.stringify(targets[0].baseline) !== JSON.stringify(edits.baseline)) return null;
        }
        if (Object.hasOwn(change, "automaticPeriod") &&
            (change.automaticPeriod !== true || edits.baseline.z === undefined ||
             savedBinding.measurementPeriod?.firmware !== compatibleNode.firmware ||
             savedBinding.measurementPeriod?.effectiveFrom !== change.effectiveFrom ||
             savedBinding.coordinateConvention !== compatibleNode.coordinateConvention)) return null;
        reference = { scope: change.scope, ...savedBinding,
          ...(correction === undefined ? {} : { baselineCorrectionOf: correction }),
          ...(change.automaticPeriod ? { automaticPeriod: true } : {}) };
      } else if (["scope", "towerId", "coordinateConvention", "measurementPeriod", "automaticPeriod", "baselineCorrectionOf"]
        .some(field => Object.hasOwn(change, field))) {
        return null;
      }
      previous = change.effectiveFrom;
      result.push({ effectiveFrom: previous, ...edits, ...reference });
    }
    return result;
  }

  function at(revisions, timestamp, scope) {
    let reference;
    let limits;
    for (const change of activeReferences(revisions)) {
      const start = referenceStart(change);
      if (change.scope === scope && start <= timestamp && (!reference || start > referenceStart(reference)) &&
          !(Number.isFinite(change.measurementPeriod?.effectiveThrough) && change.measurementPeriod.effectiveThrough < timestamp)) {
        reference = change;
      }
    }
    for (let index = (revisions?.length ?? 0) - 1; index >= 0; index -= 1) {
      const change = revisions[index];
      if (change.inclination && change.effectiveFrom <= timestamp) {
        limits = change.inclination;
        break;
      }
    }
    return { reference, limits };
  }


  function periodChange(input) {
    const firmware = typeof input?.firmware === "string" ? input.firmware.trim() : "";
    const { coordinateConvention, zConvention, aggregation, effectiveFrom, effectiveThrough, closeOpenPeriod } = input ?? {};
    if (!firmware || firmware.length > 80 || /[\u0000-\u001f\u007f]/.test(firmware) ||
        !["roll-folded-pitch", "roll-principal-pitch", "unknown"].includes(coordinateConvention) ||
        !["structural-tilt", "yaw", "unknown"].includes(zConvention) ||
        !["raw", "three-records"].includes(aggregation) ||
        !Number.isSafeInteger(effectiveFrom) || effectiveFrom < 0 || effectiveFrom % 1000 !== 0 ||
        !(effectiveThrough === null || (Number.isSafeInteger(effectiveThrough) &&
          effectiveThrough >= effectiveFrom && effectiveThrough % 1000 === 0)) ||
        (aggregation === "three-records" && (effectiveThrough === null || coordinateConvention === "unknown")) ||
        typeof closeOpenPeriod !== "boolean") return null;
    return { firmware, coordinateConvention, zConvention, aggregation, effectiveFrom, effectiveThrough, closeOpenPeriod };
  }

  function writeChanges(input) {
    if (input && Object.hasOwn(input, "removeBaselineFrom")) {
      const from = input.removeBaselineFrom;
      return Object.keys(input).length === 1 && Number.isSafeInteger(from) && from >= 0
        ? { removeBaselineFrom: from } : null;
    }
    if (!input || !Object.hasOwn(input, "period")) {
      const edits = changes(input);
      if (!edits || input.historicalBaseline === undefined) return edits;
      const { confirmed, corrects } = input.historicalBaseline ?? {};
      if (edits.baselineEffectiveFrom === undefined || confirmed !== true ||
          (corrects !== undefined && (!Number.isSafeInteger(corrects) || corrects < 0))) return null;
      return { ...edits, historicalBaseline: { confirmed, ...(corrects === undefined ? {} : { corrects }) } };
    }
    if (["baseline", "baselineEffectiveFrom", "inclination", "historicalBaseline"].some(key => Object.hasOwn(input, key))) return null;
    const period = periodChange(input.period);
    return period ? { period } : null;
  }

  function metadataEditor(value) {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0 || typeof value.writeEnabled !== "boolean") return null;
    return { revision: value.revision, writeEnabled: value.writeEnabled, invalid: value.invalid === true };
  }

  function writeRevision(monitoring, edits) {
    return edits?.period ? monitoring?.metadataEditor?.revision : monitoring?.settings?.revision;
  }

  function editor(value) {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0 || typeof value.writeEnabled !== "boolean") return null;
    return { revision: value.revision, writeEnabled: value.writeEnabled,
      baseline: baseline(value.baseline), inclination: inclination(value.inclination),
      ...(Number.isSafeInteger(value.baselineEffectiveFrom) && value.baselineEffectiveFrom >= 0
        ? { baselineEffectiveFrom: value.baselineEffectiveFrom } : {}),
      ...(typeof value.baselineBlocker === "string" && value.baselineBlocker.length <= 220
        ? { baselineBlocker: value.baselineBlocker } : {}),
      ...(Array.isArray(value.baselineHistory) ? { baselineHistory: value.baselineHistory.flatMap(item => {
        const angles = baseline(item?.baseline);
        return angles && Number.isSafeInteger(item.from) && item.from >= 0 &&
          typeof item.firmware === "string" && item.firmware.length <= 80
          ? [{ from: item.from, firmware: item.firmware, baseline: angles }] : [];
      }) } : {}) };
  }

  return Object.freeze({ compatibleNode, baseline, inclination, changes, revisions, referenceStart, activeReferences, at, editor, periodChange, writeChanges, metadataEditor, writeRevision });
})();
// END GENERATED MONITORING SETTINGS

var REQUIRED_HEADERS = Object.freeze(["Date", "Time", "X", "Y", "Z", "Battery"]);
var MAXIMUM_ROWS = 20000;
var SENSOR_READ_CHUNK_ROWS = 20000;
var TELEMETRY_ACTION = "appendTelemetry";
var TELEMETRY_BATCH_ACTION = "appendTelemetryBatch";
var TELEMETRY_BATCH_MIN_RECORDS = 3;
var TELEMETRY_BATCH_MAX_RECORDS = 32;
var TELEMETRY_TOWER_ID = "TWR-01";
var TELEMETRY_NODE_ID = 1;
var DEDUP_SHEET_NAME = "__TELEMETRY_DEDUP";
var DEDUP_HEADERS = Object.freeze(["Key", "Status", "TargetRow", "Fingerprint", "CreatedAt"]);
// Fire-and-Forget co the tao nhieu Web App execution cung luc. Cho lock du lau
// de request khong bi mat chi vi Master khong doc response BUSY.
var TELEMETRY_LOCK_TIMEOUT_MS = 120000;
var MONITORING_SETTINGS_LOCK_TIMEOUT_MS = 8000;
var TELEMETRY_SERVICE_VERSION = "tower-telemetry-v10-source-profile";

var EMAILJS_API_URL = "https://api.emailjs.com/api/v1.0/email/send";
var EMAIL_ALERT_ENABLED_PROPERTY = "EMAIL_ALERT_ENABLED";
var EMAILJS_SERVICE_ID_PROPERTY = "EMAILJS_SERVICE_ID";
var EMAILJS_TEMPLATE_ID_PROPERTY = "EMAILJS_TEMPLATE_ID";
var EMAILJS_PUBLIC_KEY_PROPERTY = "EMAILJS_PUBLIC_KEY";
var EMAILJS_PRIVATE_KEY_PROPERTY = "EMAILJS_PRIVATE_KEY";
var EMAIL_ALERT_TO_PROPERTY = "ALERT_EMAIL_TO";
var ALERT_EMAIL_RECHECK_MINUTES_PROPERTY = "ALERT_EMAIL_RECHECK_MINUTES";

var ALERT_INITIAL_X_PROPERTY = "ALERT_INITIAL_X";
var ALERT_INITIAL_Y_PROPERTY = "ALERT_INITIAL_Y";
var ALERT_INITIAL_Z_PROPERTY = "ALERT_INITIAL_Z";
var ALERT_BASELINE_EFFECTIVE_FROM_PROPERTY = "ALERT_BASELINE_EFFECTIVE_FROM";
var SENSOR_SPATIAL_TILT_FROM_PROPERTY = "SENSOR_SPATIAL_TILT_FROM";
var SENSOR_COORDINATE_FROM_PROPERTY = "SENSOR_COORDINATE_FROM";
var SENSOR_MEASUREMENT_PERIODS_PROPERTY = "SENSOR_MEASUREMENT_PERIODS";
var ALERT_BASELINE_CONFIRMED_PROPERTY = "ALERT_BASELINE_CONFIRMED";
var ALERT_TILT_X_PROPERTY = "ALERT_TILT_X";
var ALERT_TILT_Y_PROPERTY = "ALERT_TILT_Y";
var ALERT_RELATIVE_WARNING_PROPERTY = "ALERT_RELATIVE_TILT_WARNING";
var ALERT_RELATIVE_CRITICAL_PROPERTY = "ALERT_RELATIVE_TILT_CRITICAL";
var ALERT_BATTERY_WARNING_PROPERTY = "ALERT_BATTERY_WARNING";
var ALERT_BATTERY_CRITICAL_PROPERTY = "ALERT_BATTERY_CRITICAL";

var ALERT_ENGINE_STATE_PROPERTY = "TOWER_ALERT_ENGINE_STATE_V1";
var ALERT_EMAIL_QUEUE_PROPERTY = "TOWER_ALERT_EMAIL_QUEUE_V1";

var ALERT_RECENT_MESSAGE_ID_LIMIT = 96;
var ALERT_EMAIL_QUEUE_LIMIT = 2;
var ALERT_EMAIL_SEND_LEASE_MS = 60 * 1000;
var ALERT_EMAIL_DEFAULT_RECHECK_MINUTES = 60;
var ALERT_EMAIL_RETRY_BASE_MS = 60 * 1000;
var ALERT_EMAIL_RETRY_MAX_MS = 15 * 60 * 1000;
var ALERT_EMAIL_FETCH_TIMEOUT_SECONDS = 15;

// Mo URL /exec bang trinh duyet de kiem tra dung deployment va cau hinh.
// Khong tra ve shared secret hay Spreadsheet ID.
function doGet() {
  var status = {
    ok: false,
    service: TELEMETRY_SERVICE_VERSION,
    towerId: TELEMETRY_TOWER_ID,
    nodeId: TELEMETRY_NODE_ID,
    secretConfigured: false,
    sheetConfigured: false,
    towerSheetFound: false,
    headersValid: false,
    emailAlertsEnabled: false,
    emailJsConfigured: false
  };

  try {
    var properties = PropertiesService.getScriptProperties();
    var expectedToken = properties.getProperty("SENSOR_DATA_SHARED_SECRET");
    var sheetId = properties.getProperty("SENSOR_SHEET_ID");
    status.secretConfigured = Boolean(expectedToken);
    status.sheetConfigured = Boolean(sheetId);
    var emailConfig = getEmailAlertConfig_(properties);
    status.emailAlertsEnabled = emailConfig.enabled;
    status.emailJsConfigured = emailConfig.configured;
    status.emailRecheckMinutes = emailConfig.recheckMinutes;

    if (sheetId) {
      var spreadsheet = SpreadsheetApp.openById(sheetId);
      var sheet = spreadsheet.getSheetByName(TELEMETRY_TOWER_ID);
      status.towerSheetFound = Boolean(sheet);
      status.headersValid = Boolean(sheet && hasFixedTelemetryHeaders_(sheet));
    }
    status.ok = status.secretConfigured && status.sheetConfigured &&
      status.towerSheetFound && status.headersValid;
    return jsonResponse_(status);
  } catch (error) {
    status.errorCode = "HEALTH_CHECK_FAILED";
    status.error = String(error && error.message ? error.message : error);
    return jsonResponse_(status);
  }
}

// Chay mot lan trong Apps Script editor sau khi da dat Script Property
// SENSOR_DATA_SHARED_SECRET. Neu script duoc bind voi Sheet, ham tu luu ID;
// neu la standalone script, dat SENSOR_SHEET_ID truoc khi chay.
function setupTelemetryService() {
  var properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty("SENSOR_DATA_SHARED_SECRET")) {
    throw new Error("Set Script Property SENSOR_DATA_SHARED_SECRET first.");
  }

  var sheetId = properties.getProperty("SENSOR_SHEET_ID");
  var spreadsheet = sheetId
    ? SpreadsheetApp.openById(sheetId)
    : SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error("Set Script Property SENSOR_SHEET_ID for a standalone script.");
  }

  properties.setProperty("SENSOR_SHEET_ID", spreadsheet.getId());
  properties.setProperty("SENSOR_SHEET_NAME", TELEMETRY_TOWER_ID);
  var sheet = spreadsheet.getSheetByName(TELEMETRY_TOWER_ID);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(TELEMETRY_TOWER_ID);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, REQUIRED_HEADERS.length)
      .setValues([REQUIRED_HEADERS.slice()]);
    sheet.setFrozenRows(1);
  } else if (!hasFixedTelemetryHeaders_(sheet)) {
    throw new Error("TWR-01 columns A:F must be Date, Time, X, Y, Z, Battery.");
  }
  getOrCreateDedupSheet_(spreadsheet);

  var result = {
    ok: true,
    service: TELEMETRY_SERVICE_VERSION,
    towerId: TELEMETRY_TOWER_ID,
    nodeId: TELEMETRY_NODE_ID
  };
  console.log(JSON.stringify(result));
  return result;
}

function doPost(event) {
  try {
    var properties = PropertiesService.getScriptProperties();
    var expectedToken = properties.getProperty("SENSOR_DATA_SHARED_SECRET");
    var sheetId = properties.getProperty("SENSOR_SHEET_ID");
    var fallbackSheetName = properties.getProperty("SENSOR_SHEET_NAME") || "";

    if (!expectedToken || !sheetId) {
      return jsonResponse_({
        ok: false,
        errorCode: "CONFIG_NOT_SET",
        error: "Service is not configured."
      });
    }

    var request = parseRequest_(event);
    if (!request || !safeEqual_(request.token, expectedToken)) {
      return jsonResponse_({
        ok: false,
        errorCode: "UNAUTHORIZED",
        error: "Unauthorized request."
      });
    }

    if (request.action === TELEMETRY_ACTION) {
      return appendTelemetry_(request, sheetId);
    }
    if (request.action === TELEMETRY_BATCH_ACTION) {
      return appendTelemetryBatch_(request, sheetId);
    }

    var writeMonitoring = request.action === "write-monitoring";
    if (writeMonitoring && !safeEqual_(request.writeToken, monitoringWriteSecret_(properties))) {
      return monitoringWriteError_("UNAUTHORIZED", "Settings write access is unavailable.");
    }

    var requestedTower = resolveRequestedTower_(request);
    if (writeMonitoring && !requestedTower.provided) {
      return monitoringWriteError_("INVALID_TOWER_ID", "Select a tower.");
    }
    if (!requestedTower.valid) {
      return jsonResponse_({
        ok: false,
        errorCode: "INVALID_TOWER_ID",
        error: requestedTower.error
      });
    }

    var range = request.range;
    if (range !== undefined && (writeMonitoring || !requestedTower.provided || !range ||
        !Number.isSafeInteger(range.from) || range.from < 0 ||
        !Number.isSafeInteger(range.before) || range.before <= range.from || range.before > 8.64e15)) {
      return monitoringWriteError_("INVALID_HISTORY_RANGE", "Select a valid tower and history interval.");
    }
    var rangeMeta = range ? { range: { from: range.from, before: range.before } } : {};

    var spreadsheet = SpreadsheetApp.openById(sheetId);
    var sheet = requestedTower.provided
      ? spreadsheet.getSheetByName(requestedTower.value)
      : fallbackSheetName
        ? spreadsheet.getSheetByName(fallbackSheetName)
        : spreadsheet.getSheets()[0];
    if (!sheet) {
      return requestedTower.provided
        ? jsonResponse_({
            ok: false,
            errorCode: "SHEET_NOT_FOUND",
            error: "No Google Sheet found for Tower " + requestedTower.value + "."
          })
        : jsonResponse_({ ok: false, errorCode: "SHEET_UNAVAILABLE", error: "Sensor sheet is unavailable." });
    }

    var resolvedTowerId = sheet.getName();
    if (requestedTower.provided && requestedTower.value !== resolvedTowerId) {
      return monitoringWriteError_("INVALID_TOWER_ID", "Tower ID must exactly match the Google Sheet tab name.");
    }
    var monitoring = getInclinationConfig_(snapshotScriptProperties_(properties), resolvedTowerId);
    var lastRow = sheet.getLastRow();
    var lastColumn = sheet.getLastColumn();
    if (lastRow < 1 || lastColumn < 1) {
      if (writeMonitoring) return monitoringWriteError_("INVALID_SETTINGS", "The tower sheet needs the telemetry headers.");
      return jsonResponse_({
        ok: true,
        data: [],
        meta: { received: 0, accepted: 0, rejected: 0, truncated: false, towerId: resolvedTowerId, monitoring: monitoring, ...rangeMeta }
      });
    }

    var indexes = resolveHeaderIndexes_(sheet.getRange(1, 1, 1, lastColumn).getValues()[0]);
    if (!indexes) {
      return jsonResponse_({
        ok: false,
        errorCode: "INVALID_SHEET_HEADERS",
        error: "Required sensor columns are missing in Google Sheet " + resolvedTowerId + "."
      });
    }

    if (writeMonitoring) return writeMonitoringSettings_(request, properties, resolvedTowerId);
    var timeZone = "Asia/Ho_Chi_Minh";
    var snapshot = loadLatestSensorRows_(sheet, lastRow, indexes, timeZone, range);

    return jsonResponse_({
      ok: true,
      data: snapshot.data,
      meta: {
        received: snapshot.validRows + snapshot.rejected,
        accepted: snapshot.data.length,
        rejected: snapshot.rejected,
        omitted: snapshot.validRows - snapshot.data.length,
        truncated: snapshot.truncated,
        towerId: resolvedTowerId,
        ...rangeMeta,
        monitoring: monitoring
      }
    });
  } catch (error) {
    console.error(error && error.stack ? error.stack : error);
    return jsonResponse_({
      ok: false,
      errorCode: "INTERNAL_ERROR",
      error: "Sensor data is temporarily unavailable."
    });
  }
}

function loadLatestSensorRows_(sheet, lastRow, indexes, timeZone, range) {
  var now = Date.now();
  var columns = REQUIRED_HEADERS.map(function (header) { return indexes[header]; });
  var firstColumn = Math.min.apply(null, columns);
  var lastColumn = Math.max.apply(null, columns);
  var readIndexes = {};
  REQUIRED_HEADERS.forEach(function (header) { readIndexes[header] = indexes[header] - firstColumn; });
  var newest = new Map();
  // A min heap holds only the newest MAXIMUM_ROWS timestamps. Scanning all
  // chunks handles reused blanks/imports without retaining the whole Sheet.
  var timestamps = [];
  var validRows = 0;
  var rejected = 0;
  var truncated = false;
  for (var startRow = 2; startRow <= lastRow; startRow += SENSOR_READ_CHUNK_ROWS) {
    var rowCount = Math.min(SENSOR_READ_CHUNK_ROWS, lastRow - startRow + 1);
    var values = sheet.getRange(startRow, firstColumn + 1, rowCount, lastColumn - firstColumn + 1).getValues();
    for (var rowIndex = 0; rowIndex < values.length; rowIndex += 1) {
      if (isBlankRow_(values[rowIndex], readIndexes)) continue;
      var normalized = normalizeRow_(values[rowIndex], readIndexes, timeZone);
      if (!normalized) {
        rejected += 1;
        continue;
      }
      var measured = GravityTilt.timestamp(normalized.Date, normalized.Time);
      if (!GravityTilt.isPlausibleTimestamp(measured, now) ||
          (range && (measured < range.from || measured >= range.before))) continue;
      validRows += 1;
      var timestamp = normalized.Date + " " + normalized.Time;
      if (newest.has(timestamp)) {
        // Match browser/reminder behavior: the last valid physical duplicate wins.
        newest.set(timestamp, normalized);
      } else if (timestamps.length < MAXIMUM_ROWS) {
        newest.set(timestamp, normalized);
        var position = timestamps.length;
        timestamps.push(timestamp);
        while (position > 0) {
          var parent = Math.floor((position - 1) / 2);
          if (timestamps[parent] <= timestamp) break;
          timestamps[position] = timestamps[parent];
          position = parent;
        }
        timestamps[position] = timestamp;
      } else if (timestamp > timestamps[0]) {
        truncated = true;
        newest.delete(timestamps[0]);
        newest.set(timestamp, normalized);
        var position = 0;
        while (position * 2 + 1 < timestamps.length) {
          var child = position * 2 + 1;
          if (child + 1 < timestamps.length && timestamps[child + 1] < timestamps[child]) child += 1;
          if (timestamp <= timestamps[child]) break;
          timestamps[position] = timestamps[child];
          position = child;
        }
        timestamps[position] = timestamp;
      } else {
        // The timestamp is absent from the retained set and the set is full.
        // Duplicate replacements above never imply missing history.
        truncated = true;
      }
    }
  }
  return {
    data: timestamps.sort().map(function (timestamp) { return newest.get(timestamp); }),
    validRows: validRows,
    rejected: rejected,
    truncated: truncated
  };
}

function appendTelemetry_(request, sheetId) {
  var validation = validateTelemetryRequest_(request);
  if (!validation.valid) {
    return telemetryErrorResponse_(
      validation.errorCode,
      validation.error,
      request
    );
  }

  // Mo va kiem tra Sheet truoc khi lay lock de rut ngan critical section.
  var spreadsheet = SpreadsheetApp.openById(sheetId);
  var sheet = spreadsheet.getSheetByName(TELEMETRY_TOWER_ID);
  if (!sheet) {
    return telemetryErrorResponse_(
      "SHEET_NOT_FOUND",
      "Google Sheet TWR-01 was not found.",
      validation.telemetry
    );
  }

  if (!hasFixedTelemetryHeaders_(sheet)) {
    return telemetryErrorResponse_(
      "INVALID_SHEET_HEADERS",
      "TWR-01 columns A:F must be Date, Time, X, Y, Z, Battery.",
      validation.telemetry
    );
  }

  var timeZone = spreadsheet.getSpreadsheetTimeZone() ||
    Session.getScriptTimeZone() || "Asia/Ho_Chi_Minh";
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(TELEMETRY_LOCK_TIMEOUT_MS)) {
    return telemetryErrorResponse_(
      "LOCK_TIMEOUT",
      "Telemetry service could not acquire the write lock.",
      validation.telemetry
    );
  }

  var response;
  try {
    var dedupSheet = getOrCreateDedupSheet_(spreadsheet);
    response = appendTelemetryIdempotently_(
      sheet,
      dedupSheet,
      validation.telemetry,
      timeZone
    );

    // Alert evaluation is local/persistent only: no external HTTP call while
    // the telemetry ScriptLock is held. Duplicate Message IDs are filtered by
    // the alert engine so they cannot duplicate a state transition.
    if (textOutputIsOk_(response)) {
      try {
        processTelemetryForEmailAlerts_(validation.telemetry);
      } catch (alertError) {
        console.error("[ALERT][PROCESS] " +
          String(alertError && alertError.stack ? alertError.stack : alertError));
      }
    }
  } finally {
    lock.releaseLock();
  }

  // EmailJS is called after releasing the telemetry lock so a slow mail
  // provider cannot block LoRa -> Apps Script telemetry writes.
  try {
    deliverNextPendingEmailAlert_();
  } catch (emailError) {
    console.error("[ALERT][EMAIL] " +
      String(emailError && emailError.stack ? emailError.stack : emailError));
  }
  return response;
}

function appendTelemetryBatch_(request, sheetId) {
  var validation = validateTelemetryBatchRequest_(request);
  if (!validation.valid) {
    return telemetryErrorResponse_(
      validation.errorCode,
      validation.error,
      validation.context || request
    );
  }

  // Spreadsheet, telemetry sheet and dedup sheet are each opened once. The
  // one ScriptLock below covers the complete two-phase batch transaction.
  var spreadsheet = SpreadsheetApp.openById(sheetId);
  var sheet = spreadsheet.getSheetByName(TELEMETRY_TOWER_ID);
  if (!sheet) {
    return telemetryErrorResponse_(
      "SHEET_NOT_FOUND",
      "Google Sheet TWR-01 was not found.",
      validation.telemetry[0]
    );
  }
  if (!hasFixedTelemetryHeaders_(sheet)) {
    return telemetryErrorResponse_(
      "INVALID_SHEET_HEADERS",
      "TWR-01 columns A:F must be Date, Time, X, Y, Z, Battery.",
      validation.telemetry[0]
    );
  }

  var timeZone = spreadsheet.getSpreadsheetTimeZone() ||
    Session.getScriptTimeZone() || "Asia/Ho_Chi_Minh";
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(TELEMETRY_LOCK_TIMEOUT_MS)) {
    return telemetryErrorResponse_(
      "LOCK_TIMEOUT",
      "Telemetry service could not acquire the batch write lock.",
      validation.telemetry[0]
    );
  }

  var response;
  try {
    var dedupSheet = getOrCreateDedupSheet_(spreadsheet);
    response = appendTelemetryBatchIdempotently_(
      sheet,
      dedupSheet,
      validation.telemetry,
      timeZone
    );

    if (textOutputIsOk_(response)) {
      try {
        processTelemetryBatchForEmailAlerts_(validation.telemetry);
      } catch (alertError) {
        console.error("[ALERT][PROCESS][BATCH] " +
          String(alertError && alertError.stack ? alertError.stack : alertError));
      }
    }
  } finally {
    lock.releaseLock();
  }

  try {
    deliverNextPendingEmailAlert_();
  } catch (emailError) {
    console.error("[ALERT][EMAIL][BATCH] " +
      String(emailError && emailError.stack ? emailError.stack : emailError));
  }
  return response;
}

function validateTelemetryRequest_(request) {
  if (request.towerId !== TELEMETRY_TOWER_ID) {
    return invalidTelemetry_("INVALID_TOWER_ID", "Only towerId TWR-01 is accepted.");
  }

  var nodeId = normalizeInteger_(request.nodeId, 1, 65535);
  if (nodeId !== TELEMETRY_NODE_ID) {
    return invalidTelemetry_("INVALID_NODE_ID", "Only Node 1 is accepted for TWR-01.");
  }

  var messageId = normalizeMessageId_(request.messageId);
  if (messageId === null) {
    return invalidTelemetry_("INVALID_MESSAGE_ID", "Message ID must be an unsigned 32-bit integer greater than zero.");
  }

  var date = normalizeDate_(request.date, "Asia/Ho_Chi_Minh");
  var time = normalizeTime_(request.time, "Asia/Ho_Chi_Minh");
  if (date === null || time === null) {
    return invalidTelemetry_("INVALID_SAMPLE_TIME", "Valid date and time are required.");
  }

  var x = normalizeNumber_(request.x, -180, 180);
  var y = normalizeNumber_(request.y, -180, 180);
  var z = normalizeNumber_(request.z, -180, 180);
  var battery = normalizeNumber_(request.battery, 0, 24);
  if (x === null || y === null || z === null || battery === null) {
    return invalidTelemetry_("INVALID_TELEMETRY", "X, Y, Z or Battery is invalid.");
  }

  var temperature = null;
  if (request.temp !== null && request.temp !== undefined && request.temp !== "") {
    temperature = normalizeNumber_(request.temp, -100, 200);
    if (temperature === null) {
      return invalidTelemetry_("INVALID_TEMPERATURE", "Temperature is invalid.");
    }
  }

  if (request.sampleTimestamp !== undefined && request.sampleTimestamp !== null) {
    var timestamp = normalizeInteger_(request.sampleTimestamp, 1, 4102444800);
    if (timestamp === null) {
      return invalidTelemetry_("INVALID_TIMESTAMP", "Sample timestamp is invalid.");
    }
  }

  return {
    valid: true,
    telemetry: {
      towerId: TELEMETRY_TOWER_ID,
      nodeId: nodeId,
      messageId: messageId,
      date: date,
      time: time,
      x: x,
      y: y,
      z: z,
      battery: battery,
      temp: temperature
    }
  };
}

function validateTelemetryBatchRequest_(request) {
  if (request.towerId !== TELEMETRY_TOWER_ID) {
    return invalidTelemetry_("INVALID_TOWER_ID", "Only towerId TWR-01 is accepted.");
  }

  var nodeId = normalizeInteger_(request.nodeId, 1, 65535);
  if (nodeId !== TELEMETRY_NODE_ID) {
    return invalidTelemetry_("INVALID_NODE_ID", "Only Node 1 is accepted for TWR-01.");
  }
  if (!Array.isArray(request.records)) {
    return invalidTelemetry_("INVALID_BATCH_RECORDS", "Batch records must be an array.");
  }
  if (request.records.length < TELEMETRY_BATCH_MIN_RECORDS ||
      request.records.length > TELEMETRY_BATCH_MAX_RECORDS) {
    return invalidTelemetry_(
      "INVALID_BATCH_SIZE",
      "A telemetry batch must contain from 3 to 32 records."
    );
  }

  var telemetry = [];
  for (var index = 0; index < request.records.length; index += 1) {
    var record = request.records[index];
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      return {
        valid: false,
        errorCode: "INVALID_BATCH_RECORD",
        error: "Batch record " + index + " must be an object.",
        context: request
      };
    }

    // Reuse exactly the single-record validation rules by combining the
    // common tower/node fields with this record's telemetry fields.
    var recordValidation = validateTelemetryRequest_({
      towerId: request.towerId,
      nodeId: request.nodeId,
      messageId: record.messageId,
      sampleTimestamp: record.sampleTimestamp,
      date: record.date,
      time: record.time,
      x: record.x,
      y: record.y,
      z: record.z,
      battery: record.battery,
      temp: record.temp,
      validFlags: record.validFlags
    });
    if (!recordValidation.valid) {
      return {
        valid: false,
        errorCode: recordValidation.errorCode,
        error: "Batch record " + index + ": " + recordValidation.error,
        context: {
          towerId: request.towerId,
          nodeId: request.nodeId,
          messageId: record.messageId
        }
      };
    }
    telemetry.push(recordValidation.telemetry);
  }

  return { valid: true, telemetry: telemetry };
}

function invalidTelemetry_(errorCode, error) {
  return { valid: false, errorCode: errorCode, error: error };
}

function normalizeInteger_(value, minimum, maximum) {
  var number = typeof value === "number" ? value : Number(String(value || "").trim());
  return isFinite(number) && Math.floor(number) === number && number >= minimum && number <= maximum
    ? number
    : null;
}

function normalizeMessageId_(value) {
  var text = String(value === undefined || value === null ? "" : value).trim();
  if (!/^\d{1,10}$/.test(text)) {
    return null;
  }
  var number = Number(text);
  return number >= 1 && number <= 4294967295 && Math.floor(number) === number
    ? String(number)
    : null;
}

function hasFixedTelemetryHeaders_(sheet) {
  if (sheet.getLastRow() < 1 || sheet.getMaxColumns() < REQUIRED_HEADERS.length) {
    return false;
  }
  var headers = sheet.getRange(1, 1, 1, REQUIRED_HEADERS.length).getDisplayValues()[0];
  return REQUIRED_HEADERS.every(function (requiredHeader, index) {
    return String(headers[index]).trim().toLowerCase() === requiredHeader.toLowerCase();
  });
}

function getOrCreateDedupSheet_(spreadsheet) {
  var sheet = spreadsheet.getSheetByName(DEDUP_SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(DEDUP_SHEET_NAME);
    sheet.getRange(1, 1, 1, DEDUP_HEADERS.length).setValues([DEDUP_HEADERS.slice()]);
    sheet.setFrozenRows(1);
  } else {
    var headers = sheet.getRange(1, 1, 1, DEDUP_HEADERS.length).getDisplayValues()[0];
    var headersValid = DEDUP_HEADERS.every(function (header, index) {
      return String(headers[index]).trim() === header;
    });
    if (!headersValid) {
      throw new Error("Dedup sheet headers are invalid.");
    }
  }

  if (!sheet.isSheetHidden()) {
    sheet.hideSheet();
  }
  return sheet;
}

function appendTelemetryIdempotently_(sheet, dedupSheet, telemetry, timeZone) {
  var key = telemetry.towerId + "|" + telemetry.messageId;
  var fingerprint = telemetryFingerprint_(telemetry);
  var dedupRow = findDedupRow_(dedupSheet, key);

  if (dedupRow !== null) {
    var dedupValues = dedupSheet.getRange(dedupRow, 1, 1, DEDUP_HEADERS.length).getValues()[0];
    if (String(dedupValues[3]) !== fingerprint) {
      return telemetryErrorResponse_(
        "MESSAGE_ID_CONFLICT",
        "This Message ID already exists with a different payload.",
        telemetry
      );
    }

    var status = String(dedupValues[1]);
    var targetRow = normalizeInteger_(dedupValues[2], 2, sheet.getMaxRows());
    if ((status !== "PENDING" && status !== "COMMITTED") || targetRow === null) {
      return telemetryErrorResponse_(
        "DEDUP_STATE_INVALID",
        "Stored deduplication state is invalid.",
        telemetry
      );
    }

    var rowValues = sheet.getRange(targetRow, 1, 1, REQUIRED_HEADERS.length).getValues()[0];
    var rowWasPresent = !isBlankTelemetryRow_(rowValues);
    if (rowWasPresent && !telemetryRowMatches_(rowValues, telemetry, timeZone)) {
      return telemetryErrorResponse_(
        "DEDUP_TARGET_CONFLICT",
        "The reserved telemetry row contains different data.",
        telemetry
      );
    }

    var needsFlush = false;
    if (!rowWasPresent) {
      sheet.getRange(targetRow, 1, 1, REQUIRED_HEADERS.length).setValues([telemetrySheetRow_(telemetry)]);
      needsFlush = true;
    }
    if (status !== "COMMITTED") {
      dedupSheet.getRange(dedupRow, 2).setValue("COMMITTED");
      needsFlush = true;
    }
    if (needsFlush) {
      SpreadsheetApp.flush();
    }

    return telemetryAcceptedResponse_(telemetry, status === "COMMITTED" || rowWasPresent);
  }

  var targetRow = nextTelemetryTargetRow_(sheet, dedupSheet);
  var dedupTargetRow = dedupSheet.getLastRow() + 1;
  ensureSheetRowExists_(sheet, targetRow);
  ensureSheetRowExists_(dedupSheet, dedupTargetRow);
  dedupSheet.getRange(dedupTargetRow, 1, 1, DEDUP_HEADERS.length).setValues([[
    key,
    "PENDING",
    targetRow,
    fingerprint,
    new Date()
  ]]);
  SpreadsheetApp.flush();

  sheet.getRange(targetRow, 1, 1, REQUIRED_HEADERS.length).setValues([telemetrySheetRow_(telemetry)]);
  dedupSheet.getRange(dedupTargetRow, 2).setValue("COMMITTED");
  SpreadsheetApp.flush();
  return telemetryAcceptedResponse_(telemetry, false);
}

function appendTelemetryBatchIdempotently_(sheet, dedupSheet, telemetryList, timeZone) {
  var dedupLastRow = dedupSheet.getLastRow();
  var dedupValues = dedupLastRow >= 2
    ? dedupSheet.getRange(2, 1, dedupLastRow - 1, DEDUP_HEADERS.length).getValues()
    : [];
  var dedupByKey = Object.create(null);
  var reservationsByTarget = Object.create(null);
  var maximumSheetRow = sheet.getMaxRows();

  dedupValues.forEach(function (values, index) {
    var key = String(values[0] || "");
    var targetRow = normalizeInteger_(values[2], 2, maximumSheetRow);
    var entry = {
      key: key,
      status: String(values[1]),
      targetRow: targetRow,
      fingerprint: String(values[3]),
      dedupRow: index + 2
    };
    if (key && !Object.prototype.hasOwnProperty.call(dedupByKey, key)) {
      dedupByKey[key] = entry;
    }
    if (targetRow !== null) {
      var targetKey = String(targetRow);
      if (!Object.prototype.hasOwnProperty.call(reservationsByTarget, targetKey)) {
        reservationsByTarget[targetKey] = [];
      }
      reservationsByTarget[targetKey].push(entry);
    }
  });

  // One A:F read is enough to validate all existing dedup targets and find
  // reusable blank rows for every new Message ID.
  var lastSheetRow = Math.max(1, sheet.getLastRow());
  var telemetryRows = lastSheetRow >= 2
    ? sheet.getRange(2, 1, lastSheetRow - 1, REQUIRED_HEADERS.length).getValues()
    : [];
  var plans = [];
  var plansByKey = Object.create(null);
  var claimedTargets = Object.create(null);

  for (var index = 0; index < telemetryList.length; index += 1) {
    var telemetry = telemetryList[index];
    var key = telemetry.towerId + "|" + telemetry.messageId;
    var fingerprint = telemetryFingerprint_(telemetry);
    if (Object.prototype.hasOwnProperty.call(plansByKey, key)) {
      if (plansByKey[key].fingerprint !== fingerprint) {
        return telemetryErrorResponse_(
          "MESSAGE_ID_CONFLICT",
          "A batch contains the same Message ID with different payloads.",
          telemetry
        );
      }
      continue;
    }

    var existing = Object.prototype.hasOwnProperty.call(dedupByKey, key)
      ? dedupByKey[key]
      : null;
    var plan = {
      key: key,
      fingerprint: fingerprint,
      telemetry: telemetry,
      isNew: existing === null,
      dedupRow: null,
      targetRow: null,
      needsRow: false,
      needsCommit: false
    };

    if (existing !== null) {
      if (existing.fingerprint !== fingerprint) {
        return telemetryErrorResponse_(
          "MESSAGE_ID_CONFLICT",
          "This Message ID already exists with a different payload.",
          telemetry
        );
      }
      if ((existing.status !== "PENDING" && existing.status !== "COMMITTED") ||
          existing.targetRow === null) {
        return telemetryErrorResponse_(
          "DEDUP_STATE_INVALID",
          "Stored deduplication state is invalid.",
          telemetry
        );
      }

      var rowValues = telemetryRowValuesForBatch_(
        telemetryRows,
        lastSheetRow,
        existing.targetRow
      );
      var rowWasPresent = !isBlankTelemetryRow_(rowValues);
      if (rowWasPresent && !telemetryRowMatches_(rowValues, telemetry, timeZone)) {
        return telemetryErrorResponse_(
          "DEDUP_TARGET_CONFLICT",
          "The reserved telemetry row contains different data.",
          telemetry
        );
      }

      var claimedKey = String(existing.targetRow);
      if (Object.prototype.hasOwnProperty.call(claimedTargets, claimedKey) &&
          claimedTargets[claimedKey] !== key) {
        return telemetryErrorResponse_(
          "DEDUP_TARGET_CONFLICT",
          "Multiple Message IDs reserve the same telemetry row.",
          telemetry
        );
      }
      claimedTargets[claimedKey] = key;
      plan.dedupRow = existing.dedupRow;
      plan.targetRow = existing.targetRow;
      plan.needsRow = !rowWasPresent;
      plan.needsCommit = existing.status !== "COMMITTED";
    }

    plans.push(plan);
    plansByKey[key] = plan;
  }

  var staleDedupRows = Object.create(null);
  var newPlans = [];
  var candidateRow = 2;
  plans.forEach(function (plan) {
    if (!plan.isNew) {
      return;
    }

    while (true) {
      var candidateKey = String(candidateRow);
      if (Object.prototype.hasOwnProperty.call(claimedTargets, candidateKey) ||
          !isBlankTelemetryRow_(
            telemetryRowValuesForBatch_(telemetryRows, lastSheetRow, candidateRow)
          )) {
        candidateRow += 1;
        continue;
      }

      var reservations = reservationsByTarget[candidateKey] || [];
      var hasPendingReservation = false;
      var committedReservations = [];
      for (var reservationIndex = 0;
           reservationIndex < reservations.length;
           reservationIndex += 1) {
        var reservation = reservations[reservationIndex];
        if (reservation.status === "PENDING") {
          hasPendingReservation = true;
          break;
        }
        if (reservation.status === "COMMITTED") {
          committedReservations.push(reservation.dedupRow);
          continue;
        }
        throw new Error("Dedup state is invalid for target row " + candidateRow + ".");
      }
      if (hasPendingReservation) {
        candidateRow += 1;
        continue;
      }

      committedReservations.forEach(function (dedupRow) {
        staleDedupRows[String(dedupRow)] = dedupRow;
      });
      plan.targetRow = candidateRow;
      plan.needsRow = true;
      plan.needsCommit = true;
      claimedTargets[candidateKey] = plan.key;
      newPlans.push(plan);
      candidateRow += 1;
      break;
    }
  });

  newPlans.forEach(function (plan, index) {
    plan.dedupRow = dedupLastRow + index + 1;
  });

  var maximumTargetRow = plans.reduce(function (maximum, plan) {
    return Math.max(maximum, plan.targetRow || 1);
  }, 1);
  ensureSheetRowExists_(sheet, maximumTargetRow);

  // Phase 1: reserve every new Message ID as PENDING, then flush once. A
  // retry can safely recover any request interrupted after this boundary.
  if (newPlans.length > 0) {
    ensureSheetRowExists_(dedupSheet, dedupLastRow + newPlans.length);
    clearDedupRows_(dedupSheet, Object.keys(staleDedupRows).map(function (key) {
      return staleDedupRows[key];
    }));
    dedupSheet
      .getRange(dedupLastRow + 1, 1, newPlans.length, DEDUP_HEADERS.length)
      .setValues(newPlans.map(function (plan) {
        return [
          plan.key,
          "PENDING",
          plan.targetRow,
          plan.fingerprint,
          new Date()
        ];
      }));
    SpreadsheetApp.flush();
  }

  // Phase 2: write all missing telemetry rows in FIFO plan order, mark every
  // PENDING reservation COMMITTED, and flush once for the whole batch.
  var rowWritePlans = plans.filter(function (plan) {
    return plan.needsRow;
  });
  writeTelemetryBatchRows_(sheet, rowWritePlans);

  var commitRows = plans.filter(function (plan) {
    return plan.needsCommit;
  }).map(function (plan) {
    return plan.dedupRow;
  });
  writeCommittedDedupRows_(dedupSheet, commitRows);
  if (rowWritePlans.length > 0 || commitRows.length > 0) {
    SpreadsheetApp.flush();
  }

  return jsonResponse_({
    ok: true,
    towerId: TELEMETRY_TOWER_ID,
    nodeId: TELEMETRY_NODE_ID,
    accepted: telemetryList.length,
    unique: plans.length,
    duplicate: telemetryList.length - newPlans.length
  });
}

function telemetryRowValuesForBatch_(telemetryRows, lastSheetRow, rowNumber) {
  if (rowNumber >= 2 && rowNumber <= lastSheetRow) {
    return telemetryRows[rowNumber - 2];
  }
  return ["", "", "", "", "", ""];
}

function clearDedupRows_(dedupSheet, rows) {
  contiguousRowGroups_(rows).forEach(function (group) {
    dedupSheet
      .getRange(group.start, 1, group.length, DEDUP_HEADERS.length)
      .clearContent();
  });
}

function writeTelemetryBatchRows_(sheet, plans) {
  var sortedPlans = plans.slice().sort(function (left, right) {
    return left.targetRow - right.targetRow;
  });
  var index = 0;
  while (index < sortedPlans.length) {
    var startRow = sortedPlans[index].targetRow;
    var values = [telemetrySheetRow_(sortedPlans[index].telemetry)];
    index += 1;
    while (index < sortedPlans.length &&
           sortedPlans[index].targetRow === startRow + values.length) {
      values.push(telemetrySheetRow_(sortedPlans[index].telemetry));
      index += 1;
    }
    sheet.getRange(startRow, 1, values.length, REQUIRED_HEADERS.length).setValues(values);
  }
}

function writeCommittedDedupRows_(dedupSheet, rows) {
  contiguousRowGroups_(rows).forEach(function (group) {
    var values = [];
    for (var index = 0; index < group.length; index += 1) {
      values.push(["COMMITTED"]);
    }
    dedupSheet.getRange(group.start, 2, group.length, 1).setValues(values);
  });
}

function contiguousRowGroups_(rows) {
  var uniqueRows = Object.create(null);
  rows.forEach(function (row) {
    if (row !== null && row !== undefined) {
      uniqueRows[String(row)] = Number(row);
    }
  });
  var sortedRows = Object.keys(uniqueRows).map(function (key) {
    return uniqueRows[key];
  }).sort(function (left, right) {
    return left - right;
  });
  var groups = [];
  sortedRows.forEach(function (row) {
    var lastGroup = groups.length > 0 ? groups[groups.length - 1] : null;
    if (lastGroup && row === lastGroup.start + lastGroup.length) {
      lastGroup.length += 1;
    } else {
      groups.push({ start: row, length: 1 });
    }
  });
  return groups;
}

function findDedupRow_(sheet, key) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return null;
  }
  var match = sheet
    .getRange(2, 1, lastRow - 1, 1)
    .createTextFinder(key)
    .matchEntireCell(true)
    .findNext();
  return match ? match.getRow() : null;
}

function nextTelemetryTargetRow_(sheet, dedupSheet) {
  // Telemetry luon ghi du 6 cot A:F. Tim dong trong thuc su dau tien tu dong 2
  // thay vi dua vao TargetRow cu trong __TELEMETRY_DEDUP.
  var lastSheetRow = Math.max(1, sheet.getLastRow());
  if (lastSheetRow >= 2) {
    // Doc cot Date truoc de giam du lieu phai lay tu Sheets. Chi khi A trong
    // moi doc A:F de xac nhan ca dong telemetry thuc su trong.
    var dateValues = sheet.getRange(2, 1, lastSheetRow - 1, 1).getValues();
    for (var index = 0; index < dateValues.length; index += 1) {
      if (dateValues[index][0] !== "" && dateValues[index][0] !== null) {
        continue;
      }

      var rowNumber = index + 2;
      var rowValues = sheet
        .getRange(rowNumber, 1, 1, REQUIRED_HEADERS.length)
        .getValues()[0];
      if (!isBlankTelemetryRow_(rowValues)) {
        continue;
      }

      if (prepareBlankTelemetryRowForReuse_(dedupSheet, rowNumber)) {
        return rowNumber;
      }
    }
  }

  // Khong co lo trong trong vung hien tai: dung dong ngay sau du lieu.
  // Neu dong nay dang duoc mot execution PENDING giu, bo qua cho den dong
  // dau tien khong con reservation dang hoat dong.
  var targetRow = Math.max(2, lastSheetRow + 1);
  while (!prepareBlankTelemetryRowForReuse_(dedupSheet, targetRow)) {
    targetRow += 1;
  }
  return targetRow;
}

function prepareBlankTelemetryRowForReuse_(dedupSheet, targetRow) {
  var lastDedupRow = dedupSheet.getLastRow();
  if (lastDedupRow < 2) {
    return true;
  }

  var matches = dedupSheet
    .getRange(2, 3, lastDedupRow - 1, 1)
    .createTextFinder(String(targetRow))
    .matchEntireCell(true)
    .findAll();

  if (!matches || matches.length === 0) {
    return true;
  }

  var staleRows = [];
  for (var index = 0; index < matches.length; index += 1) {
    var dedupRow = matches[index].getRow();
    var status = String(dedupSheet.getRange(dedupRow, 2).getValue()).trim();

    // PENDING co the la mot request da reserve dong nhung chua kip commit.
    // Khong duoc ghi de len dong nay; retry cung Message ID se tu khoi phuc.
    if (status === "PENDING") {
      return false;
    }

    // COMMITTED + telemetry row dang trong chi co the xay ra khi du lieu A:F
    // da bi xoa thu cong. Reservation nay da stale va phai duoc giai phong de
    // dong trong co the duoc tai su dung tu tren xuong duoi.
    if (status === "COMMITTED") {
      staleRows.push(dedupRow);
      continue;
    }

    // Trang thai khac cho thay dedup metadata bi hong; dung ghi de len de
    // tranh lam mat kha nang truy vet.
    throw new Error("Dedup state is invalid for target row " + targetRow + ".");
  }

  staleRows.forEach(function (dedupRow) {
    dedupSheet.getRange(dedupRow, 1, 1, DEDUP_HEADERS.length).clearContent();
  });
  return true;
}

function ensureSheetRowExists_(sheet, rowNumber) {
  var maximumRows = sheet.getMaxRows();
  if (rowNumber > maximumRows) {
    sheet.insertRowsAfter(maximumRows, rowNumber - maximumRows);
  }
}

function telemetryFingerprint_(telemetry) {
  return JSON.stringify([
    telemetry.towerId,
    telemetry.nodeId,
    telemetry.messageId,
    telemetry.date,
    telemetry.time,
    telemetry.x,
    telemetry.y,
    telemetry.z,
    telemetry.battery,
    telemetry.temp
  ]);
}

function telemetrySheetRow_(telemetry) {
  return [telemetry.date, telemetry.time, telemetry.x, telemetry.y, telemetry.z, telemetry.battery];
}

function isBlankTelemetryRow_(row) {
  return row.every(function (value) {
    return value === "" || value === null;
  });
}

function telemetryRowMatches_(row, telemetry, timeZone) {
  var date = normalizeDate_(row[0], timeZone);
  var time = normalizeTime_(row[1], timeZone);
  var x = normalizeNumber_(row[2], -180, 180);
  var y = normalizeNumber_(row[3], -180, 180);
  var z = normalizeNumber_(row[4], -180, 180);
  var battery = normalizeNumber_(row[5], 0, 24);
  return date === telemetry.date && time === telemetry.time &&
    numbersEqual_(x, telemetry.x) && numbersEqual_(y, telemetry.y) &&
    numbersEqual_(z, telemetry.z) && numbersEqual_(battery, telemetry.battery);
}

function numbersEqual_(left, right) {
  return left !== null && right !== null && Math.abs(left - right) < 0.000001;
}

function telemetryAcceptedResponse_(telemetry, duplicate) {
  return jsonResponse_({
    ok: true,
    towerId: telemetry.towerId,
    nodeId: telemetry.nodeId,
    messageId: telemetry.messageId,
    duplicate: duplicate
  });
}

// Master Fire-and-Forget khong doc JSON response. Ghi loi kem Message ID vao
// Apps Script Executions de van truy vet duoc ma khong lam lo token bi mat.
function telemetryErrorResponse_(errorCode, error, context) {
  var safeContext = context || {};
  console.error("[TELEMETRY] " + JSON.stringify({
    errorCode: errorCode,
    towerId: String(safeContext.towerId || ""),
    nodeId: safeContext.nodeId === undefined ? "" : safeContext.nodeId,
    messageId: String(safeContext.messageId || "")
  }));
  return jsonResponse_({
    ok: false,
    errorCode: errorCode,
    error: error
  });
}

function resolveRequestedTower_(request) {
  if (!Object.prototype.hasOwnProperty.call(request, "towerId")) {
    return { valid: true, provided: false, value: "", error: "" };
  }
  if (typeof request.towerId !== "string") {
    return { valid: false, provided: true, value: "", error: "Tower ID must be a string." };
  }
  var towerId = request.towerId.trim();
  if (!towerId) {
    return { valid: false, provided: true, value: "", error: "Tower ID is required." };
  }
  if (towerId.length > 100 || /[:\\/?*\[\]]/.test(towerId) || towerId.charAt(0) === "'" || towerId.charAt(towerId.length - 1) === "'") {
    return { valid: false, provided: true, value: "", error: "Tower ID is not a valid Google Sheet name." };
  }
  return { valid: true, provided: true, value: towerId, error: "" };
}

function parseRequest_(event) {
  if (!event || !event.postData || !event.postData.contents) {
    return null;
  }
  try {
    var payload = JSON.parse(event.postData.contents);
    return payload && typeof payload === "object" ? payload : null;
  } catch (error) {
    return null;
  }
}

function safeEqual_(left, right) {
  if (typeof left !== "string" || typeof right !== "string") {
    return false;
  }
  var difference = left.length ^ right.length;
  var maximumLength = Math.max(left.length, right.length);
  for (var index = 0; index < maximumLength; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

function resolveHeaderIndexes_(headers) {
  var normalizedHeaders = headers.map(function (header) {
    return String(header).trim().toLowerCase();
  });
  var indexes = {};
  for (var index = 0; index < REQUIRED_HEADERS.length; index += 1) {
    var headerName = REQUIRED_HEADERS[index];
    var columnIndex = normalizedHeaders.indexOf(headerName.toLowerCase());
    if (columnIndex < 0) {
      return null;
    }
    indexes[headerName] = columnIndex;
  }
  return indexes;
}

function isBlankRow_(row, indexes) {
  return REQUIRED_HEADERS.every(function (header) {
    var value = row[indexes[header]];
    return value === "" || value === null;
  });
}

function normalizeRow_(row, indexes, timeZone) {
  var date = normalizeDate_(row[indexes.Date], timeZone);
  var time = normalizeTime_(row[indexes.Time], timeZone);
  var x = normalizeNumber_(row[indexes.X], -180, 180);
  var y = normalizeNumber_(row[indexes.Y], -180, 180);
  var z = normalizeNumber_(row[indexes.Z], -180, 180);
  var battery = normalizeNumber_(row[indexes.Battery], 0, 24);

  if (date === null || time === null || x === null || y === null) {
    return null;
  }
  return { Date: date, Time: time, X: x, Y: y, Z: z, Battery: battery };
}

function normalizeDate_(value, timeZone) {
  if (Object.prototype.toString.call(value) === "[object Date]" && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, timeZone, "yyyy-MM-dd");
  }
  var text = String(value || "").trim();
  var match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  var localMatch = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match && localMatch) {
    match = [localMatch[0], localMatch[3], localMatch[2], localMatch[1]];
  }
  if (!match) {
    return null;
  }
  var candidate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    candidate.getFullYear() !== Number(match[1]) ||
    candidate.getMonth() !== Number(match[2]) - 1 ||
    candidate.getDate() !== Number(match[3])
  ) {
    return null;
  }
  return match[1] + "-" + match[2] + "-" + match[3];
}

function normalizeTime_(value, timeZone) {
  if (Object.prototype.toString.call(value) === "[object Date]" && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, timeZone, "HH:mm:ss");
  }
  if (typeof value === "number" && isFinite(value)) {
    var totalSeconds = Math.round(((value % 1) + 1) % 1 * 86400) % 86400;
    return formatTime_(Math.floor(totalSeconds / 3600), Math.floor(totalSeconds / 60) % 60, totalSeconds % 60);
  }
  var match = String(value || "").trim().match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    return null;
  }
  var hours = Number(match[1]);
  var minutes = Number(match[2]);
  var seconds = Number(match[3] || 0);
  return hours <= 23 && minutes <= 59 && seconds <= 59
    ? formatTime_(hours, minutes, seconds)
    : null;
}

function formatTime_(hours, minutes, seconds) {
  return [hours, minutes, seconds].map(function (value) {
    return String(value).padStart(2, "0");
  }).join(":");
}

function normalizeNumber_(value, minimum, maximum) {
  var parsed = typeof value === "string" && value.trim() ? Number(value.replace(",", ".")) : value;
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : null;
}


// -----------------------------------------------------------------------------
// EmailJS alert engine
// -----------------------------------------------------------------------------
//
// Rules:
// - Overall state is the higher severity of inclination and battery.
// - Send immediately on NORMAL -> WARNING/CRITICAL or WARNING -> CRITICAL.
//   CRITICAL -> WARNING does not send immediately; later WARNING -> CRITICAL
//   sends again. No episode latch or anti-spam cooldown is used.
// - While WARNING/CRITICAL persists, send current measurements again after
//   ALERT_EMAIL_RECHECK_MINUTES (default 60) since the last successful send.
// - NORMAL cancels pending emails and stops reminders. All active warnings
//   are combined into one EmailJS request.
// - Email sending is decoupled from telemetry writes via a small persistent
//   queue + lease + retry backoff for provider failures only.
//
// Cai dat: them ALERT_EMAIL_RECHECK_MINUTES = 60 vao Thuoc tinh cua tap lenh.
// Chay setupEmailAlertService() mot lan de bat mail va tao trigger moi phut.
// Sau do chi sua thuoc tinh nay (so phut >= 1), khong can tao lai trigger.
// Trigger doc Google Sheet TWR-01, lay toi da 3 mau hop le moi nhat theo
// Date/Time (khong theo vi tri dong). Du lieu co san/nhap truc tiep van duoc
// kiem tra. Mail ghi ro thoi gian mau cuoi cung, khong tao so do moi.
// Chay diagnoseEmailAlertService() de xem trang thai va ly do chua gui mail.

function setupEmailAlertService() {
  var properties = PropertiesService.getScriptProperties();
  // Legacy defaults did not distinguish an unconfigured reference from confirmed zeros.
  setDefaultScriptProperty_(properties, ALERT_TILT_X_PROPERTY, String(GravityTilt.defaults.x));
  setDefaultScriptProperty_(properties, ALERT_TILT_Y_PROPERTY, String(GravityTilt.defaults.y));
  setDefaultScriptProperty_(properties, ALERT_RELATIVE_WARNING_PROPERTY, String(GravityTilt.defaults.relativeWarning));
  setDefaultScriptProperty_(properties, ALERT_RELATIVE_CRITICAL_PROPERTY, String(GravityTilt.defaults.relativeCritical));
  setDefaultScriptProperty_(properties, ALERT_BATTERY_WARNING_PROPERTY, "12.8");
  setDefaultScriptProperty_(properties, ALERT_BATTERY_CRITICAL_PROPERTY, "10.0");
  setDefaultScriptProperty_(properties, ALERT_EMAIL_RECHECK_MINUTES_PROPERTY,
    String(ALERT_EMAIL_DEFAULT_RECHECK_MINUTES));

  var config = getEmailAlertConfig_(properties);
  if (!config.configured) {
    throw new Error(
      "Set EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY and ALERT_EMAIL_TO first."
    );
  }

  // Validate the actual source before installing a timer. Setup preserves
  // existing state and the reminder clock; it must not erase all readings.
  var snapshot = loadLatestSheetAlertReadings_(config);
  var current = assessCurrentEmailAlert_({ latestReading: snapshot.latestReading }, config);
  setupEmailAlertTrigger_();
  properties.setProperty(EMAIL_ALERT_ENABLED_PROPERTY, "true");

  var result = {
    ok: true,
    emailAlertsEnabled: true,
    serviceIdConfigured: Boolean(config.serviceId),
    templateIdConfigured: Boolean(config.templateId),
    publicKeyConfigured: Boolean(config.publicKey),
    privateKeyConfigured: Boolean(config.privateKey),
    recipientConfigured: Boolean(config.toEmail),
    recheckMinutes: config.recheckMinutes,
    triggerHandler: "recheckEmailAlerts",
    dataSource: "Google Sheets",
    sampleCount: Number(Boolean(snapshot.latestReading)),
    currentLevel: current ? current.level : "normal",
    inclinationThresholds: config.inclination,
    battery: config.battery
  };
  console.log(JSON.stringify(result));
  return result;
}

function disableEmailAlertService() {
  PropertiesService.getScriptProperties()
    .setProperty(EMAIL_ALERT_ENABLED_PROPERTY, "false");
  return { ok: true, emailAlertsEnabled: false };
}

function resetEmailAlertState() {
  resetEmailAlertState_();
  return { ok: true };
}

function resetEmailAlertState_() {
  var properties = PropertiesService.getScriptProperties();
  properties.setProperties({
    TOWER_ALERT_ENGINE_STATE_V1: JSON.stringify(defaultAlertEngineState_()),
    TOWER_ALERT_EMAIL_QUEUE_V1: "[]"
  });
}

function setupEmailAlertTrigger_() {
  var existingTriggers = ScriptApp.getProjectTriggers();
  ScriptApp.newTrigger("recheckEmailAlerts").timeBased().everyMinutes(1).create();
  existingTriggers.forEach(function (trigger) {
    var handler = trigger.getHandlerFunction();
    if (handler === "recheckEmailAlerts" || handler === "retryPendingEmailAlerts") {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function testEmailJsConnection() {
  var config = getEmailAlertConfig_(PropertiesService.getScriptProperties());
  if (!config.configured) {
    throw new Error(
      "EmailJS is not configured. Check EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY and ALERT_EMAIL_TO."
    );
  }

  var detectedAt = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone() || "Asia/Ho_Chi_Minh",
    "yyyy-MM-dd HH:mm:ss"
  );
  var params = {
    to_email: config.toEmail,
    subject: "[TEST] " + TELEMETRY_TOWER_ID + " - EmailJS Connection Test",
    message: [
      "TOWER INCLINATION MONITORING SYSTEM",
      "",
      "Tower: " + TELEMETRY_TOWER_ID,
      "Detected: " + detectedAt,
      "Severity: TEST",
      "Active warnings: 0",
      "",
      "EmailJS connection test from Google Apps Script.",
      "If you received this message, EmailJS configuration is working."
    ].join("\n"),
    tower_id: TELEMETRY_TOWER_ID,
    detected_at: detectedAt,
    severity: "TEST",
    alert_count: "0",
    alert_message: "EmailJS connection test from Google Apps Script.",
    absolute_tilt: "--",
    relative_tilt: "--",
    battery: "--"
  };

  sendEmailJsAlert_(config, params);
  return { ok: true };
}

// Keep old manually installed triggers compatible with the new reminder rules.
function retryPendingEmailAlerts() {
  return recheckEmailAlerts();
}

// Runs each minute; the Script Property controls when a reminder is due.
// Read the Sheet even when data was entered manually or predates setup.
function recheckEmailAlerts() {
  try {
    var result = deliverNextPendingEmailAlert_(true);
    console.log("[ALERT][RECHECK] " + JSON.stringify(result));
    return result;
  } catch (error) {
    console.error("[ALERT][RECHECK] " +
      String(error && error.message ? error.message : error));
    throw error;
  }
}

// Read-only diagnostic for the editor. No HTTP email send, queue changes,
// or credentials in its output. A running trigger alone does not prove mail.
function diagnoseEmailAlertService() {
  var properties = PropertiesService.getScriptProperties();
  var result = { ok: false, service: TELEMETRY_SERVICE_VERSION, towerId: TELEMETRY_TOWER_ID };
  try {
    var config = getEmailAlertConfig_(properties);
    var state = loadAlertEngineState_(properties);
    var queue = loadEmailAlertQueue_(properties);
    result.enabled = config.enabled;
    result.recheckMinutes = config.recheckMinutes;
    result.triggerInstalled = ScriptApp.getProjectTriggers().some(function (trigger) {
      return trigger.getHandlerFunction() === "recheckEmailAlerts" ||
        trigger.getHandlerFunction() === "retryPendingEmailAlerts";
    });
    result.missingProperties = [];
    [
      [EMAILJS_SERVICE_ID_PROPERTY, config.serviceId],
      [EMAILJS_TEMPLATE_ID_PROPERTY, config.templateId],
      [EMAILJS_PUBLIC_KEY_PROPERTY, config.publicKey],
      [EMAIL_ALERT_TO_PROPERTY, config.toEmail],
      ["SENSOR_SHEET_ID", config.sheetId]
    ].forEach(function (entry) {
      if (!entry[1]) {
        result.missingProperties.push(entry[0]);
      }
    });
    result.privateKeyConfigured = Boolean(config.privateKey);
    result.baseline = config.baseline;
    result.inclinationThresholds = config.inclination;
    result.batteryThresholds = config.battery;
    result.pendingEmails = queue.length;
    result.lastEmailSentAt = state.lastEmailSentAt || null;
    result.nextReminderAt = state.lastEmailSentAt > 0
      ? state.lastEmailSentAt + config.recheckMinutes * 60 * 1000
      : null;

    if (!config.enabled) {
      result.reason = "EMAIL_ALERT_DISABLED";
    } else if (!config.configured) {
      result.reason = "EMAILJS_NOT_CONFIGURED";
    } else if (!config.sheetId) {
      result.reason = "SENSOR_SHEET_NOT_CONFIGURED";
    } else {
      result.reason = "SHEET_READ_FAILED";
      var snapshot = loadLatestSheetAlertReadings_(config);
      var current = assessCurrentEmailAlert_({ latestReading: snapshot.latestReading }, config);
      result.sampleCount = Number(Boolean(snapshot.latestReading));
      result.validSheetRows = snapshot.validRows;
      result.rejectedSheetRows = snapshot.rejectedRows;
      result.currentLevel = current?.level ?? "unavailable";
      result.inclinationLevel = current?.channels.inclination ?? "unavailable";
      result.latestSampleAt = snapshot.latestReading
        ? snapshot.latestReading.date + " " + snapshot.latestReading.time : null;
      result.absoluteTiltDegrees = current?.measurement?.absoluteTiltDegrees ?? null;
      result.relativeTiltDegrees = current?.measurement?.relativeTiltDegrees ?? null;
      result.baselineConfigError = config.baselineConfigError === true;
      result.tiltComponents = current?.measurement?.components ?? null;
      result.batteryVoltage = current ? current.reading.battery : null;
      result.lastSendError = queue.length > 0 ? queue[queue.length - 1].lastError || null : null;
      result.ok = true;
      result.reason = !current ? (snapshot.latestReading ? "STALE_SHEET_READING" : "NO_VALID_SHEET_READINGS")
        : current.level === "normal" ? "NORMAL"
          : queue.length > 0 ? "EMAIL_PENDING_OR_RETRYING"
            : hasAlertTransition_(state.channels, state.currentLevel, current.channels, current.level) ||
              state.lastEmailSentAt === 0 || Date.now() >= result.nextReminderAt
              ? "READY_TO_SEND" : "WAITING_RECHECK";
    }
  } catch (error) {
    result.reason = result.reason || "INVALID_ALERT_CONFIGURATION";
    result.error = String(error && error.message ? error.message : error);
  }
  console.log("[ALERT][DIAGNOSE] " + JSON.stringify(result));
  return result;
}

function loadLatestSheetAlertReadings_(config) {
  if (!config.sheetId) {
    throw new Error("Set Script Property SENSOR_SHEET_ID before enabling email checks.");
  }
  var spreadsheet = SpreadsheetApp.openById(config.sheetId);
  var sheet = spreadsheet.getSheetByName(TELEMETRY_TOWER_ID);
  if (!sheet) {
    throw new Error("Google Sheet " + TELEMETRY_TOWER_ID + " was not found for email checks.");
  }
  var lastRow = sheet.getLastRow();
  if (lastRow < 1 || sheet.getMaxColumns() < REQUIRED_HEADERS.length) {
    throw new Error("TWR-01 columns A:F must be Date, Time, X, Y, Z, Battery.");
  }
  var indexes = { Date: 0, Time: 1, X: 2, Y: 3, Z: 4, Battery: 5 };
  var timeZone = "Asia/Ho_Chi_Minh";
  var latestReading = null;
  var now = Date.now();
  var validRows = 0;
  var rejectedRows = 0;
  // Scan all rows in bounded bulk chunks; keep only the newest valid sample.
  // Rows can be out of order because telemetry reuses blanks or is imported.
  for (var startRow = 1; startRow <= lastRow; startRow += rowCount) {
    var rowCount = Math.min(lastRow - startRow + 1, MAXIMUM_ROWS + (startRow === 1 ? 1 : 0));
    var values = sheet.getRange(startRow, 1, rowCount, REQUIRED_HEADERS.length).getValues();
    if (startRow === 1 && !REQUIRED_HEADERS.every(function (header, index) {
      return String(values[0][index]).trim().toLowerCase() === header.toLowerCase();
    })) {
      throw new Error("TWR-01 columns A:F must be Date, Time, X, Y, Z, Battery.");
    }
    for (var index = startRow === 1 ? 1 : 0; index < values.length; index += 1) {
      if (isBlankRow_(values[index], indexes)) {
        continue;
      }
      var normalized = normalizeRow_(values[index], indexes, timeZone);
      if (!normalized) {
        rejectedRows += 1;
        continue;
      }
      validRows += 1;
      var reading = {
        messageId: "sheet:" + (startRow + index),
        date: normalized.Date, time: normalized.Time,
        x: normalized.X, y: normalized.Y, z: normalized.Z, battery: normalized.Battery
      };
      reading.timestampMs = telemetryTimestampMs_(reading);
      // Last valid physical row wins a timestamp tie. Ignore implausible future rows.
      if (GravityTilt.isPlausibleTimestamp(reading.timestampMs, now) &&
          (!latestReading || reading.timestampMs >= latestReading.timestampMs)) {
        latestReading = reading;
      }
    }
  }
  return { latestReading: latestReading, validRows: validRows, rejectedRows: rejectedRows };
}

function measurementCatalogKey_(towerId) {
  return SENSOR_MEASUREMENT_PERIODS_PROPERTY + ":" + towerId;
}

function readMeasurementCatalog_(source, towerId) {
  try {
    var stored = source.getProperty(measurementCatalogKey_(towerId));
    var records;
    var revision = 0;
    if (stored !== null) {
      var catalog = JSON.parse(stored);
      if (!Number.isSafeInteger(catalog?.revision) || catalog.revision < 1 ||
          !Array.isArray(catalog.periods)) throw new TypeError("Invalid saved tower catalog");
      revision = catalog.revision;
      records = catalog.periods;
    } else {
      var saved = source.getProperty(SENSOR_MEASUREMENT_PERIODS_PROPERTY);
      // Keep seed and legacy records until the first successful save for this tower.
      var shared = saved === null ? DEFAULT_MEASUREMENT_PERIODS : JSON.parse(saved);
      if (!Array.isArray(shared) || shared.some(record => typeof record?.towerId !== "string" || !record.towerId.trim())) {
        throw new TypeError("Expected an array of measurement periods with tower IDs");
      }
      records = shared.filter(record => record.towerId === towerId).map(record => ({
        ...record,
        effectiveFrom: parseMonitoringTimestamp_(record.effectiveFrom) ?? undefined,
        effectiveThrough: record.effectiveThrough === null ? null : parseMonitoringTimestamp_(record.effectiveThrough) ?? undefined
      }));
    }
    var periods = MeasurementPeriods.normalize(records, towerId);
    if (periods.length !== records.length) throw new TypeError("Invalid period metadata");
    return { revision: revision, periods: periods, ...readTelemetrySource_(source, towerId), invalid: false };
  } catch (error) {
    console.warn("[MONITORING][PERIODS] " + towerId + ": " + error.message);
    // Keep raw rows readable without guessing their coordinate convention.
    return { revision: 0, invalid: true, periods: [{ towerId: towerId, firmware: "unverified",
      effectiveFrom: 0, effectiveThrough: null, coordinateConvention: "unknown", zConvention: "unknown",
      aggregation: "raw", baseline: null }] };
  }
}

// This property attests the convention of unclassified rows on this Tower's
// exact telemetry tab. The older timestamp declaration is for mixed sources.
function readTelemetrySource_(source, towerId) {
  var profileKey = "SENSOR_TELEMETRY_SOURCE:" + towerId;
  var profile = source.getProperty(profileKey);
  if (profile !== null) {
    var wholeSource = profile.trim() === MonitoringSettings.compatibleNode.firmware;
    if (!wholeSource) console.warn("[MONITORING][SOURCE] Invalid profile in " + profileKey);
    return { wholeSource: wholeSource, verifiedFrom: wholeSource ? 0 : null, sourceInvalid: !wholeSource };
  }
  var dateKey = "SENSOR_NODE_FIRMWARE_FROM:" + towerId;
  var date = source.getProperty(dateKey);
  var verifiedFrom = parseMonitoringTimestamp_(date);
  var sourceInvalid = date !== null && verifiedFrom === null;
  if (sourceInvalid) console.warn("[MONITORING][SOURCE] Invalid timestamp in " + dateKey);
  return { wholeSource: false, verifiedFrom: verifiedFrom, sourceInvalid: sourceInvalid };
}

function getMeasurementPeriods_(source, towerId) {
  var catalog = readMeasurementCatalog_(source, towerId);
  return resolvedMeasurementPeriods_(catalog, towerId, readMonitoringRevisions_(source, towerId) ?? []).periods;
}

function compatibleNodePeriod_(towerId, from, through) {
  return { ...MonitoringSettings.compatibleNode, towerId: towerId, effectiveFrom: from,
    effectiveThrough: through === Infinity ? null : through, baseline: null };
}

function resolvedMeasurementPeriods_(catalog, towerId, revisions) {
  var periods = catalog.periods.slice().sort((a, b) => a.effectiveFrom - b.effectiveFrom);
  var derived = [];
  if (catalog.invalid) return { periods: periods, derived: derived, legacy: periods };

  // Old saves could declare a period. Recover its scope if the catalog has not superseded it.
  for (var revision of revisions) {
    if (!revision.automaticPeriod) continue;
    var from = revision.measurementPeriod.effectiveFrom;
    if (periods.some(period => period.effectiveFrom <= from && from <= (period.effectiveThrough ?? Infinity))) continue;
    var later = periods.find(period => period.effectiveFrom > from);
    periods.push(compatibleNodePeriod_(towerId, from, Math.min(
      revision.measurementPeriod.effectiveThrough ?? Infinity, later ? later.effectiveFrom - 1 : Infinity)));
    periods.sort((a, b) => a.effectiveFrom - b.effectiveFrom);
  }
  var legacy = periods.slice();
  if (catalog.verifiedFrom == null) return { periods: periods, derived: derived, legacy: legacy };

  var node = MonitoringSettings.compatibleNode;
  var from = catalog.verifiedFrom;
  // Only the old timestamp declaration implies a continuous installation that
  // stops at its next handover. A source profile verifies the uncovered rows.
  var handover = catalog.wholeSource ? null : periods.find(period => period.aggregation !== "three-records" &&
    (period.firmware !== node.firmware || period.coordinateConvention !== node.coordinateConvention ||
     period.zConvention !== node.zConvention) && (period.effectiveThrough ?? Infinity) >= from);
  var through = handover ? handover.effectiveFrom - 1 : Infinity;
  var anchors = new Map();
  for (var revision of revisions) {
    var binding = revision.measurementPeriod;
    if (binding?.firmware !== node.firmware || revision.coordinateConvention !== node.coordinateConvention) continue;
    var end = binding.effectiveThrough ?? Infinity;
    anchors.set(binding.effectiveFrom, Math.max(anchors.get(binding.effectiveFrom) ?? 0, end));
  }
  var boundaries = [...anchors].sort((a, b) => a[0] - b[0]);

  // Scope boundaries on the response preserve old calibration keys. They do
  // not determine whether the source supplies a valid X/Y/Z convention.
  function addGap(end) {
    if (Math.ceil(from / 1000) * 1000 > end) return;
    var scopedThrough = Infinity;
    function appendUntil(boundary) {
      if (boundary >= from) derived.push(compatibleNodePeriod_(towerId, from, boundary));
      from = boundary + 1;
    }
    for (var [start, boundEnd] of boundaries) {
      if (start < from || start > end) continue;
      appendUntil(Math.min(start - 1, scopedThrough));
      if (from < start) appendUntil(start - 1);
      scopedThrough = boundEnd;
    }
    appendUntil(Math.min(scopedThrough, end));
    if (from <= end && from !== Infinity) appendUntil(end);
  }

  for (var period of periods) {
    if (from > through || period.effectiveFrom > through) break;
    var end = period.effectiveThrough ?? Infinity;
    if (end < from) continue;
    if (period.effectiveFrom > from) addGap(period.effectiveFrom - 1);
    from = end + 1;
  }
  if (from <= through && from !== Infinity) addGap(through);
  return { periods: periods.concat(derived).sort((a, b) => a.effectiveFrom - b.effectiveFrom), derived: derived, legacy: legacy };
}

function projectLegacyReferences_(resolved, revisions, baseline, towerId) {
  function bind(revision, timestamp) {
    var period = resolved.derived.find(entry => entry.effectiveFrom <= timestamp &&
      timestamp <= (entry.effectiveThrough ?? Infinity));
    if (!period) return revision;
    var { firmware, coordinateConvention, effectiveFrom, effectiveThrough } = period;
    return { ...revision, towerId: towerId, coordinateConvention: coordinateConvention,
      scope: MeasurementPeriods.referenceScope(resolved.periods, towerId, timestamp),
      measurementPeriod: { firmware, effectiveFrom, effectiveThrough } };
  }

  var result = revisions.map(revision => {
    var from = MonitoringSettings.referenceStart(revision);
    return revision.baseline && revision.scope.startsWith("unprofiled:") &&
      (!revision.coordinateConvention || revision.coordinateConvention === MonitoringSettings.compatibleNode.coordinateConvention) &&
      revision.scope === MeasurementPeriods.referenceScope(resolved.legacy, towerId, from) ? bind(revision, from) : revision;
  });
  // A confirmed legacy reference with a dated start can move into the verified
  // scope without changing its effective time or writing another settings revision.
  if (Number.isFinite(baseline?.effectiveFrom)) {
    var { effectiveFrom, ...angles } = baseline;
    var legacy = bind({ effectiveFrom: effectiveFrom, baseline: angles }, effectiveFrom);
    if (legacy.scope) {
      var index = result.findIndex(revision => revision.effectiveFrom >= effectiveFrom);
      result.splice(index < 0 ? result.length : index, 0, legacy);
    }
  }
  return result;
}

// Run via an editor wrapper. Omitting the date previews a whole-source declaration.
function previewMonitoringSource_(towerId, verifiedStart) {
  var wholeSource = verifiedStart === undefined;
  var verifiedFrom = wholeSource ? 0 : parseMonitoringTimestamp_(verifiedStart);
  if (typeof towerId !== "string" || !towerId.trim() || verifiedFrom === null) {
    throw new TypeError("Provide the exact Tower ID and, for a dated source, an ISO timestamp with +07:00.");
  }

  var source = snapshotScriptProperties_(PropertiesService.getScriptProperties());
  var profileKey = "SENSOR_TELEMETRY_SOURCE:" + towerId;
  var dateKey = "SENSOR_NODE_FIRMWARE_FROM:" + towerId;
  var before = getInclinationConfig_(source, towerId);
  var after = getInclinationConfig_({
    getProperty: name => {
      if (name === profileKey) return wholeSource ? MonitoringSettings.compatibleNode.firmware : null;
      return name === dateKey && !wholeSource ? verifiedStart : source.getProperty(name);
    }
  }, towerId);
  var revisions = readMonitoringRevisions_(source, towerId);
  var references = (revisions ?? []).flatMap(revision => {
    if (!revision.baseline) return [];
    var timestamp = MonitoringSettings.referenceStart(revision);
    var previous = MeasurementPeriods.selectedSettings(before, timestamp, towerId).reference;
    var next = MeasurementPeriods.selectedSettings(after, timestamp, towerId).reference;
    return [{ effectiveFrom: timestamp, storedScope: revision.scope,
      beforeScope: previous?.scope ?? null, afterScope: next?.scope ?? null,
      sameBaseline: JSON.stringify(next?.baseline) === JSON.stringify(revision.baseline) }];
  });
  var periods = after.measurementPeriods ?? [];
  var overlaps = periods.flatMap((period, index) => periods.slice(0, index)
    .filter(previous => (previous.effectiveThrough ?? Infinity) >= period.effectiveFrom)
    .map(previous => ({ previous: previous.firmware, next: period.firmware, effectiveFrom: period.effectiveFrom })));
  return {
    towerId: towerId, verifiedFrom: wholeSource ? null : verifiedFrom, wholeSource: wholeSource,
    beforePeriods: before.measurementPeriods ?? [], afterPeriods: periods, overlaps: overlaps,
    invalidCatalog: after.metadataEditor?.invalid === true, invalidRevisions: revisions === null,
    undatedLegacyBaseline: Boolean(before.baseline && !Number.isFinite(before.baseline.effectiveFrom)),
    references: references
  };
}

function baselineScopesChanged_(revisions, towerId, before, after) {
  return revisions.some(item => item.baseline &&
    MeasurementPeriods.referenceScope(before, towerId, MonitoringSettings.referenceStart(item)) !==
      MeasurementPeriods.referenceScope(after, towerId, MonitoringSettings.referenceStart(item)));
}

function writeMeasurementPeriod_(request, properties, source, towerId, change) {
  var catalog = readMeasurementCatalog_(source, towerId);
  if (catalog.invalid || catalog.sourceInvalid) {
    return monitoringWriteError_("SETTINGS_UNAVAILABLE", "Existing metadata is damaged. Restore the verified catalog or source date, then reload Settings.");
  }
  if (request.revision !== catalog.revision) {
    return monitoringWriteError_("SETTINGS_CONFLICT", "Metadata changed in another session. Reload settings and review the existing periods.");
  }
  var revisions = readMonitoringRevisions_(source, towerId);
  if (revisions === null) {
    return monitoringWriteError_("SETTINGS_UNAVAILABLE", "Restore the verified baseline history before changing measurement periods.");
  }

  var from = change.effectiveFrom;
  var through = change.effectiveThrough ?? Infinity;
  var current = resolvedMeasurementPeriods_(catalog, towerId, revisions);
  var closing;
  if (change.closeOpenPeriod) {
    var open = current.periods.filter(period => period.effectiveThrough === null && period.effectiveFrom < from);
    // A replacement starts at an explicit handover. Closing an open period may not rewrite its observed past.
    if (open.length !== 1 || from <= Date.now() || from - 1000 < open[0].effectiveFrom) {
      return monitoringWriteError_("INVALID_METADATA", "To close an open period, choose a future start after that period’s start.");
    }
    closing = open[0];
  }
  var protectedPeriods = catalog.wholeSource ? catalog.periods : current.periods;
  if (protectedPeriods.some(period => period !== closing &&
      from <= (period.effectiveThrough ?? Infinity) && period.effectiveFrom <= through)) {
    return monitoringWriteError_("METADATA_OVERLAP", "This range overlaps a saved period. Adjust the dates or close the open period at a future handover.");
  }
  var { closeOpenPeriod, ...period } = change;
  var periods = catalog.periods.map(entry => entry === closing ? { ...entry, effectiveThrough: from - 1000 } : entry);
  if (closing && !catalog.periods.includes(closing) && closing.effectiveFrom >= (catalog.verifiedFrom ?? Infinity)) {
    periods.push({ ...closing, effectiveThrough: from - 1000 });
  }
  periods.push({ ...period, towerId: towerId, baseline: null });
  periods.sort((first, second) => first.effectiveFrom - second.effectiveFrom);
  var resolved = resolvedMeasurementPeriods_({ ...catalog, periods: periods }, towerId, revisions);
  if (baselineScopesChanged_(revisions, towerId, current.periods, resolved.periods)) {
    return monitoringWriteError_("METADATA_BASELINE_CONFLICT", "This period changes the scope of a saved baseline. Use a future handover after the saved reference.");
  }
  var serialized = JSON.stringify({ revision: catalog.revision + 1, periods: periods });
  return saveMonitoringProperty_(properties, towerId, measurementCatalogKey_(towerId), serialized);
}

function parseMonitoringTimestamp_(value) {
  var raw = typeof value === "string" ? value.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/.test(raw)) return null;
  var millis = Date.parse(raw);
  return Number.isFinite(millis) && millis >= 0 &&
    new Date(millis + 7 * 3600000).toISOString().slice(0, 19) === raw.slice(0, 19) ? millis : null;
}


function monitoringPropertyKey_(towerId) {
  return "SENSOR_MONITORING_SETTINGS:" + towerId;
}

function monitoringWriteSecret_(source) {
  var secret = source.getProperty("SENSOR_MONITORING_WRITE_SECRET");
  return typeof secret === "string" && secret.length >= 32 &&
    !safeEqual_(secret, source.getProperty("SENSOR_DATA_SHARED_SECRET")) ? secret : null;
}

function readMonitoringRevisions_(source, towerId) {
  var saved = source.getProperty(monitoringPropertyKey_(towerId));
  if (saved === null) return [];
  try {
    return MonitoringSettings.revisions(JSON.parse(saved), towerId);
  } catch (error) {
    return null;
  }
}

function nextSettingsSecond_() {
  // Master timestamps use whole seconds. A saved reference applies starting with the next second.
  return Math.floor(Date.now() / 1000) * 1000 + 1000;
}

function historicalBaselineError_(settings, towerId, scope, policy, monitoring, revisions) {
  var from = settings.baselineEffectiveFrom;
  var confirmation = settings.historicalBaseline;
  if (!confirmation) return "Confirm the baseline values and effective time against the Node or installation records.";
  if (from > Date.now()) return "The historical baseline time must be at or before the current time (UTC+7).";
  if (!policy.firmware) return "The effective time must be inside a verified firmware period for this Tower.";
  if (policy.baseline && (policy.aggregation === "three-records" || from === policy.effectiveFrom)) {
    return "This time belongs to a protected catalog baseline. It cannot be replaced from Settings.";
  }
  var scoped = MonitoringSettings.activeReferences(monitoring.settingsRevisions).filter(item => item.scope === scope);
  if (scoped.some(item => MonitoringSettings.referenceStart(item) === from)) {
    return "A saved baseline already starts at that time. Choose another time or select the existing baseline to correct.";
  }
  if (confirmation.corrects === undefined) return null;
  var matches = MonitoringSettings.activeReferences(revisions).filter(item => item.measurementPeriod &&
    item.scope === scope && MonitoringSettings.referenceStart(item) === confirmation.corrects);
  if (matches.length !== 1 || scope !== MeasurementPeriods.referenceScope(monitoring.measurementPeriods, towerId, confirmation.corrects)) {
    return "The selected baseline is missing or ambiguous in this firmware period. Reload settings and check its original period.";
  }
  var target = matches[0];
  if (JSON.stringify(target.baseline) !== JSON.stringify(settings.baseline)) return "A time correction must retain the saved baseline values. Add a new baseline to enter different values.";
  var low = Math.min(from, confirmation.corrects);
  var high = Math.max(from, confirmation.corrects);
  if (scoped.some(item => {
    var start = MonitoringSettings.referenceStart(item);
    return start !== confirmation.corrects && start >= low && start <= high;
  })) return "A time correction cannot move the baseline past another saved baseline.";
  return null;
}

function writeMonitoringSettings_(request, properties, towerId) {
  var settings = MonitoringSettings.writeChanges(request.changes);
  if (!settings || !Number.isSafeInteger(request.revision) || request.revision < 0) {
    return monitoringWriteError_("INVALID_SETTINGS", "Check the baseline, thresholds or measurement period fields before saving.");
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(MONITORING_SETTINGS_LOCK_TIMEOUT_MS)) {
    return monitoringWriteError_("BUSY", "Another operation is using the write lock. Your settings were not saved.");
  }
  try {
    var source = snapshotScriptProperties_(properties);
    if (!safeEqual_(request.writeToken, monitoringWriteSecret_(source))) {
      return monitoringWriteError_("UNAUTHORIZED", "Settings write access is unavailable.");
    }
    if (settings.period) return writeMeasurementPeriod_(request, properties, source, towerId, settings.period);
    var revisions = readMonitoringRevisions_(source, towerId);
    if (!revisions) return monitoringWriteError_("SETTINGS_UNAVAILABLE", "The saved settings need review in Apps Script.");
    if (request.revision !== revisions.length) {
      return monitoringWriteError_("SETTINGS_CONFLICT", "Settings changed in another session. Reload the latest settings.");
    }

    var effectiveFrom = Math.max(nextSettingsSecond_(), revisions.at(-1)?.effectiveFrom ?? 0);
    var monitoring = getInclinationConfig_(source, towerId);
    if (settings.removeBaselineFrom !== undefined) {
      var removedFrom = settings.removeBaselineFrom;
      var removedScope = MeasurementPeriods.referenceScope(monitoring.measurementPeriods, towerId, removedFrom);
      var appliesToTarget = item => item.scope === removedScope && MonitoringSettings.referenceStart(item) === removedFrom;
      var target = MonitoringSettings.activeReferences(revisions).find(appliesToTarget);
      var matches = MonitoringSettings.activeReferences(monitoring.settingsRevisions).filter(appliesToTarget);
      if (monitoring.metadataEditor?.invalid || !target?.measurementPeriod || matches.length !== 1) {
        return monitoringWriteError_("BASELINE_REMOVAL_CONFLICT", "The selected baseline is missing, protected, or ambiguous. Reload Baseline history before deleting.");
      }
      revisions.push({ effectiveFrom, towerId, scope: removedScope, baselineRemovedFrom: removedFrom });
      if (!MonitoringSettings.revisions(revisions, towerId)) {
        return monitoringWriteError_("BASELINE_REMOVAL_CONFLICT", "The baseline could not be removed from this history. Reload settings and try again.");
      }
      return saveMonitoringProperty_(properties, towerId, monitoringPropertyKey_(towerId), JSON.stringify(revisions));
    }
    var referenceFrom = settings.baselineEffectiveFrom ?? effectiveFrom;
    var scope = MeasurementPeriods.referenceScope(monitoring.measurementPeriods, towerId, referenceFrom);
    var policy = MeasurementPeriods.selectedSettings(monitoring, referenceFrom, towerId).policy;
    if (settings.baseline) {
      var problem = baselineWriteError_(monitoring, towerId, referenceFrom, settings.baseline);
      if (problem) return monitoringWriteError_(problem.code, problem.message);
      if (settings.baselineEffectiveFrom !== undefined) {
        var historyProblem = historicalBaselineError_(settings, towerId, scope, policy, monitoring, revisions);
        if (historyProblem) return monitoringWriteError_("BASELINE_EFFECTIVE_TIME", historyProblem);
      } else if (policy.aggregation === "three-records") {
        return monitoringWriteError_("BASELINE_EFFECTIVE_TIME", "The archived reference is preserved. Select an active Node period.");
      }
    }
    var measurementPeriod = policy.firmware ? { firmware: policy.firmware,
      effectiveFrom: policy.effectiveFrom, effectiveThrough: policy.effectiveThrough } : null;
    var { historicalBaseline, ...edits } = settings;
    revisions.push({ effectiveFrom, ...edits, ...(historicalBaseline?.corrects === undefined ? {} : {
      baselineCorrectionOf: historicalBaseline.corrects
    }), ...(settings.baseline ? {
      scope: scope, towerId: towerId, coordinateConvention: policy.coordinateConvention, measurementPeriod: measurementPeriod
    } : {}) });
    if (!MonitoringSettings.revisions(revisions, towerId)) {
      return monitoringWriteError_("BASELINE_EFFECTIVE_TIME", "The change conflicts with the saved baseline history. Reload settings and check the effective time.");
    }
    return saveMonitoringProperty_(properties, towerId, monitoringPropertyKey_(towerId), JSON.stringify(revisions));
  } finally {
    lock.releaseLock();
  }
}

function saveMonitoringProperty_(properties, towerId, key, serialized) {
  // Keep the verified history intact when a Script Property reaches its 9 KB limit.
  if (encodeURIComponent(serialized).replace(/%[0-9A-F]{2}/g, "x").length > 9000) {
    return monitoringWriteError_("SETTINGS_UNAVAILABLE", "This tower’s saved history has reached the Apps Script property limit.");
  }
  properties.setProperty(key, serialized);
  return jsonResponse_({ ok: true, meta: { action: "write-monitoring", towerId: towerId,
    monitoring: getInclinationConfig_(snapshotScriptProperties_(properties), towerId) } });
}

function baselineWriteError_(monitoring, towerId, timestamp, baseline) {
  if (monitoring.metadataEditor?.invalid) {
    return { code: "SETTINGS_UNAVAILABLE", message: "The metadata catalog or source date is invalid. Check the verified configuration, then reload settings." };
  }
  if (MeasurementPeriods.hasOverlappingPeriods(monitoring.measurementPeriods, towerId, timestamp)) {
    return { code: "BASELINE_COORDINATE_REQUIRED",
      message: "Two measurement periods cover the selected time. Resolve the overlap in Apps Script before saving the baseline." };
  }
  var scope = MeasurementPeriods.referenceScope(monitoring.measurementPeriods, towerId, timestamp);
  var policy = MeasurementPeriods.selectedSettings(monitoring, timestamp, towerId).policy;
  if (scope === null || policy.coordinateConvention === "unknown") {
    return { code: "BASELINE_COORDINATE_REQUIRED",
      message: "No verified X/Y convention covers the selected time. Verify this Tower’s firmware and measurement period in Apps Script." };
  }
  if (policy.coordinateConvention === "roll-principal-pitch" && Math.abs(baseline?.y ?? 0) > 90) {
    return { code: "BASELINE_PITCH_RANGE", message: "This period uses principal Pitch. Enter Y between −90° and 90°." };
  }
  if (baseline?.z != null && (policy.zConvention !== "structural-tilt" || policy.effectiveFrom > timestamp)) {
    return { code: "BASELINE_Z_CONVENTION", message: "Z is not verified as Structural Tilt for this period. Ask an administrator to review the firmware metadata in Apps Script." };
  }
  return null;
}

function monitoringWriteError_(code, message) {
  return jsonResponse_({ ok: false, errorCode: code, error: message });
}

function getInclinationConfig_(source, towerId = TELEMETRY_TOWER_ID) {
  var defaults = GravityTilt.defaults;
  var baseline = null;
  if (towerId === TELEMETRY_TOWER_ID && parseBooleanProperty_(source.getProperty(ALERT_BASELINE_CONFIRMED_PROPERTY), false)) {
    var x = normalizeNumber_(source.getProperty(ALERT_INITIAL_X_PROPERTY), -180, 180);
    var y = normalizeNumber_(source.getProperty(ALERT_INITIAL_Y_PROPERTY), -180, 180);
    var rawEffectiveFrom = source.getProperty(ALERT_BASELINE_EFFECTIVE_FROM_PROPERTY);
    var effectiveFrom = parseMonitoringTimestamp_(rawEffectiveFrom);
    if (x !== null && y !== null && (!rawEffectiveFrom || effectiveFrom !== null)) {
      baseline = { x: x, y: y };
      var z = normalizeNumber_(source.getProperty(ALERT_INITIAL_Z_PROPERTY), 0, 180);
      if (z !== null) baseline.z = z;
      if (effectiveFrom !== null) baseline.effectiveFrom = effectiveFrom;
    }
  }
  var inclination = null;
  try {
    var configured = {
      x: finitePropertyNumber_(source, ALERT_TILT_X_PROPERTY, defaults.x, 0.1, 90),
      y: finitePropertyNumber_(source, ALERT_TILT_Y_PROPERTY, defaults.y, 0.1, 90),
      relativeWarning: finitePropertyNumber_(source, ALERT_RELATIVE_WARNING_PROPERTY, defaults.relativeWarning, 0.1, 180),
      relativeCritical: finitePropertyNumber_(source, ALERT_RELATIVE_CRITICAL_PROPERTY, defaults.relativeCritical, 0.1, 180)
    };
    if (configured.relativeCritical > configured.relativeWarning) inclination = configured;
  } catch (error) {
    // An invalid inclination setting must leave baseline metadata and battery alerts available.
    console.warn("[ALERT][CONFIG] " + error.message);
  }
  var result = { baseline: baseline, inclination: inclination };
  var catalog = readMeasurementCatalog_(source, towerId);
  var writeEnabled = Boolean(monitoringWriteSecret_(source));
  var invalidMetadata = catalog.invalid || catalog.sourceInvalid;
  if (writeEnabled || invalidMetadata || catalog.revision > 0) {
    result.metadataEditor = { revision: catalog.revision, writeEnabled: writeEnabled && !invalidMetadata, invalid: invalidMetadata };
  }
  if (towerId === TELEMETRY_TOWER_ID) {
    var spatialTiltFrom = parseMonitoringTimestamp_(source.getProperty(SENSOR_SPATIAL_TILT_FROM_PROPERTY));
    var coordinateFrom = parseMonitoringTimestamp_(source.getProperty(SENSOR_COORDINATE_FROM_PROPERTY));
    if (spatialTiltFrom !== null) result.spatialTiltFrom = spatialTiltFrom;
    if (coordinateFrom !== null) result.coordinateFrom = coordinateFrom;
  }
  var revisions = readMonitoringRevisions_(source, towerId);
  var resolved = resolvedMeasurementPeriods_(catalog, towerId, revisions ?? []);
  if (resolved.periods.length) result.measurementPeriods = resolved.periods;
  if (revisions === null) {
    // A corrupt archive must never reactivate the legacy reference.
    return { ...result, baseline: null, baselineConfigError: true,
      ...(result.metadataEditor ? { metadataEditor: { ...result.metadataEditor, writeEnabled: false } } : {}) };
  }
  var projected = projectLegacyReferences_(resolved, revisions, baseline, towerId);
  if (projected.length) result.settingsRevisions = projected;
  if (writeEnabled || revisions.length) {
    var previewTime = Math.max(nextSettingsSecond_(), revisions.at(-1)?.effectiveFrom ?? 0);
    var current = MeasurementPeriods.selectedSettings(result, previewTime, towerId);
    var blocker = baselineWriteError_(result, towerId, previewTime);
    result.settings = { writeEnabled: writeEnabled, revision: revisions.length,
      baselineBlocker: blocker?.message,
      baselineHistory: MonitoringSettings.activeReferences(revisions).filter(item => item.measurementPeriod &&
        item.scope === MeasurementPeriods.referenceScope(result.measurementPeriods, towerId, MonitoringSettings.referenceStart(item)))
        .map(item => ({ from: MonitoringSettings.referenceStart(item), firmware: item.measurementPeriod.firmware, baseline: item.baseline })),
      baseline: current.baseline,
      baselineEffectiveFrom: current.reference ? MonitoringSettings.referenceStart(current.reference)
        : current.baseline?.effectiveFrom ?? (current.baseline ? current.policy.effectiveFrom : undefined),
      inclination: current.inclination };
  }
  return result;
}

function snapshotScriptProperties_(properties) {
  // A single service call keeps frequent reads within the PropertiesService budget.
  var snapshot = properties.getProperties();
  return {
    getProperty: function (key) {
      return Object.prototype.hasOwnProperty.call(snapshot, key) ? snapshot[key] : null;
    }
  };
}

function getEmailAlertConfig_(properties) {
  var source = snapshotScriptProperties_(properties || PropertiesService.getScriptProperties());
  var config = {
    ...getInclinationConfig_(source),
    enabled: parseBooleanProperty_(
      source.getProperty(EMAIL_ALERT_ENABLED_PROPERTY),
      false
    ),
    serviceId: String(source.getProperty(EMAILJS_SERVICE_ID_PROPERTY) || "").trim(),
    templateId: String(source.getProperty(EMAILJS_TEMPLATE_ID_PROPERTY) || "").trim(),
    publicKey: String(source.getProperty(EMAILJS_PUBLIC_KEY_PROPERTY) || "").trim(),
    privateKey: String(source.getProperty(EMAILJS_PRIVATE_KEY_PROPERTY) || "").trim(),
    toEmail: String(source.getProperty(EMAIL_ALERT_TO_PROPERTY) || "").trim(),
    sheetId: String(source.getProperty("SENSOR_SHEET_ID") || "").trim(),
    recheckMinutes: finitePropertyNumber_(
      source, ALERT_EMAIL_RECHECK_MINUTES_PROPERTY,
      ALERT_EMAIL_DEFAULT_RECHECK_MINUTES, 1, 525600
    ),
    battery: {
      warning: finitePropertyNumber_(
        source,
        ALERT_BATTERY_WARNING_PROPERTY,
        12.8,
        0,
        24
      ),
      critical: finitePropertyNumber_(
        source,
        ALERT_BATTERY_CRITICAL_PROPERTY,
        10.0,
        0,
        24
      )
    }
  };

  if (config.battery.critical >= config.battery.warning) {
    throw new Error("ALERT_BATTERY_CRITICAL must be lower than ALERT_BATTERY_WARNING.");
  }

  config.configured = Boolean(
    config.serviceId &&
    config.templateId &&
    config.publicKey &&
    config.toEmail
  );
  return config;
}

function setDefaultScriptProperty_(properties, key, value) {
  if (properties.getProperty(key) === null) {
    properties.setProperty(key, value);
  }
}

function parseBooleanProperty_(value, fallback) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return Boolean(fallback);
  }
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function finitePropertyNumber_(properties, key, fallback, minimum, maximum) {
  var raw = properties.getProperty(key);
  var parsed = raw === null || String(raw).trim() === ""
    ? fallback
    : Number(String(raw).trim().replace(",", "."));
  if (!isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(
      key + " must be a finite number from " + minimum + " to " + maximum + "."
    );
  }
  return parsed;
}

function defaultAlertEngineState_() {
  return {
    version: 4,
    channels: null,
    currentLevel: "normal",
    lastEmailSentAt: 0,
    latestReading: null,
    recentMessageIds: []
  };
}

function loadAlertEngineState_(properties) {
  var raw = properties.getProperty(ALERT_ENGINE_STATE_PROPERTY);
  if (!raw) {
    return defaultAlertEngineState_();
  }

  try {
    var parsed = JSON.parse(raw);
    var state = defaultAlertEngineState_();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (parsed.currentLevel === "warning" || parsed.currentLevel === "critical") {
        state.currentLevel = parsed.currentLevel;
      }
      if (parsed.channels && ["normal", "warning", "critical", "unavailable"].includes(parsed.channels.inclination) &&
          ["normal", "warning", "critical", "unavailable"].includes(parsed.channels.battery)) {
        state.channels = { inclination: parsed.channels.inclination, battery: parsed.channels.battery,
          reference: typeof parsed.channels.reference === "string" ? parsed.channels.reference : null };
      }
      state.lastEmailSentAt =
        Number.isFinite(Number(parsed.lastEmailSentAt)) && Number(parsed.lastEmailSentAt) >= 0
          ? Number(parsed.lastEmailSentAt)
          : 0;
      // V2 stored a short list of raw readings. Preserve its latest valid sample and reminder clock.
      var candidates = parsed.latestReading ? [parsed.latestReading] : parsed.readings;
      state.latestReading = latestStoredAlertReading_(candidates);
      state.recentMessageIds = sanitizeRecentMessageIds_(parsed.recentMessageIds);
    }
    return state;
  } catch (error) {
    console.error("[ALERT][STATE] Invalid state JSON; resetting.");
    return defaultAlertEngineState_();
  }
}

function latestStoredAlertReading_(readings) {
  if (!Array.isArray(readings)) return null;
  var latest = null;
  readings.forEach(function (reading) {
    if (GravityTilt.hasAngles(reading) && Number.isFinite(reading.timestampMs) &&
        (reading.z == null || GravityTilt.isAngle(reading.z)) && (reading.battery == null || Number.isFinite(reading.battery)) &&
        (!latest || reading.timestampMs >= latest.timestampMs)) {
      latest = reading;
    }
  });
  return latest;
}

function sanitizeRecentMessageIds_(messageIds) {
  if (!Array.isArray(messageIds)) {
    return [];
  }
  var seen = Object.create(null);
  var normalized = [];
  messageIds.forEach(function (messageId) {
    var value = String(messageId || "").trim();
    if (!value || Object.prototype.hasOwnProperty.call(seen, value)) {
      return;
    }
    seen[value] = true;
    normalized.push(value);
  });
  return normalized.slice(-ALERT_RECENT_MESSAGE_ID_LIMIT);
}

function processTelemetryBatchForEmailAlerts_(telemetryList) {
  var properties = PropertiesService.getScriptProperties();
  var config = getEmailAlertConfig_(properties);
  if (!config.enabled || !config.configured) {
    return false;
  }

  var state = loadAlertEngineState_(properties);
  var queue = loadEmailAlertQueue_(properties);
  var changed = false;

  telemetryList.forEach(function (telemetry) {
    var result = applyTelemetryToAlertState_(telemetry, state, queue, config);
    state = result.state;
    queue = result.queue;
    changed = changed || result.changed;
  });

  persistAlertStateAndQueue_(properties, state, queue);
  return changed;
}

function processTelemetryForEmailAlerts_(telemetry) {
  var properties = PropertiesService.getScriptProperties();
  var config = getEmailAlertConfig_(properties);
  if (!config.enabled || !config.configured) {
    return false;
  }

  var state = loadAlertEngineState_(properties);
  var queue = loadEmailAlertQueue_(properties);
  var result = applyTelemetryToAlertState_(telemetry, state, queue, config);
  persistAlertStateAndQueue_(properties, result.state, result.queue);
  return result.changed;
}

function applyTelemetryToAlertState_(telemetry, state, queue, config) {
  var messageKey = telemetry.towerId + "|" + telemetry.messageId;
  if (state.recentMessageIds.indexOf(messageKey) >= 0) {
    return { state: state, queue: queue, changed: false };
  }

  state.recentMessageIds.push(messageKey);
  if (state.recentMessageIds.length > ALERT_RECENT_MESSAGE_ID_LIMIT) {
    state.recentMessageIds.splice(
      0,
      state.recentMessageIds.length - ALERT_RECENT_MESSAGE_ID_LIMIT
    );
  }

  var now = Date.now();
  var timestampMs = telemetryTimestampMs_(telemetry);
  if (!GravityTilt.isFresh(timestampMs, now) ||
      (state.latestReading && timestampMs < state.latestReading.timestampMs)) {
    return { state: state, queue: queue, changed: false };
  }

  // A different message at the same timestamp can reuse an earlier blank row.
  // Use the Sheet winner, regardless of arrival order.
  if (state.latestReading?.timestampMs === timestampMs) {
    state.latestReading = loadLatestSheetAlertReadings_(config).latestReading;
    return evaluateEmailAlertState_(state, queue, config, now);
  }

  var reading = {
    messageId: String(telemetry.messageId),
    timestampMs: timestampMs,
    date: telemetry.date,
    time: telemetry.time,
    x: telemetry.x,
    y: telemetry.y,
    z: telemetry.z,
    battery: telemetry.battery
  };

  state.latestReading = reading;
  return evaluateEmailAlertState_(state, queue, config, now);
}

function assessCurrentEmailAlert_(state, config, now = Date.now()) {
  var reading = state.latestReading;
  if (!GravityTilt.isFresh(reading?.timestampMs, now)) return null;
  var sample = MeasurementPeriods.evaluate({ ...reading, timestamp: reading.timestampMs }, config, now, TELEMETRY_TOWER_ID);
  var measurement = sample.orientation;
  var inclination = sample.assessment;
  var battery = assessEmailBattery_(reading.battery, config.battery);
  var level = inclination?.level === "critical" || battery.level === "critical"
    ? "critical"
    : inclination?.level === "warning" || battery.level === "warning"
      ? "warning"
      : "normal";
  return {
    reading: reading,
    measurement: measurement,
    structuralTilt: sample.structuralTiltDegrees,
    channels: { inclination: inclination?.level ?? "unavailable", battery: battery.level, reference: sample.referenceKey },
    level: level,
    warnings: buildActiveEmailWarnings_(inclination, battery, config),
    inclination: inclination
  };
}

function evaluateEmailAlertState_(state, queue, config, now) {
  var current = assessCurrentEmailAlert_(state, config, now);
  var previousLevel = state.currentLevel;
  var previous = state.channels;
  var channels = current?.channels ?? { inclination: "normal", battery: "normal", reference: null };
  state.channels = channels;
  state.currentLevel = current ? current.level : "normal";
  if (state.currentLevel === "normal") {
    state.lastEmailSentAt = 0;
    return { state: state, queue: [], changed: false };
  }

  var transition = hasAlertTransition_(previous, previousLevel, channels, state.currentLevel);
  var reminderDue = state.lastEmailSentAt > 0 &&
    now - state.lastEmailSentAt >= config.recheckMinutes * 60 * 1000;
  // A pending/retrying/in-flight email already covers this reminder. A new
  // escalation replaces a pending snapshot so it can be sent immediately.
  var changed = transition ||
    (queue.length === 0 && (state.lastEmailSentAt === 0 || reminderDue));
  if (changed) {
    queue = enqueueEmailAlert_(queue, buildEmailAlertEvent_(
      current.reading, current.measurement, current.structuralTilt, current.warnings, config,
      transition || state.lastEmailSentAt === 0 ? "transition" : "reminder"
    ));
  }
  return { state: state, queue: queue, changed: changed };
}

function hasAlertTransition_(previous, previousLevel, current, currentLevel) {
  if (!previous) return alertEscalated_(previousLevel, currentLevel);
  return alertEscalated_(previous.battery, current.battery) ||
    (["warning", "critical"].includes(current.inclination) && (previous.reference !== current.reference ||
      alertEscalated_(previous.inclination, current.inclination)));
}

function alertEscalated_(before, after) {
  return (after === "warning" || after === "critical") &&
    (before === "normal" || before === "unavailable" || (before === "warning" && after === "critical"));
}

function telemetryTimestampMs_(telemetry) {
  return GravityTilt.timestamp(telemetry.date, telemetry.time);
}

function assessEmailBattery_(voltage, thresholds) {
  if (!Number.isFinite(voltage)) return { active: false, level: "unavailable" };
  var value = voltage;
  if (value < thresholds.critical) {
    return {
      active: true,
      level: "critical",
      value: value,
      threshold: thresholds.critical
    };
  }
  if (value < thresholds.warning) {
    return {
      active: true,
      level: "warning",
      value: value,
      threshold: thresholds.warning
    };
  }
  return {
    active: false,
    level: "normal",
    value: value,
    threshold: thresholds.warning
  };
}

function buildActiveEmailWarnings_(inclination, battery, config) {
  var warnings = [];

  if (inclination && inclination.level !== "normal") {
    warnings.push({
      type: "inclination",
      severity: inclination.level.toUpperCase(),
      title: "Inclination " + titleCase_(inclination.level),
      metric: inclination.axis === "relative" ? "Relative tilt"
        : inclination.axis === "x" ? "X-axis inclination" : "Y-axis inclination",
      value: inclination.value,
      threshold: inclination.threshold,
      criticalThreshold: inclination.criticalThreshold
    });
  }

  if (battery.active) {
    warnings.push({
      type: "battery",
      severity: battery.level.toUpperCase(),
      title: "Battery " + titleCase_(battery.level),
      value: battery.value,
      warningThreshold: config.battery.warning,
      criticalThreshold: config.battery.critical
    });
  }

  return warnings;
}

function buildEmailAlertEvent_(reading, measurement, structuralTilt, warnings, config, reason) {
  var overallSeverity = warnings.some(function (warning) {
    return warning.severity === "CRITICAL";
  }) ? "CRITICAL" : "WARNING";

  var subject;
  if (warnings.length === 1) {
    subject = "[" + warnings[0].severity + "] " +
      TELEMETRY_TOWER_ID + " - " + warnings[0].title;
  } else {
    subject = "[" + overallSeverity + "] " + TELEMETRY_TOWER_ID + " - " +
      warnings.length + " Active Warnings";
  }

  var warningSections = warnings.map(function (warning, index) {
    if (warning.type === "inclination") {
      var lines = [
        (index + 1) + ". " + warning.title,
        warning.metric + " reached " +
          warning.value.toFixed(2) + "°."
      ];
      if (warning.severity === "CRITICAL") {
        lines.push(
          "Critical threshold: " +
          warning.criticalThreshold.toFixed(2) + "° " +
          "(configured threshold " + warning.threshold.toFixed(2) + "°)."
        );
      } else {
        lines.push(
          "Configured threshold: " +
          warning.threshold.toFixed(2) + "°."
        );
      }
      return lines.join("\n");
    }

    if (warning.severity === "CRITICAL") {
      return [
        (index + 1) + ". Battery Critical",
        "Battery voltage dropped to " + warning.value.toFixed(2) + " V.",
        "Safe discharge limit: " +
          warning.criticalThreshold.toFixed(2) + " V."
      ].join("\n");
    }

    return [
      (index + 1) + ". Battery Warning",
      "Battery voltage is low at " + warning.value.toFixed(2) + " V.",
      "Warning range: " +
        warning.criticalThreshold.toFixed(2) + " V to below " +
        warning.warningThreshold.toFixed(2) + " V."
    ].join("\n");
  });

  var detectedAt = reading.date + " " + reading.time;
  var batteryValue = Number.isFinite(reading.battery) ? reading.battery.toFixed(2) : "Unavailable";
  var batteryText = Number.isFinite(reading.battery) ? batteryValue + " V" : batteryValue;
  var message = [
    "TOWER INCLINATION MONITORING SYSTEM",
    "",
    "Tower: " + TELEMETRY_TOWER_ID,
    "Detected: " + detectedAt,
    "Severity: " + overallSeverity,
    "Active warnings: " + warnings.length,
    "Notification: " + (reason === "reminder" ? "Periodic reminder" : "State transition"),
    "",
    warningSections.join("\n\n"),
    "",
    "Current measurements:",
    "Latest X (Roll): " + Number(reading.x).toFixed(2) + "°",
    "Latest Y (Pitch): " + Number(reading.y).toFixed(2) + "°",
    "Latest Z (Structural Tilt): " + formatEmailAngle_(structuralTilt),
    "Absolute tilt: " + formatEmailAngle_(measurement?.absoluteTiltDegrees),
    "Relative tilt: " + formatEmailAngle_(measurement?.relativeTiltDegrees),
    "Battery: " + batteryText
  ].join("\n");

  return {
    id: Utilities.getUuid(),
    reason: reason || "transition",
    status: "pending",
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
    leaseToken: "",
    leaseUntil: 0,
    templateParams: {
      to_email: config.toEmail,
      subject: subject,
      message: message,
      tower_id: TELEMETRY_TOWER_ID,
      detected_at: detectedAt,
      severity: overallSeverity,
      alert_reason: reason || "transition",
      alert_count: String(warnings.length),
      alert_message: warningSections.join("\n\n"),
      absolute_tilt: formatEmailAngle_(measurement?.absoluteTiltDegrees),
      relative_tilt: formatEmailAngle_(measurement?.relativeTiltDegrees),
      current_x: Number(reading.x).toFixed(2),
      current_y: Number(reading.y).toFixed(2),
      current_z: Number.isFinite(structuralTilt) ? structuralTilt.toFixed(2) : "Unavailable",
      battery: batteryValue
    }
  };
}

function formatEmailAngle_(value) {
  return Number.isFinite(value) ? value.toFixed(2) + "°" : "Unavailable";
}

function titleCase_(value) {
  var text = String(value || "");
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

function loadEmailAlertQueue_(properties) {
  var raw = properties.getProperty(ALERT_EMAIL_QUEUE_PROPERTY);
  if (!raw) {
    return [];
  }
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(function (event) {
      return event &&
        typeof event === "object" &&
        typeof event.id === "string" &&
        event.templateParams &&
        typeof event.templateParams === "object";
    }).slice(0, ALERT_EMAIL_QUEUE_LIMIT) : [];
  } catch (error) {
    console.error("[ALERT][QUEUE] Invalid queue JSON; resetting.");
    return [];
  }
}

function enqueueEmailAlert_(queue, event) {
  // Keep a currently sending event so its completion token remains valid,
  // plus at most one pending notification representing the current state.
  var now = Date.now();
  var nextQueue = queue.filter(function (queued) {
    return queued.status === "sending" && Number(queued.leaseUntil || 0) > now;
  }).slice(0, 1);
  nextQueue.push(event);
  return nextQueue;
}

function persistAlertStateAndQueue_(properties, state, queue) {
  var values = {};
  values[ALERT_ENGINE_STATE_PROPERTY] = JSON.stringify(state);
  values[ALERT_EMAIL_QUEUE_PROPERTY] = JSON.stringify(queue);
  properties.setProperties(values);
}

function deliverNextPendingEmailAlert_(refreshFromSheet) {
  var properties = PropertiesService.getScriptProperties();
  var config = getEmailAlertConfig_(properties);
  if (!config.enabled || !config.configured) {
    return { ok: false, skipped: true, reason: "EMAIL_ALERT_DISABLED_OR_NOT_CONFIGURED" };
  }

  var lease = leaseNextEmailAlert_(properties, config, refreshFromSheet);
  if (!lease) {
    return { ok: true, skipped: true, reason: "NO_ELIGIBLE_EMAIL" };
  }

  var sendError = null;
  try {
    sendEmailJsAlert_(config, lease.event.templateParams);
  } catch (error) {
    sendError = error;
  }

  finishEmailAlertLease_(lease.event.id, lease.token, sendError);

  if (sendError) {
    throw sendError;
  }
  return { ok: true, sent: true, eventId: lease.event.id };
}

function leaseNextEmailAlert_(properties, config, refreshFromSheet) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return null;
  }

  try {
    var now = Date.now();
    config = config || getEmailAlertConfig_(properties);
    var state = loadAlertEngineState_(properties);
    if (refreshFromSheet) {
      state.latestReading = loadLatestSheetAlertReadings_(config).latestReading;
    }
    var result = evaluateEmailAlertState_(state, loadEmailAlertQueue_(properties), config, now);
    var queue = result.queue;
    persistAlertStateAndQueue_(properties, result.state, queue);
    console.log("[ALERT][CHECK] " + JSON.stringify({
      source: refreshFromSheet ? "Google Sheets" : "Telemetry",
      currentLevel: state.currentLevel,
      latestSampleAt: state.latestReading ? state.latestReading.date + " " + state.latestReading.time : null,
      recheckMinutes: config.recheckMinutes,
      lastEmailSentAt: state.lastEmailSentAt || null,
      pendingEmails: queue.length
    }));
    // A lease protects against overlapping web requests and timer executions;
    // it is not a cooldown and never suppresses a later state transition.
    if (queue.some(function (event) {
      return event.status === "sending" && Number(event.leaseUntil || 0) > now;
    })) {
      return null;
    }
    // A failed/expired older send may coexist with a newer escalation. Once
    // no send is active, only the latest notification should be delivered.
    queue = queue.slice(-1);
    properties.setProperty(ALERT_EMAIL_QUEUE_PROPERTY, JSON.stringify(queue));
    var eventIndex = -1;
    for (var index = 0; index < queue.length; index += 1) {
      var event = queue[index];
      var nextAttemptAt = Number(event.nextAttemptAt || 0);
      var leaseUntil = Number(event.leaseUntil || 0);
      var eligible = nextAttemptAt <= now &&
        (event.status !== "sending" || leaseUntil <= now);
      if (eligible) {
        eventIndex = index;
        break;
      }
    }
    if (eventIndex < 0) {
      return null;
    }

    var token = Utilities.getUuid();
    var current = assessCurrentEmailAlert_(result.state, config, now);
    // Rebuild on every attempt: never resend stale values from an old event.
    queue[eventIndex].templateParams = buildEmailAlertEvent_(
      current.reading, current.measurement, current.structuralTilt, current.warnings, config, queue[eventIndex].reason
    ).templateParams;
    queue[eventIndex].status = "sending";
    queue[eventIndex].leaseToken = token;
    queue[eventIndex].leaseUntil = now + ALERT_EMAIL_SEND_LEASE_MS;

    properties.setProperty(ALERT_EMAIL_QUEUE_PROPERTY, JSON.stringify(queue));

    return {
      token: token,
      event: JSON.parse(JSON.stringify(queue[eventIndex]))
    };
  } finally {
    lock.releaseLock();
  }
}

function finishEmailAlertLease_(eventId, token, error) {
  var properties = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    console.error("[ALERT][EMAIL] Could not reacquire lock to finish mail lease.");
    return;
  }

  try {
    var queue = loadEmailAlertQueue_(properties);
    var index = queue.findIndex(function (event) {
      return event.id === eventId && event.leaseToken === token;
    });
    if (index < 0) {
      return;
    }

    if (!error) {
      queue.splice(index, 1);
      var state = loadAlertEngineState_(properties);
      if (state.currentLevel !== "normal") {
        state.lastEmailSentAt = Date.now();
      }
      persistAlertStateAndQueue_(properties, state, queue);
      console.log("[ALERT][EMAIL] Sent event " + eventId);
      return;
    }

    var attempts = Number(queue[index].attempts || 0) + 1;
    var backoff = Math.min(
      ALERT_EMAIL_RETRY_MAX_MS,
      ALERT_EMAIL_RETRY_BASE_MS * Math.pow(2, Math.min(attempts - 1, 4))
    );
    queue[index].status = "pending";
    queue[index].attempts = attempts;
    queue[index].nextAttemptAt = Date.now() + backoff;
    queue[index].leaseToken = "";
    queue[index].leaseUntil = 0;
    queue[index].lastError = String(
      error && error.message ? error.message : error
    ).slice(0, 500);
    properties.setProperty(ALERT_EMAIL_QUEUE_PROPERTY, JSON.stringify(queue));
    console.error(
      "[ALERT][EMAIL] Failed event " + eventId +
      "; retry in " + Math.round(backoff / 1000) + "s."
    );
  } finally {
    lock.releaseLock();
  }
}

function sendEmailJsAlert_(config, templateParams) {
  var payload = {
    service_id: config.serviceId,
    template_id: config.templateId,
    user_id: config.publicKey,
    // Also fill the standard variables present in the owner's EmailJS
    // template (including its Reply To field) for tests and real alerts.
    template_params: Object.assign({
      name: "Tower Inclination Monitoring System",
      time: templateParams.detected_at || "",
      email: config.toEmail
    }, templateParams)
  };
  if (config.privateKey) {
    payload.accessToken = config.privateKey;
  }

  var response = UrlFetchApp.fetch(EMAILJS_API_URL, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    followRedirects: true,
    timeoutSeconds: ALERT_EMAIL_FETCH_TIMEOUT_SECONDS
  });

  var status = response.getResponseCode();
  var body = String(response.getContentText() || "");
  if (status < 200 || status >= 300) {
    throw new Error(
      "EmailJS HTTP " + status +
      (body ? ": " + body.slice(0, 500) : "")
    );
  }
  return true;
}

function textOutputIsOk_(textOutput) {
  try {
    return Boolean(
      textOutput &&
      typeof textOutput.getContent === "function" &&
      JSON.parse(textOutput.getContent()).ok === true
    );
  } catch (error) {
    return false;
  }
}


function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
