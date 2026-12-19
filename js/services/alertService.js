import { ALERT_STATUS } from "../core/constants.js?v=20261220.7";
import { GravityTilt } from "../logic/gravityTilt.js?v=20261220.12";
import { createAlertConfiguration } from "../core/settingsDefaults.js?v=20261220.12";
import { createAlertsFromReadings, summarizeAlerts } from "../logic/alertProcessor.js?v=20261220.12";

import { MeasurementPeriods } from "../logic/historyPeriods.js?v=20261220.12";

export class AlertService {
  constructor(sensorDataService, options = {}) {
    if (!sensorDataService || typeof sensorDataService.fetchReadings !== "function") {
      throw new TypeError("AlertService requires a SensorDataService instance.");
    }
    this.sensorDataService = sensorDataService;
    this.settingsService = options.settingsService || null;
    this.derived = new WeakMap();
  }

  async fetchAlerts(options = {}) {
    const towerId = typeof options.towerId === "string" ? options.towerId.trim() : "";
    if (!towerId) {
      throw new TypeError("Tower ID is required to fetch alerts.");
    }
    const result = await this.sensorDataService.fetchReadings({ ...options, towerId });
    return this.derive(towerId, result);
  }

  fetchHistory(towerId, range, signal) {
    return this.sensorDataService.fetchHistory(towerId, range, signal);
  }

  derive(towerId, result) {
    const monitoring = result.meta?.monitoring;
    const configuration = this.settingsService?.getAlertConfiguration(monitoring)
      ?? createAlertConfiguration(undefined, monitoring);
    const now = Date.now();
    const plausible = result.readings.findLast(reading => GravityTilt.isPlausibleTimestamp(reading.timestamp, now));
    const legacyFreshStart = configuration.baseline && !Number.isFinite(configuration.baseline.effectiveFrom)
      ? result.readings.find(reading => GravityTilt.isFresh(reading.timestamp, now))?.timestamp : null;
    const settingsKey = JSON.stringify([towerId, configuration,
      MeasurementPeriods.archiveRevision(configuration.measurementPeriods, now), plausible?.timestamp, legacyFreshStart]);
    const cached = this.derived.get(result.readings);
    const alerts = cached?.settingsKey === settingsKey ? cached.alerts : createAlertsFromReadings(result.readings, {
      defaultTowerId: towerId,
      now,
      configuration
    });
    this.derived.set(result.readings, { settingsKey, alerts });
    const datedAlerts = Object.freeze(alerts.map(alert => {
      if (alert.status !== ALERT_STATUS.ACTIVE || GravityTilt.isFresh(alert.updatedAt, now)) return alert;
      return Object.freeze({ ...alert, status: ALERT_STATUS.STALE, endedAt: GravityTilt.freshThrough(alert.updatedAt) });
    }));
    return Object.freeze({
      alerts: datedAlerts,
      source: result,
      summary: summarizeAlerts(datedAlerts),
      invalidRows: result.invalidRows,
      meta: result.meta
    });
  }

  subscribe(towerId, listener) {
    return this.sensorDataService.subscribe(towerId, update => {
      listener({ ...update, result: update.result ? this.derive(towerId, update.result) : null });
    });
  }

  destroy() {
    this.derived = new WeakMap();
  }
}
