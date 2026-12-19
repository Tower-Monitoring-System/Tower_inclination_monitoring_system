import {
  ALERT_SEVERITY,
  ALERT_STATUS,
  ALERT_TYPE
} from "../core/constants.js?v=20261220.7";
import { createAlertConfiguration } from "../core/settingsDefaults.js?v=20261220.12";
import { GravityTilt } from "./gravityTilt.js?v=20261220.12";

import { monitoringRange } from "./monitoringTime.js";
import { MeasurementPeriods } from "./historyPeriods.js?v=20261220.25";

const VALID_TYPES = new Set(["all", ...Object.values(ALERT_TYPE)]);
const VALID_SEVERITIES = new Set(["all", ...Object.values(ALERT_SEVERITY)]);
const VALID_SORTS = new Set(["newest", "oldest"]);

function hashAlertKey(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(7, "0");
}

function createAlertId(towerId, type, timestamp) {
  return `ALT-${hashAlertKey(`${towerId}|${type}|${timestamp}`)}`;
}

function severityRank(severity) {
  return severity === ALERT_SEVERITY.CRITICAL ? 2 : severity === ALERT_SEVERITY.WARNING ? 1 : 0;
}

function batterySeverity(voltage, thresholds) {
  if (voltage < thresholds.critical) {
    return ALERT_SEVERITY.CRITICAL;
  }
  if (voltage < thresholds.warning) {
    return ALERT_SEVERITY.WARNING;
  }
  return null;
}

function alertMessage(type, severity, measurement, threshold, axis) {
  if (type === ALERT_TYPE.BATTERY) {
    const level = severity === ALERT_SEVERITY.CRITICAL ? "critically low" : "low";
    return `Battery voltage is ${level} at ${measurement.toFixed(2)} V (threshold ${threshold.toFixed(2)} V).`;
  }
  const level = severity === ALERT_SEVERITY.CRITICAL ? "critical" : "warning";
  const metric = axis === "relative" ? "Relative tilt" : `${axis.toUpperCase()}-axis inclination`;
  return `${metric} reached ${level} level at ${measurement.toFixed(2)}° (threshold ${threshold.toFixed(2)}°).`;
}

function resolvedMessage(type, measurement) {
  return type === ALERT_TYPE.BATTERY
    ? `Battery voltage recovered to ${measurement.toFixed(2)} V.`
    : `Tower inclination returned to ${measurement.toFixed(2)}° within the safe range.`;
}

function createAlert({ towerId, type, reading, severity, measurement, threshold, axis }) {
  return {
    id: createAlertId(towerId, type, reading.timestamp),
    towerId,
    type,
    message: alertMessage(type, severity, measurement, threshold, axis),
    timestamp: reading.timestamp,
    updatedAt: reading.timestamp,
    resolvedAt: null,
    severity,
    peakSeverity: severity,
    status: ALERT_STATUS.ACTIVE,
    measurement,
    threshold,
    axis: axis || null,
    endedAt: null,
    transitions: [{ timestamp: reading.timestamp, severity, status: ALERT_STATUS.ACTIVE,
      measurement, threshold, axis, message: alertMessage(type, severity, measurement, threshold, axis) }]
  };
}

function updateOpenAlert(alert, reading, severity, measurement, threshold, axis) {
  const changed = alert.severity !== severity;
  alert.updatedAt = reading.timestamp;
  alert.severity = severity;
  alert.message = alertMessage(alert.type, severity, measurement, threshold, axis);
  alert.measurement = measurement;
  alert.threshold = threshold;
  alert.axis = axis || null;
  if (changed) recordTransition(alert, reading.timestamp);
  if (severityRank(severity) > severityRank(alert.peakSeverity)) {
    alert.peakSeverity = severity;
  }
}

function resolveOpenAlert(alert, reading, measurement) {
  alert.updatedAt = reading.timestamp;
  alert.resolvedAt = reading.timestamp;
  alert.endedAt = reading.timestamp;
  alert.status = ALERT_STATUS.RESOLVED;
  alert.severity = ALERT_SEVERITY.RESOLVED;
  alert.measurement = measurement;
  alert.message = resolvedMessage(alert.type, measurement);
  recordTransition(alert, reading.timestamp);
}

function recordTransition(alert, timestamp, reason) {
  const { severity, status, measurement, threshold, axis, message } = alert;
  alert.transitions.push({ timestamp, severity, status, measurement, threshold, axis, message, reason });
}

function markStale(alert, nextReferenceAt = Infinity) {
  const expiresAt = GravityTilt.freshThrough(alert.updatedAt) + 1;
  alert.endedAt = Math.min(nextReferenceAt, expiresAt);
  alert.status = ALERT_STATUS.STALE;
  recordTransition(alert, alert.endedAt, expiresAt <= nextReferenceAt ? "reading-expired" : "reference-changed");
}

export function expireAlert(alert, now) {
  if (alert.status !== ALERT_STATUS.ACTIVE || GravityTilt.isFresh(alert.updatedAt, now)) return alert;
  const expired = { ...alert, transitions: [...alert.transitions] };
  markStale(expired);
  Object.freeze(expired.transitions.at(-1));
  Object.freeze(expired.transitions);
  return Object.freeze(expired);
}

function uniqueChronologicalReadings(readings, now) {
  const unique = new Map();
  readings.forEach((reading) => {
    if (!GravityTilt.hasAngles(reading) || !GravityTilt.isPlausibleTimestamp(reading.timestamp, now)) return;
    const key = [reading.towerId || reading.stationId || "", reading.timestamp].join("|");
    unique.set(key, reading);
  });
  return [...unique.values()].sort((left, right) => left.timestamp - right.timestamp);
}

export function createAlertsFromReadings(readings, options = {}) {
  if (!Array.isArray(readings)) {
    throw new TypeError("Alert processing requires an array of sensor readings.");
  }

  const configuration = options.configuration || createAlertConfiguration();
  const defaultTowerId = typeof options.defaultTowerId === "string" && options.defaultTowerId.trim()
    ? options.defaultTowerId.trim()
    : "Sensor tower";
  const maximumAlerts = Number.isInteger(options.maximumAlerts) && options.maximumAlerts > 0 ? options.maximumAlerts : Infinity;
  const openAlerts = new Map();
  const inclinationScopes = new Map();
  const alerts = [];

  const now = options.now ?? Date.now();
  const chronological = uniqueChronologicalReadings(readings, now);
  const projected = MeasurementPeriods.projectHistoricalReadings(chronological, configuration.measurementPeriods, now, defaultTowerId, configuration.settingsRevisions);
  projected.forEach((reading) => {
    const towerId = (reading.towerId || reading.stationId || defaultTowerId).trim();
    const { assessment: inclination, scope } = MeasurementPeriods.evaluate(reading, configuration, now, towerId);
    const archived = Boolean(reading.averageSampleCount);
    const previous = inclinationScopes.get(towerId);
    if (!previous || previous.scope !== scope || previous.archived !== archived) {
      // A change of reference is not a recovery or continuation of the previous alert.
      const key = `${towerId}|${ALERT_TYPE.INCLINATION}`;
      const open = openAlerts.get(key);
      if (open) markStale(open, reading.timestamp);
      openAlerts.delete(key);
      inclinationScopes.set(towerId, { scope, archived });
    }
    const measurements = [];
    if (Number.isFinite(reading.battery)) {
      measurements.push({
        type: ALERT_TYPE.BATTERY,
        value: reading.battery,
        severity: batterySeverity(reading.battery, configuration.battery),
        threshold: reading.battery < configuration.battery.critical
          ? configuration.battery.critical
          : configuration.battery.warning,
        axis: null
      });
    }
    if (inclination) {
      measurements.push({
        type: ALERT_TYPE.INCLINATION,
        value: inclination.value,
        severity: inclination.level === "normal" ? null : inclination.level,
        threshold: inclination.level === "critical" ? inclination.criticalThreshold : inclination.threshold,
        axis: inclination.axis
      });
    }

    measurements.forEach(({ type, value, severity, threshold, axis }) => {
      const eventKey = `${towerId}|${type}`;
      let openAlert = openAlerts.get(eventKey);
      if (openAlert && !GravityTilt.isFresh(openAlert.updatedAt, reading.timestamp)) {
        markStale(openAlert);
        openAlerts.delete(eventKey);
        openAlert = null;
      }
      if (severity) {
        if (openAlert) {
          updateOpenAlert(openAlert, reading, severity, value, threshold, axis);
        } else {
          const alert = createAlert({ towerId, type, reading, severity, measurement: value, threshold, axis });
          alerts.push(alert);
          openAlerts.set(eventKey, alert);
        }
      } else if (openAlert) {
        resolveOpenAlert(openAlert, reading, value);
        openAlerts.delete(eventKey);
      }
    });
  });

  return Object.freeze(alerts.slice(-maximumAlerts).map(alert => {
    alert.transitions = Object.freeze(alert.transitions.map(Object.freeze));
    return Object.freeze(alert);
  }));
}

export function summarizeAlerts(alerts) {
  return Object.freeze({
    total: alerts.length,
    critical: alerts.filter(
      (alert) => alert.status === ALERT_STATUS.ACTIVE && alert.severity === ALERT_SEVERITY.CRITICAL
    ).length,
    battery: alerts.filter(
      (alert) => alert.status === ALERT_STATUS.ACTIVE && alert.type === ALERT_TYPE.BATTERY
    ).length,
    inclination: alerts.filter(
      (alert) => alert.status === ALERT_STATUS.ACTIVE && alert.type === ALERT_TYPE.INCLINATION
    ).length
  });
}

function alertInRange(alert, range, now) {
  alert = expireAlert(alert, now);
  if (!GravityTilt.isPlausibleTimestamp(range.from, now) || alert.timestamp >= range.before || (alert.endedAt !== null && alert.endedAt < range.from)) return null;
  if (range.before === Infinity) return alert;
  const transitions = alert.transitions.filter(change => change.timestamp < range.before);
  const last = transitions.at(-1);
  const peakSeverity = transitions.some(change => change.severity === ALERT_SEVERITY.CRITICAL)
    ? ALERT_SEVERITY.CRITICAL : ALERT_SEVERITY.WARNING;
  const latestInRange = alert.updatedAt < range.before;
  return {
    ...alert,
    ...(latestInRange ? {} : { measurement: last.measurement, threshold: last.threshold, axis: last.axis, message: last.message }),
    severity: last.severity,
    status: last.status,
    resolvedAt: last.status === ALERT_STATUS.RESOLVED ? last.timestamp : null,
    updatedAt: latestInRange ? alert.updatedAt : last.timestamp,
    peakSeverity,
    transitions
  };
}

export function summarizeAlertHistory(alerts) {
  return {
    total: alerts.length,
    critical: alerts.filter(alert => alert.peakSeverity === ALERT_SEVERITY.CRITICAL).length,
    battery: alerts.filter(alert => alert.type === ALERT_TYPE.BATTERY).length,
    inclination: alerts.filter(alert => alert.type === ALERT_TYPE.INCLINATION).length
  };
}

export function filterAndSortAlerts(alerts, filters = {}) {
  const type = VALID_TYPES.has(filters.type) ? filters.type : "all";
  const severity = VALID_SEVERITIES.has(filters.severity) ? filters.severity : "all";
  const sort = VALID_SORTS.has(filters.sort) ? filters.sort : "newest";
  const multiplier = sort === "oldest" ? 1 : -1;
  const range = monitoringRange(filters.time ?? { period: "all" });
  if (!range) return [];

  const now = filters.now ?? Date.now();
  return alerts
    .filter(alert => type === "all" || alert.type === type)
    .map(alert => alertInRange(alert, range, now))
    .filter(alert => alert && (severity === "all" ||
      (severity === ALERT_SEVERITY.RESOLVED ? alert.status === ALERT_STATUS.RESOLVED
        : alert.transitions.some(change => change.severity === severity))))
    .sort((left, right) => (left.updatedAt - right.updatedAt || left.timestamp - right.timestamp) * multiplier);
}

export function paginateAlerts(alerts, requestedPage, pageSize) {
  const safePageSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 10;
  const pageCount = Math.max(1, Math.ceil(alerts.length / safePageSize));
  const page = Math.min(Math.max(1, Number(requestedPage) || 1), pageCount);
  const startIndex = (page - 1) * safePageSize;
  return Object.freeze({
    page,
    pageCount,
    startIndex,
    endIndex: Math.min(startIndex + safePageSize, alerts.length),
    rows: alerts.slice(startIndex, startIndex + safePageSize)
  });
}
