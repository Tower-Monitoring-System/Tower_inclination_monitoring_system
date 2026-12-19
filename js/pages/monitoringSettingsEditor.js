import { localDateTime, MONITORING_DATE_TIME } from "../logic/monitoringTime.js";
import { GravityTilt } from "../logic/gravityTilt.js?v=20261220.12";
import { MeasurementPeriods } from "../logic/historyPeriods.js?v=20261220.29";
import { MonitoringSettings } from "../logic/monitoringSettings.js?v=20261220.25";
import { renderTowerSelect, resolveSelectedTowerId } from "../logic/towerSelection.js";

export function latestReferenceSample({ readings, meta }, towerId, now = Date.now()) {
  if (meta.towerId !== towerId) throw new Error("The sensor-data response did not match Tower " + towerId + ".");
  if (!readings.length) {
    throw new Error(meta.rejected ? "The Google Sheet contains no valid sensor rows for " + towerId + "."
      : "The Google Sheet has no sensor readings for " + towerId + ".");
  }

  const monitoring = meta.monitoring;
  if (!monitoring || monitoring.metadataEditor?.invalid) {
    throw new Error("The verified measurement metadata is unavailable for " + towerId + ".");
  }
  // Use the same effective-time scope as a baseline saved now.
  const saveTime = Math.floor(now / 1000) * 1000 + 1000;
  const periods = monitoring.measurementPeriods;
  const scope = MeasurementPeriods.referenceScope(periods, towerId, saveTime);
  const { policy: current } = MeasurementPeriods.selectedSettings(monitoring, saveTime, towerId);
  if (scope === null || !["roll-folded-pitch", "roll-principal-pitch"].includes(current.coordinateConvention)) {
    throw new Error("The current X/Y convention for " + towerId + " is missing or conflicts with another measurement period.");
  }
  if (current.zConvention !== "structural-tilt" || current.effectiveFrom > saveTime) {
    throw new Error("The current firmware has no verified absolute Spatial Tilt Z for " + towerId + ".");
  }

  let latest = null;
  for (const reading of readings) {
    const { timestamp, x, y } = reading;
    if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > now ||
        timestamp < (latest?.timestamp ?? -1) || !GravityTilt.hasAngles(reading) ||
        MeasurementPeriods.referenceScope(periods, towerId, timestamp) !== scope) continue;
    const { policy } = MeasurementPeriods.selectedSettings(monitoring, timestamp, towerId, now);
    if (policy.coordinateConvention !== current.coordinateConvention || policy.zConvention !== "structural-tilt" ||
        (policy.coordinateConvention === "roll-principal-pitch" && Math.abs(y) > 90)) continue;
    const z = GravityTilt.structuralTiltAt(reading, policy.effectiveFrom, now, policy.effectiveThrough);
    if (z !== null) latest = { timestamp, x, y, z };
  }
  if (!latest) throw new Error("No complete absolute X/Y/Z reading is available in the current verified period for " + towerId + ".");
  return latest;
}

const sampleTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "medium", hourCycle: "h23"
});

const baselineSelectionKey = towerId => `tower-monitor.baseline-selection.v1:${towerId}`;

export class MonitoringSettingsEditor {
  constructor(service, documentRef, signal, canEditBaselineHistory) {
    this.service = service;
    this.effectiveTime = documentRef.getElementById("baselineEffectiveTime");
    this.historyFields = documentRef.getElementById("baselineHistoryFields");
    this.historySelect = documentRef.getElementById("baselineHistory");
    this.historyActions = documentRef.getElementById("baselineHistoryActions");
    this.reuseButton = documentRef.getElementById("reuseBaseline");
    this.deleteButton = documentRef.getElementById("deleteBaseline");
    this.canEditBaselineHistory = canEditBaselineHistory;
    this.savedTime = documentRef.getElementById("baselineSavedTime");
    this.fields = [...documentRef.querySelectorAll("[data-monitoring-value]")];
    this.document = documentRef;
    this.towerSelect = documentRef.getElementById("monitoringTower");
    this.saveButton = documentRef.getElementById("saveMonitoringSettings");
    this.reloadButton = documentRef.getElementById("reloadMonitoringSettings");
    this.readButton = documentRef.getElementById("settingsReadValues");
    this.readLabel = this.readButton.querySelector("span");
    this.readStatus = documentRef.getElementById("settingsCurrentValues");
    this.status = documentRef.getElementById("monitoringSettingsStatus");
    this.towerId = "";
    this.reusedFrom = null;
    this.busy = false;
    this.dirty = false;
    this.towerSelect.addEventListener("change", () => this.select(this.towerSelect.value), { signal });
    for (const input of this.fields) {
      input.addEventListener("input", () => {
        this.updateDirty();
        this.status.textContent = "";
        if (input.dataset.monitoringValue.startsWith("baseline.")) this.readStatus.textContent = "";
        this.updateControls();
      }, { signal });
    }
    this.effectiveTime.addEventListener("input", () => {
      this.updateDirty();
      this.status.textContent = "";
      this.updateControls();
    }, { signal });
    this.historySelect.addEventListener("change", () => {
      this.reusedFrom = null;
      this.correction = this.historySelect.value === "" ? null : this.settings.baselineHistory[Number(this.historySelect.value)];
      this.effectiveTime.value = "";
      this.readStatus.textContent = "";
      this.status.textContent = "";
      for (const field of this.fields) {
        const [group, axis] = field.dataset.monitoringValue.split(".");
        if (group === "baseline") field.value = (this.correction?.baseline ?? this.settings.baseline)?.[axis] ?? "";
      }
      this.renderBaselineTime();
      this.updateDirty();
      this.updateControls();
    }, { signal });
    this.saveButton.addEventListener("click", () => void this.save(), { signal });
    this.reuseButton.addEventListener("click", () => this.reuseBaseline(), { signal });
    this.deleteButton.addEventListener("click", () => void this.deleteBaseline(), { signal });
    this.reloadButton.addEventListener("click", () => void this.reload(), { signal });
    this.readButton.addEventListener("click", () => void this.readCurrentTilt(), { signal });
  }

  open(towers, preferred) {
    this.active = true;
    this.updateTowers(towers, preferred);
  }

  close() {
    this.active = false;
    this.referenceRead?.abort();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  updateTowers(towers, preferred) {
    this.towers = towers;
    if (!this.active || this.busy) return;
    const id = resolveSelectedTowerId(towers, this.towerId || preferred);
    renderTowerSelect(this.document, this.towerSelect, towers, id);
    if (id !== this.towerId || !this.unsubscribe) this.select(id);
  }

  select(towerId) {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.readStatus.textContent = "";
    this.towerId = towerId;
    this.dirty = false;
    this.loadSnapshot(null);
    this.status.textContent = towerId ? "Loading settings…" : "Select a tower to configure its reference.";
    if (!towerId) return;
    this.unsubscribe = this.service.subscribe(towerId, ({ result, error }) => {
      if (this.towerId !== towerId || this.busy) return;
      if (error && !result && !this.dirty) {
        this.status.textContent = error.message;
      } else if (result && !this.dirty) {
        this.loadSnapshot(result.meta.monitoring);
      }
    });
  }

  loadSnapshot(monitoring) {
    this.monitoring = monitoring;
    this.settings = monitoring?.settings ?? null;
    this.correction = null;
    this.reusedFrom = null;
    this.savedBaselineFrom = this.readBaselineSelection();
    this.historyFields.hidden = !this.canEditBaselineHistory || !Array.isArray(this.settings?.baselineHistory);
    this.historySelect.replaceChildren(new Option("Add a baseline", ""));
    this.settings?.baselineHistory?.forEach(({ from }, index) => {
      this.historySelect.add(new Option(MONITORING_DATE_TIME.format(from), String(index)));
      if (!this.historyFields.hidden && from === this.savedBaselineFrom) {
        this.correction = this.settings.baselineHistory[index];
        this.historySelect.value = String(index);
      }
    });
    this.effectiveTime.value = "";
    this.renderBaselineTime();
    for (const field of this.fields) {
      const [group, axis] = field.dataset.monitoringValue.split(".");
      const values = group === "baseline" && this.correction ? this.correction.baseline : (this.settings ?? monitoring)?.[group];
      field.value = values?.[axis] ?? "";
    }
    this.status.textContent = monitoring?.baselineConfigError
      ? "Baseline configuration error. Restore the verified settings backup in Apps Script."
      : this.settings?.writeEnabled ? this.settings.baselineBlocker ?? ""
        : "Editing is unavailable. Ask an administrator to check the monitoring write service, then reload settings.";
    this.updateControls();
  }

  renderBaselineTime() {
    const from = this.correction?.from ?? this.settings?.baselineEffectiveFrom;
    this.savedTime.hidden = !Number.isFinite(from);
    const label = this.correction ? "Selected baseline" : "Current baseline effective";
    this.savedTime.textContent = this.savedTime.hidden ? "" : `${label} ${MONITORING_DATE_TIME.format(from)} (UTC+7)`;
  }

  readBaselineSelection() {
    try {
      const saved = this.document.defaultView.localStorage.getItem(baselineSelectionKey(this.towerId));
      const from = saved === null ? null : Number(saved);
      return Number.isSafeInteger(from) && from >= 0 ? from : null;
    } catch {
      return null;
    }
  }

  storeBaselineSelection(from) {
    try {
      const storage = this.document.defaultView.localStorage;
      const key = baselineSelectionKey(this.towerId);
      if (from === null) storage.removeItem(key);
      else storage.setItem(key, String(from));
      this.savedBaselineFrom = from;
      return true;
    } catch {
      return false;
    }
  }

  updateDirty() {
    this.dirty = Boolean(this.edits()) || this.reusedFrom !== null || this.selectionChanged();
  }

  reuseBaseline() {
    if (this.reuseButton.disabled || !this.correction) return;
    this.reusedFrom = this.correction.from;
    this.correction = null;
    this.historySelect.value = "";
    this.effectiveTime.value = "";
    this.renderBaselineTime();
    this.status.textContent = "Enter the verified effective time for these baseline values.";
    this.updateDirty();
    this.updateControls();
    this.effectiveTime.focus();
  }

  selectionChanged() {
    if (this.historyFields.hidden) return false;
    const saved = this.settings.baselineHistory.some(item => item.from === this.savedBaselineFrom)
      ? this.savedBaselineFrom : null;
    return (this.correction?.from ?? null) !== saved;
  }

  edits() {
    if (!this.settings?.writeEnabled) return null;
    const draft = {};
    const changedGroups = new Set();
    for (const field of this.fields) {
      const [group, axis] = field.dataset.monitoringValue.split(".");
      const value = field.validity.badInput ? NaN : field.value === "" ? null : field.valueAsNumber;
      (draft[group] ??= {})[axis] = value;
      const saved = group === "baseline" && this.correction ? this.correction.baseline : this.settings[group];
      if (value !== (saved?.[axis] ?? null)) changedGroups.add(group);
    }
    const explicitTime = this.effectiveTime.value;
    if (explicitTime || this.effectiveTime.validity.badInput) changedGroups.add("baseline");
    if (!changedGroups.size) return null;
    const edits = Object.fromEntries([...changedGroups].map(group => [group, draft[group]]));
    if (explicitTime || this.effectiveTime.validity.badInput) {
      const [date, time] = explicitTime.split("T");
      edits.baselineEffectiveFrom = localDateTime(date, time);
    }
    return edits;
  }

  updateControls() {
    const disabled = this.busy || !this.settings?.writeEnabled;
    for (const input of this.fields) input.disabled = disabled ||
      (Boolean(this.correction) && input.dataset.monitoringValue.startsWith("baseline."));
    this.effectiveTime.disabled = disabled || this.historyFields.hidden;
    this.historySelect.disabled = disabled || this.historyFields.hidden;
    this.historyActions.hidden = this.historyFields.hidden || !this.correction;
    this.deleteButton.disabled = this.reuseButton.disabled = disabled || this.historyActions.hidden;
    this.saveButton.disabled = disabled || !this.dirty;
    this.reloadButton.disabled = this.busy || !this.towerId;
    this.readButton.disabled = this.busy || !this.towerId || this.reusedFrom !== null || Boolean(this.correction || this.effectiveTime.value);
    this.readLabel.textContent = this.referenceRead ? "Reading…" : "Read current values";
    this.readButton.setAttribute("aria-busy", String(Boolean(this.referenceRead)));
    this.towerSelect.disabled = this.busy || !this.towerId;
  }

  async reload() {
    if (!this.towerId || this.busy) return;
    this.busy = true;
    this.updateControls();
    try {
      const data = await this.service.fetchReadings({ towerId: this.towerId, force: true });
      this.dirty = false;
      this.readStatus.textContent = "";
      this.loadSnapshot(data.meta.monitoring);
    } catch (error) {
      this.status.textContent = error.message;
    } finally {
      this.busy = false;
      if (this.active && !this.unsubscribe) this.updateTowers(this.towers);
      this.updateControls();
    }
  }

  async save() {
    if (this.busy || !this.dirty) return;
    const edits = this.edits();
    const historical = edits?.baselineEffectiveFrom !== undefined;
    if (this.reusedFrom !== null && !historical) {
      this.status.textContent = "Enter the verified effective time before saving the new baseline.";
      this.effectiveTime.focus();
      return;
    }
    if (!edits) {
      const saved = this.storeBaselineSelection(this.correction?.from ?? null);
      this.status.textContent = saved ? "Baseline selection saved for this browser." : "This browser could not save the baseline selection.";
      this.updateDirty();
      this.updateControls();
      return;
    }
    if (edits?.baseline && (!MonitoringSettings.baseline(edits.baseline) || (!historical && edits.baseline.z === null))) {
      this.status.textContent = historical
        ? "Enter verified Initial X and Y. Initial Z is optional and must be from 0° to 180° if supplied."
        : "Enter Initial X and Y from −180° to 180° and Initial Z from 0° to 180° using Set baseline on the Node.";
      return;
    }
    if (historical &&
        (!Number.isFinite(edits.baselineEffectiveFrom) || edits.baselineEffectiveFrom > Date.now())) {
      this.status.textContent = "Enter a confirmed baseline time at or before the current time (UTC+7).";
      return;
    }
    if (this.reusedFrom !== null) {
      const source = MeasurementPeriods.selectedSettings(this.monitoring, this.reusedFrom, this.towerId).policy;
      const target = MeasurementPeriods.selectedSettings(this.monitoring, edits.baselineEffectiveFrom, this.towerId).policy;
      if (!target.firmware || source.coordinateConvention !== target.coordinateConvention) {
        this.status.textContent = "Enter a time in a verified period with the same X/Y convention, or add baseline values measured for that period.";
        return;
      }
    }
    const changes = MonitoringSettings.writeChanges(historical ? { ...edits, historicalBaseline: {
      confirmed: true, ...(this.correction ? { corrects: this.correction.from } : {})
    } } : edits);
    if (!changes) {
      this.status.textContent = "Check the warning limits. Relative Critical must exceed Relative Warning.";
      return;
    }
    const historyNotice = changes.historicalBaseline?.corrects !== undefined ? " Historical baseline time corrected."
      : historical ? " Historical baseline added." : "";
    const selection = historical && (this.correction || this.reusedFrom !== null) ? changes.baselineEffectiveFrom
      : this.selectionChanged() ? this.correction?.from ?? null : undefined;
    await this.writeSettings(changes, "Saving settings…", `Settings saved for ${this.towerId}.${historyNotice}`, selection);
  }

  async deleteBaseline() {
    if (this.deleteButton.disabled || !this.correction) return;
    const { from } = this.correction;
    const time = MONITORING_DATE_TIME.format(from);
    if (!this.document.defaultView.confirm(`Delete the ${time} (UTC+7) baseline for ${this.towerId}? Physical Tilt for affected readings may change.`)) return;
    await this.writeSettings({ removeBaselineFrom: from }, "Deleting baseline…", `Baseline deleted for ${this.towerId}.`,
      from === this.savedBaselineFrom ? null : undefined);
    if (this.active && this.historyActions.hidden) this.historySelect.focus();
  }

  async writeSettings(changes, pendingMessage, successMessage, selection) {
    this.busy = true;
    this.status.textContent = pendingMessage;
    this.updateControls();
    try {
      const monitoring = await this.service.saveMonitoringSettings(this.towerId, changes, this.settings.revision);
      const selectionSaved = selection === undefined || this.storeBaselineSelection(selection);
      this.dirty = false;
      this.readStatus.textContent = "";
      this.loadSnapshot(monitoring);
      this.status.textContent = selectionSaved ? successMessage : `${successMessage} This browser could not save the baseline selection.`;
    } catch (error) {
      this.status.textContent = error.message;
    } finally {
      this.busy = false;
      if (this.active && !this.unsubscribe) this.updateTowers(this.towers);
      this.updateControls();
    }
  }

  async readCurrentTilt() {
    const towerId = this.towerId;
    if (!towerId || this.readButton.disabled) return;
    const controller = new AbortController();
    this.referenceRead = controller;
    this.busy = true;
    this.status.textContent = "";
    this.readStatus.textContent = "Reading the latest absolute angles for " + towerId + "…";
    this.updateControls();
    try {
      const result = await this.service.fetchReadings({ towerId, force: true, signal: controller.signal });
      if (controller.signal.aborted || !this.active || this.towerId !== towerId) return;
      const sample = latestReferenceSample(result, towerId);
      if (!this.dirty) this.loadSnapshot(result.meta.monitoring);
      for (const field of this.fields) {
        const [group, axis] = field.dataset.monitoringValue.split(".");
        if (group === "baseline") field.value = String(sample[axis]);
      }
      this.dirty = Boolean(this.edits());
      this.readStatus.textContent = "Sample read · " + towerId + " · Measured " + sampleTime.format(sample.timestamp) +
        " (UTC+7)." + (this.dirty ? " Review the values before selecting Save." : "");
    } catch (error) {
      this.readStatus.textContent = controller.signal.aborted ? "" :
        error.name === "TimeoutError" ? "The sensor-data request timed out for " + towerId + "." : error.message;
    } finally {
      this.referenceRead = null;
      this.busy = false;
      if (this.active && !this.unsubscribe) this.updateTowers(this.towers);
      this.updateControls();
    }
  }
}
