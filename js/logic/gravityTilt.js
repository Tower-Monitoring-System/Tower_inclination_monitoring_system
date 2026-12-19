export const GravityTilt = (() => {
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
