import { MeasurementPeriods } from "../logic/historyPeriods.js?v=20261220.29";
import { MonitoringSettings } from "../logic/monitoringSettings.js?v=20261220.25";
import { GravityTilt } from "../logic/gravityTilt.js?v=20261220.12";
import { SENSOR_DATA_CONFIG } from "../core/config.js?v=20261220.12";
import { SUPABASE_CONFIG } from "../core/supabaseConfig.js";
import { normalizeSensorListPayload } from "../logic/sensorDataProcessor.js?v=20261220.12";
import { getSupabaseClient } from "./supabaseClient.js?v=20260901.1";

const SETTINGS_BUSY_RETRY_DELAY_MS = 750;

export class SensorDataRequestError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = "SensorDataRequestError";
    this.status = options.status || 0;
    this.code = options.code || "";
  }
}

export class SensorDataService {
  constructor(options = {}) {
    this.config = options.config || SENSOR_DATA_CONFIG;
    this.window = options.windowRef || window;
    this.document = options.documentRef || document;
    this.client = options.client || getSupabaseClient();
    this.fetchImpl = options.fetchImpl || this.window.fetch.bind(this.window);
    this.entries = new Map();
    this.destroyed = false;
    this.resume = () => {
      this.entries.forEach((entry, towerId) => {
        this.clearTimer(entry);
        if (!this.document.hidden && entry.listeners.size) {
          void this.fetchReadings({ towerId, force: true }).catch(() => {});
        }
      });
    };
    this.document.addEventListener("visibilitychange", this.resume);
    this.window.addEventListener("online", this.resume);
  }

  fetchReadings(options = {}) {
    if (this.destroyed || options.signal?.aborted) {
      return Promise.reject(options.signal?.reason || new DOMException("Request cancelled.", "AbortError"));
    }
    const towerId = typeof options.towerId === "string" ? options.towerId.trim() : "";
    const entry = this.entryFor(towerId);
    if (!options.force && entry.result && Date.now() - entry.updatedAt < (this.config.cacheTtlMs ?? 15000)) {
      if (entry.error) return Promise.reject(entry.error);
      return this.waitForResult(Promise.resolve(entry.result), options.signal);
    }
    if (!entry.promise) {
      this.clearTimer(entry);
      entry.controller = new AbortController();
      const writeGeneration = entry.writeGeneration;
      entry.promise = this.performRequest(entry.controller, { towerId }).then(result => {
        if (this.destroyed) throw new DOMException("Service closed.", "AbortError");
        // Preserve unchanged arrays so derived alert/history caches stay valid.
        const previous = entry.result?.readings;
        const same = previous?.length === result.readings.length && previous.every((reading, index) => {
          const next = result.readings[index];
          return ["date", "time", "x", "y", "z", "battery"].every(key => reading[key] === next[key]);
        });
        const saved = entry.monitoring;
        const incoming = result.meta.monitoring;
        const invalidIncoming = incoming?.baselineConfigError || incoming?.metadataEditor?.invalid;
        const preserve = saved && ((incoming && !invalidIncoming && hasNewerRevision(saved, incoming)) ||
          (writeGeneration !== entry.writeGeneration && (invalidIncoming || !incoming)));
        entry.monitoring = preserve ? saved : incoming;
        entry.result = Object.freeze({
          ...result,
          readings: same ? previous : result.readings,
          meta: preserve ? Object.freeze({ ...result.meta, monitoring: saved }) : result.meta
        });
        entry.updatedAt = Date.now();
        entry.failures = 0;
        entry.error = null;
        this.publish(entry, { result: entry.result, error: null });
        return entry.result;
      }).catch(error => {
        if (error?.name !== "AbortError") {
          entry.failures += 1;
          entry.error = error;
          this.publish(entry, { result: entry.result, error });
        }
        throw error;
      }).finally(() => {
        entry.promise = null;
        entry.controller = null;
        this.schedule(towerId, entry);
        this.trimCache();
      });
    }
    return this.waitForResult(entry.promise, options.signal);
  }

  async fetchHistory(towerId, range, signal) {
    const pages = [];
    const invalidRows = [];
    let before = Math.min(range.before, GravityTilt.plausibleThrough(Date.now()) + 1);
    while (before > range.from) {
      signal?.throwIfAborted();
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const requested = { from: range.from, before };
        const page = await this.performRequest(controller, { towerId, range: requested });
        if (page.meta.range?.from !== requested.from || page.meta.range?.before !== requested.before ||
            page.readings.some(reading => reading.timestamp < range.from || reading.timestamp >= before)) {
          throw new SensorDataRequestError("The sensor-data service did not confirm the requested history interval.");
        }
        pages.push(page);
        invalidRows.push(...page.invalidRows);
        if (!page.meta.truncated) break;
        before = page.readings[0]?.timestamp;
        if (!Number.isSafeInteger(before) || before <= range.from) {
          throw new SensorDataRequestError("The sensor-data service returned an invalid history page.");
        }
      } finally {
        signal?.removeEventListener("abort", abort);
      }
    }
    const liveMeta = this.entries.get(towerId)?.result?.meta;
    return Object.freeze({
      readings: Object.freeze(pages.slice().reverse().flatMap(page => page.readings)),
      invalidRows: Object.freeze(invalidRows),
      meta: Object.freeze({ ...(pages[0]?.meta ?? liveMeta), monitoring: liveMeta ? liveMeta.monitoring : pages[0]?.meta.monitoring,
        truncated: false })
    });
  }

  async saveMonitoringSettings(towerId, changes, revision) {
    const options = { towerId, write: { changes, revision } };
    let monitoring;
    try {
      monitoring = await this.performRequest(new AbortController(), options);
    } catch (error) {
      // BUSY confirms the upstream write lock was never acquired. A timeout does not.
      if (error.status !== 503 || error.code !== "BUSY" || this.destroyed) throw error;
      await new Promise(resolve => this.window.setTimeout(resolve, SETTINGS_BUSY_RETRY_DELAY_MS));
      if (this.destroyed) throw error;
      monitoring = await this.performRequest(new AbortController(), options);
    }
    if (this.destroyed) return monitoring;
    const entry = this.entryFor(towerId);
    if (hasNewerRevision(entry.monitoring, monitoring)) return entry.monitoring;
    entry.writeGeneration += 1;
    entry.monitoring = monitoring;
    if (entry.result) {
      entry.result = Object.freeze({
        ...entry.result,
        meta: Object.freeze({ ...entry.result.meta, monitoring })
      });
      entry.error = null;
      this.publish(entry, { result: entry.result, error: null });
    }
    return monitoring;
  }

  entryFor(towerId) {
    if (!this.entries.has(towerId)) {
      this.entries.set(towerId, { result: null, updatedAt: 0, promise: null, monitoring: null, writeGeneration: 0,
        controller: null, timer: null, failures: 0, error: null, listeners: new Set() });
    }
    return this.entries.get(towerId);
  }

  // Cancellation belongs to the waiting page; transport belongs to this service.
  waitForResult(promise, signal) {
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason || new DOMException("Request cancelled.", "AbortError"));
      signal.addEventListener("abort", abort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
      if (signal.aborted) abort();
    });
  }

  subscribe(towerId, listener) {
    const key = String(towerId || "").trim();
    if (!key || this.destroyed) return () => {};
    const entry = this.entryFor(key);
    entry.listeners.add(listener);
    if (entry.result || entry.error) listener({ result: entry.result, error: entry.error });
    if (!this.document.hidden) {
      void this.fetchReadings({ towerId: key }).catch(() => {});
    }
    this.schedule(key, entry);
    return () => {
      entry.listeners.delete(listener);
      if (!entry.listeners.size) this.clearTimer(entry);
    };
  }

  publish(entry, update) {
    entry.listeners.forEach(listener => {
      try { listener(update); }
      catch (error) { this.window.console.error("Sensor update subscriber failed.", error); }
    });
  }

  schedule(towerId, entry) {
    this.clearTimer(entry);
    if (this.destroyed || this.document.hidden || !entry.listeners.size || entry.promise) return;
    if ([401, 403].includes(entry.error?.status)) return;
    const delay = entry.failures ? Math.min(15000, 2000 * 2 ** Math.min(entry.failures - 1, 3))
      : this.config.pollingIntervalMs;
    entry.timer = this.window.setTimeout(() => {
      entry.timer = null;
      void this.fetchReadings({ towerId, force: true }).catch(() => {});
    }, delay);
  }

  clearTimer(entry) {
    if (entry.timer !== null) this.window.clearTimeout(entry.timer);
    entry.timer = null;
  }

  trimCache() {
    const unused = [...this.entries].filter(([, entry]) => !entry.listeners.size && !entry.promise)
      .sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    while (this.entries.size > 8 && unused.length) this.entries.delete(unused.shift()[0]);
  }

  async performRequest(controller, options = {}) {
    const timeoutId = this.window.setTimeout(
      () => controller.abort(new DOMException("Sensor data request timed out.", "TimeoutError")),
      this.config.requestTimeoutMs
    );

    try {
      const { data: sessionData, error: sessionError } = await this.client.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (sessionError || !accessToken) {
        throw new SensorDataRequestError("Your session is no longer available. Please sign in again.", {
          cause: sessionError,
          status: 401
        });
      }

      const baseUrl = SUPABASE_CONFIG.url.replace(/\/$/, "");
      const response = await this.fetchImpl(
        `${baseUrl}/functions/v1/${encodeURIComponent(this.config.edgeFunctionName)}`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${accessToken}`,
            apikey: SUPABASE_CONFIG.publishableKey,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(options.write
            ? { towerId: options.towerId, action: "write-monitoring", ...options.write }
            : { ...(options.towerId ? { towerId: options.towerId } : {}), ...(options.range ? { range: options.range } : {}) }),
          cache: "no-store",
          signal: controller.signal
        }
      );

      let payload;
      try {
        payload = await response.json();
      } catch (error) {
        throw new SensorDataRequestError("The sensor-data service returned an invalid response.", {
          cause: error,
          status: response.status
        });
      }

      if (!response.ok || payload?.ok === false) {
        const message = payload?.errorCode === "BASELINE_HISTORY_FORBIDDEN"
          ? "Only an administrator can change baseline history."
          : response.status === 401 || response.status === 403
          ? (options.write ? "You are not authorized to change monitoring settings." : "You are not authorized to view sensor data.")
          : typeof payload?.error === "string" && payload.error.length <= 220
            ? payload.error
            : "The sensor-data service is temporarily unavailable.";
        throw new SensorDataRequestError(message, { status: response.status, code: payload?.errorCode });
      }

      if (options.write) {
        const monitoring = payload?.ok === true && payload.meta?.action === "write-monitoring" && payload.meta.towerId === options.towerId
          ? readMonitoring(payload.meta.monitoring, options.towerId) : null;
        if (MonitoringSettings.writeRevision(monitoring, options.write.changes) !== options.write.revision + 1) {
          throw new SensorDataRequestError("The server did not confirm the settings update.");
        }
        return monitoring;
      }
      if (options.towerId && payload?.meta?.towerId !== options.towerId) {
        throw new SensorDataRequestError("The sensor-data response did not match the selected tower.");
      }
      let normalized;
      try {
        normalized = normalizeSensorListPayload(payload, this.config.maximumRecords);
      } catch (error) {
        throw new SensorDataRequestError(error.message, { cause: error, code: "INVALID_SENSOR_DATA" });
      }
      return Object.freeze({
        readings: normalized.readings,
        invalidRows: normalized.invalidRows,
        meta: Object.freeze({
          received: Number(payload?.meta?.received) || normalized.readings.length,
          accepted: normalized.readings.length,
          rejected: Number(payload?.meta?.rejected) || normalized.invalidRows.length,
          generatedAt: typeof payload?.meta?.generatedAt === "string"
            ? payload.meta.generatedAt
            : new Date().toISOString(),
          towerId: typeof payload?.meta?.towerId === "string" ? payload.meta.towerId : null,
          truncated: payload?.meta?.truncated === true,
          range: payload?.meta?.range,
          monitoring: readMonitoring(payload?.meta?.monitoring, payload?.meta?.towerId)
        })
      });
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      if (error?.name === "AbortError" || error?.name === "TimeoutError") {
        throw error;
      }
      if (error instanceof SensorDataRequestError) {
        throw error;
      }
      throw new SensorDataRequestError("Unable to connect to the sensor-data service.", {
        cause: error
      });
    } finally {
      this.window.clearTimeout(timeoutId);
    }
  }

  cancelActiveRequest(towerId) {
    this.entries.get(towerId)?.controller?.abort();
  }

  destroy() {
    this.destroyed = true;
    this.document.removeEventListener("visibilitychange", this.resume);
    this.window.removeEventListener("online", this.resume);
    this.entries.forEach(entry => {
      this.clearTimer(entry);
      entry.listeners.clear();
      entry.controller?.abort();
    });
    this.entries.clear();
  }
}

function hasNewerRevision(saved, incoming) {
  return (saved?.settings?.revision ?? 0) > (incoming?.settings?.revision ?? 0) ||
    (saved?.metadataEditor?.revision ?? 0) > (incoming?.metadataEditor?.revision ?? 0);
}

function readMonitoring(monitoring, towerId) {
  if (!monitoring || typeof monitoring !== "object") return null;
  const { baseline, inclination, spatialTiltFrom, coordinateFrom, measurementPeriods, settingsRevisions, settings, metadataEditor } = monitoring;
  const periods = MeasurementPeriods.normalize(measurementPeriods, towerId);
  const revisions = settingsRevisions === undefined ? [] : MonitoringSettings.revisions(settingsRevisions, towerId);
  const baselineConfigError = monitoring.baselineConfigError === true || revisions === null;
  const editor = baselineConfigError ? null : MonitoringSettings.editor(settings);
  const metadata = MonitoringSettings.metadataEditor(metadataEditor);
  const limits = MonitoringSettings.inclination(inclination);
  return Object.freeze({
    towerId,
    baseline: !baselineConfigError && GravityTilt.hasAngles(baseline) ? Object.freeze({
      x: baseline.x, y: baseline.y,
      ...(GravityTilt.isAngle(baseline.z) && baseline.z >= 0 ? { z: baseline.z } : {}),
      ...(Number.isSafeInteger(baseline.effectiveFrom) && baseline.effectiveFrom >= 0
        ? { effectiveFrom: baseline.effectiveFrom } : {})
    }) : null,
    inclination: limits ? Object.freeze(limits) : null,
    ...(Number.isSafeInteger(spatialTiltFrom) && spatialTiltFrom >= 0 ? { spatialTiltFrom } : {}),
    ...(Number.isSafeInteger(coordinateFrom) && coordinateFrom >= 0 ? { coordinateFrom } : {}),
    ...(periods.length ? { measurementPeriods: periods } : {}),
    ...(baselineConfigError ? { baselineConfigError: true } : {}),
    ...(!baselineConfigError && revisions?.length ? { settingsRevisions: revisions } : {}),
    ...(editor ? { settings: editor } : {}),
    ...(metadata ? { metadataEditor: metadata } : {})
  });
}
