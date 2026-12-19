import { GravityTilt } from "../logic/gravityTilt.js?v=20261220.7";
import { MeasurementPeriods } from "../logic/historyPeriods.js?v=20261220.8";
import { MonitoringSettings } from "../logic/monitoringSettings.js?v=20261220.8";
import { renderTowerSelect, resolveSelectedTowerId } from "../logic/towerSelection.js";

const periodTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "medium", hourCycle: "h23"
});

class MeasurementMetadataEditor {
  constructor(documentRef, signal, save) {
    this.document = documentRef;
    const element = id => documentRef.getElementById(id);
    this.list = element("measurementPeriodsList");
    this.status = element("measurementMetadataStatus");
    this.button = element("saveMeasurementMetadata");
    this.inputs = {
      firmware: element("metadataFirmware"),
      effectiveFrom: element("metadataFrom"),
      effectiveThrough: element("metadataThrough"),
      coordinateConvention: element("metadataCoordinates"),
      zConvention: element("metadataZ"),
      aggregation: element("metadataAggregation"),
      closeOpenPeriod: element("metadataCloseOpen")
    };
    for (const input of Object.values(this.inputs)) {
      input.addEventListener("input", () => {
        this.status.textContent = "";
        this.draftRevision ??= this.editor?.revision;
      }, { signal });
    }
    this.button.addEventListener("click", save, { signal });
  }

  clear() {
    this.status.textContent = "";
    this.draftRevision = null;
    for (const [field, input] of Object.entries(this.inputs)) {
      if (field === "closeOpenPeriod") input.checked = false;
      else input.value = field === "aggregation" ? "raw" : "";
    }
  }

  load(monitoring) {
    this.editor = monitoring?.metadataEditor;
    this.periods = this.editor?.invalid ? [] : monitoring?.measurementPeriods ?? [];
    const entries = [...this.periods].sort((a, b) => b.effectiveFrom - a.effectiveFrom).map(period => {
      const row = this.document.createElement("li");
      const end = period.effectiveThrough === null ? "open" : periodTime.format(period.effectiveThrough);
      const coordinate = [...this.inputs.coordinateConvention.options].find(option => option.value === period.coordinateConvention);
      const z = [...this.inputs.zConvention.options].find(option => option.value === period.zConvention);
      row.textContent = `${periodTime.format(period.effectiveFrom)} → ${end} · ${period.firmware} · ${coordinate?.textContent} · Z: ${z?.textContent}${period.aggregation === "three-records" ? " · Paper average" : ""}`;
      return row;
    });
    this.list.replaceChildren(...entries);
    if (!entries.length) {
      const row = this.document.createElement("li");
      row.textContent = this.editor?.invalid ? "Metadata is damaged. Restore the verified catalog." : "No measurement periods declared.";
      this.list.append(row);
    }
  }

  controls(busy) {
    const disabled = busy || !this.editor?.writeEnabled;
    for (const input of Object.values(this.inputs)) input.disabled = disabled;
    this.inputs.closeOpenPeriod.disabled = disabled || !this.periods?.some(period => period.effectiveThrough === null);
    this.button.disabled = disabled;
  }

  draft() {
    const { firmware, coordinateConvention, zConvention, aggregation, effectiveFrom, effectiveThrough, closeOpenPeriod } = this.inputs;
    const timestamp = input => input.value ? Date.parse(input.value + "+07:00") : null;
    return MonitoringSettings.periodChange({
      firmware: firmware.value, coordinateConvention: coordinateConvention.value, zConvention: zConvention.value,
      aggregation: aggregation.value, effectiveFrom: timestamp(effectiveFrom), effectiveThrough: timestamp(effectiveThrough),
      closeOpenPeriod: !closeOpenPeriod.disabled && closeOpenPeriod.checked
    });
  }
}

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
    this.usesVerifiedPeriod = documentRef.getElementById("useVerifiedPeriod");
    this.advanced = documentRef.getElementById("measurementMetadata");
    this.towerId = "";
    this.busy = false;
    this.dirty = false;
    this.onTowerChange = onTowerChange;
    this.metadata = new MeasurementMetadataEditor(documentRef, signal, () => void this.saveMetadata());
    this.towerSelect.addEventListener("change", () => this.select(this.towerSelect.value), { signal });
    for (const input of [...this.fields, this.confirmsNode, this.usesVerifiedPeriod]) {
      input.addEventListener("input", () => {
        if (input === this.confirmsNode && input.checked) this.usesVerifiedPeriod.checked = false;
        if (input === this.usesVerifiedPeriod && input.checked) this.confirmsNode.checked = false;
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
    this.advanced.open = false;
    this.dirty = false;
    this.metadata.clear();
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
    this.usesVerifiedPeriod.checked = false;
    this.settings = monitoring?.settings ?? null;
    this.metadata.load(monitoring);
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
    if (this.confirmsNode.checked || this.usesVerifiedPeriod.checked) changedGroups.add("baseline");
    return changedGroups.size ? Object.fromEntries([...changedGroups].map(group => [group, draft[group]])) : null;
  }

  updateControls() {
    this.metadata.controls(this.busy);
    const disabled = this.busy || !this.settings?.writeEnabled;
    for (const input of [...this.fields, this.confirmsNode, this.usesVerifiedPeriod]) input.disabled = disabled;
    this.saveButton.disabled = this.busy || !this.settings?.writeEnabled || !this.dirty;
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
      this.metadata.clear();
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
    if (edits?.baseline && !confirmed && !this.usesVerifiedPeriod.checked) {
      this.status.textContent = "Confirm the Node’s firmware to save its baseline. For other firmware, use Advanced Settings.";
      return;
    }
    if (edits?.baseline && (!MonitoringSettings.baseline(edits.baseline) || (confirmed && edits.baseline.z === null))) {
      this.status.textContent = confirmed
        ? "Enter Initial X and Y from −180° to 180° and Initial Z from 0° to 180° using Set baseline on the Node."
        : "Enter Initial X and Y from −180° to 180°. Leave Initial Z blank or enter 0° to 180° if Z is verified.";
      return;
    }
    const changes = MonitoringSettings.writeChanges({ ...edits, ...(confirmed ? { confirmCompatibleNode: true } : {}) });
    if (!changes) {
      this.status.textContent = "Check the warning limits. Relative Critical must exceed Relative Warning.";
      return;
    }
    if (changes.baseline && !confirmed && this.settings.baselineBlocker) {
      this.status.textContent = this.settings.baselineBlocker;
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

  async saveMetadata() {
    if (this.busy || !this.metadata.editor?.writeEnabled) return;
    const period = this.metadata.draft();
    if (!period) {
      this.metadata.status.textContent = "Enter firmware, start time, X/Y convention and Z meaning. Paper average requires verified X/Y and an end time.";
      return;
    }
    this.busy = true;
    this.metadata.status.textContent = "Saving measurement period…";
    this.updateControls();
    try {
      const revision = this.metadata.draftRevision ?? this.metadata.editor.revision;
      const monitoring = await this.service.saveMonitoringSettings(this.towerId, { period }, revision);
      this.metadata.clear();
      if (this.dirty) {
        // Leave angles already entered in the form for the operator to review.
        this.settings = monitoring.settings;
        this.status.textContent = "Review the baseline and confirm which firmware the Node uses before saving.";
        this.metadata.load(monitoring);
      } else {
        this.loadSnapshot(monitoring);
      }
      this.metadata.status.textContent = "Measurement period saved.";
    } catch (error) {
      this.metadata.status.textContent = error.message;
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
