import { GravityTilt } from "../logic/gravityTilt.js?v=20261220.7";
import { MeasurementPeriods } from "../logic/historyPeriods.js?v=20261220.8";
import { MonitoringSettings } from "../logic/monitoringSettings.js?v=20261220.8";
import { renderTowerSelect, resolveSelectedTowerId } from "../logic/towerSelection.js";

export class MonitoringSettingsEditor {
  constructor(service, documentRef, signal, onTowerChange) {
    this.service = service;
    this.fields = [...documentRef.querySelectorAll("[data-monitoring-value]")];
    this.document = documentRef;
    this.towerSelect = documentRef.getElementById("monitoringTower");
    this.saveButton = documentRef.getElementById("saveMonitoringSettings");
    this.reloadButton = documentRef.getElementById("reloadMonitoringSettings");
    this.status = documentRef.getElementById("monitoringSettingsStatus");
    this.confirmsNode = documentRef.getElementById("confirmCompatibleNode");
    this.towerId = "";
    this.busy = false;
    this.dirty = false;
    this.onTowerChange = onTowerChange;
    this.towerSelect.addEventListener("change", () => this.select(this.towerSelect.value), { signal });
    this.inputs = [...this.fields, this.confirmsNode];
    for (const input of this.inputs) {
      input.addEventListener("input", () => {
        this.dirty = Boolean(this.edits());
        this.status.textContent = "";
        this.updateControls();
      }, { signal });
    }
    this.saveButton.addEventListener("click", () => void this.save(), { signal });
    this.reloadButton.addEventListener("click", () => void this.reload(), { signal });
  }

  open(towers, preferred) {
    this.active = true;
    this.updateTowers(towers, preferred);
  }

  close() {
    this.active = false;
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
    if (towerId !== this.towerId) this.onTowerChange();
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
    this.confirmsNode.checked = false;
    this.settings = monitoring?.settings ?? null;
    for (const field of this.fields) {
      const [group, axis] = field.dataset.monitoringValue.split(".");
      field.value = (this.settings ?? monitoring)?.[group]?.[axis] ?? "";
    }
    this.status.textContent = monitoring?.baselineConfigError
      ? "Baseline configuration error. Restore the verified settings backup in Apps Script."
      : this.settings?.writeEnabled ? ""
        : "Editing is unavailable. Ask an administrator to check the monitoring write service, then reload settings.";
    this.updateControls();
  }

  edits() {
    if (!this.settings?.writeEnabled) return null;
    const draft = {};
    const changedGroups = new Set();
    for (const field of this.fields) {
      const [group, axis] = field.dataset.monitoringValue.split(".");
      const value = field.validity.badInput ? NaN : field.value === "" ? null : field.valueAsNumber;
      (draft[group] ??= {})[axis] = value;
      if (value !== (this.settings[group]?.[axis] ?? null)) changedGroups.add(group);
    }
    if (this.confirmsNode.checked) changedGroups.add("baseline");
    return changedGroups.size ? Object.fromEntries([...changedGroups].map(group => [group, draft[group]])) : null;
  }

  updateControls() {
    const disabled = this.busy || !this.settings?.writeEnabled;
    for (const input of this.inputs) input.disabled = disabled;
    this.saveButton.disabled = disabled || !this.dirty;
    this.reloadButton.disabled = this.busy || !this.towerId;
    this.towerSelect.disabled = this.busy || !this.towerId;
  }

  async reload() {
    if (!this.towerId || this.busy) return;
    this.busy = true;
    this.updateControls();
    try {
      const data = await this.service.fetchReadings({ towerId: this.towerId, force: true });
      this.dirty = false;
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
    const confirmed = this.confirmsNode.checked;
    if (edits?.baseline) {
      if (!confirmed) {
        this.status.textContent = "Confirm the Node’s firmware before saving its baseline.";
        return;
      }
      if (!MonitoringSettings.baseline(edits.baseline) || edits.baseline.z === null) {
        this.status.textContent = "Enter Initial X and Y from −180° to 180° and Initial Z from 0° to 180° using Set baseline on the Node.";
        return;
      }
    }
    const changes = MonitoringSettings.writeChanges({ ...edits, ...(confirmed ? { confirmCompatibleNode: true } : {}) });
    if (!changes) {
      this.status.textContent = "Check the warning limits. Relative Critical must exceed Relative Warning.";
      return;
    }
    this.busy = true;
    this.status.textContent = "Saving settings…";
    this.updateControls();
    try {
      const monitoring = await this.service.saveMonitoringSettings(this.towerId, changes, this.settings.revision);
      this.dirty = false;
      this.loadSnapshot(monitoring);
      this.status.textContent = "Settings saved for " + this.towerId + ". They apply from the next second.";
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
    if (!towerId) throw new Error("Select a tower.");
    const { readings, meta } = await this.service.fetchReadings({ towerId });
    const now = Date.now();
    const reading = readings.reduce((latest, value) =>
      GravityTilt.isFresh(value.timestamp, now) && (!latest || value.timestamp >= latest.timestamp) ? value : latest, null);
    if (!reading || towerId !== this.towerId) throw new Error("No recent MPU6050 reading.");
    const configuration = meta.monitoring ?? {};
    const value = MeasurementPeriods.evaluate(reading, configuration, now, towerId);
    return { x: reading.x, y: reading.y, z: value.structuralTiltDegrees };
  }
}
