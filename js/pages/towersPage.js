import { MONITORING_DATE_TIME, monitoringRange } from "../logic/monitoringTime.js";
import { HistoryRangeLoader } from "../services/historyRangeLoader.js";
import { createAlertConfiguration } from "../core/settingsDefaults.js?v=20261220.12";
import { TowerTrendChart } from "../components/TowerTrendChart.js?v=20261220.20";
import { TowerVectorChart } from "../components/TowerVectorChart.js?v=20261220.23";
import { GravityTilt } from "../logic/gravityTilt.js?v=20261220.12";
import { MeasurementPeriods } from "../logic/historyPeriods.js?v=20261220.29";
import { TOWERS_CONFIG } from "../core/config.js?v=20261220.12";
import {
  createTowerViewModel,
  latestFreshTowerReading,
  localIsoDate,
  mergeTowerReadings,
  normalizeTowerReading,
  shiftLocalDate
} from "../logic/towerMonitoringProcessor.js?v=20261220.29";

const STATUS_LABELS = Object.freeze({
  normal: "Stable",
  warning: "Warning",
  alert: "Critical"
});

const BASELINE_LABELS = {
  "not-set": "Baseline not set",
  "before-effective": "Baseline not yet effective",
  undated: "Baseline date unavailable",
  "metadata-incompatible": "Measurement metadata incompatible",
  "outside-baseline-period": "No baseline for this measurement period",
  "configuration-error": "Baseline configuration error",
  "sync-error": "Baseline sync unavailable"
};

export class TowersPage {
  constructor(options = {}) {
    this.config = options.config || TOWERS_CONFIG;
    this.document = options.documentRef || document;
    this.window = options.windowRef || window;
    this.onToast = typeof options.onToast === "function" ? options.onToast : () => {};
    this.historyService = options.historyService || null;
    this.towerRegistry = options.towerRegistryService || null;
    this.settingsService = options.settingsService || null;
    this.abortController = new AbortController();
    this.registryState = this.towerRegistry?.getState() || { towers: [], initialized: true, error: null };
    this.historyByTower = new Map();
    this.historyLoadedTowerIds = new Set();
    this.historyErrors = new Map();
    this.monitoringByTower = new Map();
    this.onMonitoringChange = options.onMonitoringChange;
    this.historyInvalidRows = new Map();
    this.historyLoadingTowerId = "";
    this.historyRequest = null;
    this.historyRequestSequence = 0;
    this.selectedTowerId = "";
    this.period = "day";
    this.day = localIsoDate();
    this.month = this.day.slice(0, 7);
    this.customStart = shiftLocalDate(this.day, -2);
    this.customEnd = this.day;
    this.filterTouched = false;
    this.active = false;
    this.archive = new HistoryRangeLoader(this.historyService?.fetchHistory?.bind(this.historyService), () => this.render());
    this.refreshing = false;
    this.refreshPromise = null;
    this.elements = this.collectElements();
    this.trendChart = new TowerTrendChart(this.document, this.window);
    this.vectorChart = new TowerVectorChart(this.document, this.window);

    this.bindEvents();
    this.unsubscribeRegistry = this.towerRegistry?.subscribe(
      (state) => this.handleRegistryState(state),
      { immediate: false }
    );
    this.unsubscribeSettings = this.settingsService?.subscribe(
      () => this.render(),
      { immediate: false }
    );
    this.syncRegisteredTowers();
    this.watchSelectedTower();
    this.render();
  }

  collectElements() {
    const byId = (id) => this.document.getElementById(id);
    return {
      page: byId("towersPage"),
      towerSelect: byId("towerSelect"),
      selectedName: byId("towerSelectedName"),
      selectedId: byId("towerSelectedId"),
      selectedLocation: byId("towerSelectedLocation"),
      selectedStatus: byId("towerSelectedStatus"),
      liveNote: byId("towerLiveNote"),
      batteryValue: byId("towerCurrentBattery"),
      xValue: byId("towerCurrentX"),
      yValue: byId("towerCurrentY"),
      zValue: byId("towerCurrentZ"),
      resultantValue: byId("towerResultant"),
      xCard: byId("towerXCard"),
      yCard: byId("towerYCard"),
      resultantCard: byId("towerResultantCard"),
      rangePicker: byId("towerRangePicker"),
      dayPicker: byId("towerDayPicker"),
      monthPicker: byId("towerMonthPicker"),
      customPickers: byId("towerCustomPickers"),
      customStart: byId("towerCustomStart"),
      customEnd: byId("towerCustomEnd"),
      refreshButton: byId("towerRefreshButton"),
      errorBanner: byId("towerErrorBanner"),
      errorMessage: byId("towerErrorMessage"),
      emptyState: byId("towerEmptyState"),
      emptyTitle: byId("towerEmptyTitle"),
      emptyDescription: byId("towerEmptyDescription"),
      content: byId("towerMonitoringContent"),
      trendLoading: byId("towerTrendLoading"),
      vectorLoading: byId("towerVectorLoading"),
      vectorX: byId("towerVectorX"),
      vectorY: byId("towerVectorY"),
      vectorZ: byId("towerVectorZ"),
      vectorResultant: byId("towerVectorResultant"),
      direction: byId("towerDirection"),
      absoluteDirection: byId("towerAbsoluteDirection"),
      angle: byId("towerAngle"),
      absoluteTilt: byId("towerAbsoluteTilt"),
      assessment: byId("towerTiltAssessment"),
      lastReading: byId("towerLastReading"),
      orientationSource: byId("towerOrientationSource"),
      baselineLegend: byId("towerBaselineLegend"),
      liveStatus: byId("towerLiveStatus")
    };
  }

  listen(element, eventName, callback) {
    element?.addEventListener(eventName, callback, { signal: this.abortController.signal });
  }

  bindEvents() {
    this.listen(this.elements.towerSelect, "change", (event) => this.changeTower(event.target.value));
    this.document.querySelectorAll("[data-tower-period]").forEach((button) => {
      this.listen(button, "click", () => this.changePeriod(button.dataset.towerPeriod));
    });
    this.listen(this.elements.dayPicker, "change", (event) => {
      if (event.target.value) {
        this.day = event.target.value;
        this.filterTouched = true;
        this.render();
      }
    });
    this.listen(this.elements.monthPicker, "change", (event) => {
      if (event.target.value) {
        this.month = event.target.value;
        this.filterTouched = true;
        this.render();
      }
    });
    this.listen(this.elements.customStart, "change", () => this.changeCustomRange());
    this.listen(this.elements.customEnd, "change", () => this.changeCustomRange());
    this.listen(this.elements.refreshButton, "click", () => this.refresh());
  }

  handleRegistryState(state) {
    const previousTowerId = this.selectedTowerId;
    this.registryState = state;
    this.syncRegisteredTowers();
    if (previousTowerId !== this.selectedTowerId) this.watchSelectedTower();
    this.render();
    if (this.active && this.selectedTowerId && !this.historyLoadedTowerIds.has(this.selectedTowerId)) {
      void this.refreshHistoricalReadings({ automatic: true });
    }
  }

  syncRegisteredTowers() {
    const stations = this.sortedStations();
    const stationIds = new Set(stations.map((station) => station.id));
    [...this.historyByTower.keys()].forEach((towerId) => {
      if (!stationIds.has(towerId)) {
        this.historyByTower.delete(towerId);
        this.historyLoadedTowerIds.delete(towerId);
        this.historyErrors.delete(towerId);
        this.monitoringByTower.delete(towerId);
        this.historyInvalidRows.delete(towerId);
      }
    });

    if (!stationIds.has(this.selectedTowerId)) {
      const previousTowerId = this.selectedTowerId;
      this.selectedTowerId = stations[0]?.id || "";
      this.filterTouched = false;
      if (previousTowerId && this.historyLoadingTowerId === previousTowerId) {
        this.cancelHistoryRequest();
      }
      this.followLatestDate();
    }
  }

  sortedStations() {
    if (!this.towerRegistry) {
      return [...(this.state.stations || [])].sort((left, right) => left.id.localeCompare(right.id));
    }
    return [...(this.registryState.towers || [])]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((tower) => ({
        ...tower,
        online: this.historyLoadedTowerIds.has(tower.id)
          && !this.historyErrors.has(tower.id)
          && (this.historyByTower.get(tower.id)?.length || 0) > 0
      }));
  }

  changeTower(towerId) {
    if (!this.sortedStations().some((station) => station.id === towerId) || towerId === this.selectedTowerId) {
      return;
    }
    this.cancelHistoryRequest();
    this.selectedTowerId = towerId;
    this.watchSelectedTower();
    this.filterTouched = false;
    this.followLatestDate();
    this.render();
    if (this.active && !this.historyLoadedTowerIds.has(towerId)) {
      void this.refreshHistoricalReadings({ automatic: true });
    }
  }

  followLatestDate() {
    if (this.filterTouched) {
      return;
    }
    const readings = this.historyByTower.get(this.selectedTowerId) || [];
    const now = Date.now();
    const latest = readings.findLast(reading => GravityTilt.isPlausibleTimestamp(reading.timestamp, now));
    this.day = latest?.date || localIsoDate(latest?.timestamp || Date.now());
    this.month = this.day.slice(0, 7);
    this.customEnd = this.day;
    this.customStart = shiftLocalDate(this.day, -2);
  }

  changePeriod(period) {
    if (!["day", "month", "custom"].includes(period) || period === this.period) {
      return;
    }
    this.period = period;
    this.filterTouched = true;
    this.render();
  }

  changeCustomRange() {
    const start = this.elements.customStart.value;
    const end = this.elements.customEnd.value;
    if (!start || !end) {
      return;
    }
    this.customStart = start <= end ? start : end;
    this.customEnd = start <= end ? end : start;
    this.filterTouched = true;
    this.render();
  }

  async refresh() {
    if (this.refreshPromise || !this.selectedTowerId) {
      return this.refreshPromise;
    }
    this.refreshing = true;
    this.render();
    this.refreshPromise = (async () => {
      try {
        await this.refreshHistoricalReadings({ rethrow: true });
        this.announce(`${this.selectedTowerId} data refreshed.`);
        this.onToast(`Tower ${this.selectedTowerId} data refreshed successfully.`, "info");
      } catch (error) {
        this.window.console.error("Towers refresh failed.", error);
        this.onToast(error?.message || "Tower data could not be refreshed.", "error");
      } finally {
        this.refreshing = false;
        this.refreshPromise = null;
        this.render();
      }
    })();
    return this.refreshPromise;
  }

  refreshHistoricalReadings({ automatic = false, rethrow = false } = {}) {
    const towerId = this.selectedTowerId;
    if (!this.historyService || !towerId) {
      return Promise.resolve(null);
    }
    if (!automatic && this.archive.error) this.archive.clear();
    if (this.historyRequest?.towerId === towerId) {
      return this.historyRequest.promise;
    }

    this.cancelHistoryRequest();
    const sequence = ++this.historyRequestSequence;
    const controller = new AbortController();
    this.historyLoadingTowerId = towerId;
    this.historyErrors.delete(towerId);
    this.render();
    const promise = (async () => {
      try {
        const result = await this.historyService.fetchReadings(towerId, { signal: controller.signal, force: !automatic });
        if (sequence !== this.historyRequestSequence) {
          return null;
        }
        this.acceptHistory(towerId, result);
        return result;
      } catch (error) {
        if (error?.name === "AbortError" || sequence !== this.historyRequestSequence) {
          return null;
        }
        const message = error?.message || `Tower ${towerId} data could not be loaded.`;
        this.historyErrors.set(towerId, message);
        this.window.console.error(`Tower history refresh failed for ${towerId}.`, error);
        if (!automatic && !rethrow) {
          this.onToast(message, "error");
        }
        if (rethrow) {
          throw error;
        }
        return null;
      } finally {
        if (sequence === this.historyRequestSequence) {
          this.historyLoadingTowerId = "";
          this.historyRequest = null;
          this.render();
        }
      }
    })();
    this.historyRequest = { towerId, promise, controller };
    return promise;
  }

  replaceHistoricalReadings(towerId, readings) {
    const validReadings = [];
    let invalidCount = this.historyInvalidRows.get(towerId) || 0;
    readings.forEach((packet) => {
      try {
        const reading = normalizeTowerReading(packet);
        if (reading.stationId !== towerId) {
          throw new TypeError("Historical reading belongs to a different tower.");
        }
        validReadings.push(reading);
      } catch (error) {
        invalidCount += 1;
        this.window.console.warn(`An invalid reading for ${towerId} was ignored.`, error);
      }
    });
    this.historyInvalidRows.set(towerId, invalidCount);
    this.historyByTower.set(
      towerId,
      mergeTowerReadings([], validReadings, this.config.maximumHistoryPointsPerTower)
    );
  }

  watchSelectedTower() {
    this.unsubscribeReadings?.();
    const towerId = this.selectedTowerId;
    this.unsubscribeReadings = this.historyService?.subscribe?.(towerId, update => {
      if (towerId !== this.selectedTowerId) return;
      if (update.result) this.acceptHistory(towerId, update.result);
      if (update.error) this.historyErrors.set(towerId, update.error.message);
      else this.historyErrors.delete(towerId);
      this.render();
    });
  }

  acceptHistory(towerId, result) {
    if (!this.historyByTower.has(towerId) || this.lastHistoryResult?.towerId !== towerId || this.lastHistoryResult.readings !== result.readings) {
      this.historyInvalidRows.set(towerId, result.invalidRows?.length || 0);
      this.replaceHistoricalReadings(towerId, result.readings || []);
    }
    this.lastHistoryResult = { towerId, readings: result.readings, truncated: result.meta?.truncated === true };
    this.historyLoadedTowerIds.add(towerId);
    this.monitoringByTower.set(towerId, result.meta?.monitoring ?? null);
    this.followLatestDate();
  }

  cancelHistoryRequest() {
    if (!this.historyRequest && !this.historyLoadingTowerId) {
      return;
    }
    this.historyRequestSequence += 1;
    this.historyRequest?.controller?.abort();
    this.historyRequest = null;
    this.historyLoadingTowerId = "";
  }

  currentStation() {
    return this.sortedStations().find((station) => station.id === this.selectedTowerId) || null;
  }

  currentReadings() {
    return this.historyByTower.get(this.selectedTowerId) || [];
  }

  activeFilter() {
    return {
      period: this.period,
      day: this.day,
      month: this.month,
      startDate: this.customStart,
      endDate: this.customEnd
    };
  }

  getSelectedTowerId() {
    return this.selectedTowerId;
  }

  getSelectedTowerLatestReading() {
    const reading = latestFreshTowerReading(this.currentReadings());
    if (!reading) return null;
    const monitoring = this.getSelectedMonitoringConfiguration();
    const configuration = createAlertConfiguration(undefined, monitoring);
    const sample = MeasurementPeriods.evaluate(reading, configuration, Date.now(), this.selectedTowerId);
    return { ...reading, z: sample.structuralTiltDegrees };
  }

  open() {
    this.active = true;
    this.render();
    if (this.selectedTowerId) {
      void this.refreshHistoricalReadings({ automatic: true });
    }
    this.window.setTimeout(() => {
      if (this.active) {
        this.trendChart.draw();
        this.vectorChart.draw();
      }
    }, 0);
  }

  close() {
    this.active = false;
    this.archive.clear();
    this.cancelHistoryRequest();
  }

  getSelectedMonitoringConfiguration() {
    return this.monitoringByTower.get(this.selectedTowerId) ?? null;
  }

  getViewModel() {
    const station = this.currentStation();
    const readings = this.currentReadings();
    const filter = this.activeFilter();
    const range = this.active ? monitoringRange(filter) : null;
    // Include the preceding archived window when the filter begins within a paper period.
    const archiveRange = range && { ...range, from: Math.max(0, range.from - MeasurementPeriods.archiveLookbackMs) };
    const recent = this.lastHistoryResult;
    this.archive.update(this.selectedTowerId, archiveRange, readings,
      recent?.towerId === this.selectedTowerId && recent.truncated);
    const combined = this.archive.readings(readings);
    const monitoring = this.getSelectedMonitoringConfiguration();
    const viewMonitoring = monitoring ?? { metadataUnavailable: this.historyLoadedTowerIds.has(this.selectedTowerId) };
    const configuration = this.settingsService?.getAlertConfiguration(viewMonitoring)
      ?? createAlertConfiguration(undefined, viewMonitoring);
    const now = Date.now();
    const freshTimestamp = latestFreshTowerReading(readings, now)?.timestamp;
    const archiveRevision = MeasurementPeriods.archiveRevision(configuration.measurementPeriods, now);
    const plausible = combined.findLast(reading => GravityTilt.isPlausibleTimestamp(reading.timestamp, now));
    const legacyFreshStart = configuration.baseline && !Number.isFinite(configuration.baseline.effectiveFrom)
      ? combined.find(reading => GravityTilt.isFresh(reading.timestamp, now))?.timestamp : null;
    const key = JSON.stringify([station, filter, configuration, freshTimestamp, archiveRevision, plausible?.timestamp, legacyFreshStart]);
    if (this.viewModelCache?.readings === combined && this.viewModelCache.key === key) {
      return this.viewModelCache.model;
    }
    const model = createTowerViewModel(station, combined, { filter, configuration, now, liveReadings: readings });
    this.viewModelCache = { readings: combined, key, model };
    return model;
  }

  render() {
    const stations = this.sortedStations();
    this.renderTowerOptions(stations);
    this.renderFilters();
    const viewModel = this.getViewModel();
    this.renderError(stations.length);
    const filteredReadings = viewModel?.visibleReadings ?? [];
    this.renderMetrics(viewModel);
    this.renderReadingStatus(viewModel);
    this.renderVectorValues(viewModel);
    this.onMonitoringChange?.();
    const loading = Boolean(
      this.refreshing
      || this.archive.controller
      || this.historyLoadingTowerId === this.selectedTowerId
      || (this.towerRegistry && !this.registryState.initialized)
    );
    this.elements.refreshButton.disabled = loading || stations.length === 0;
    this.elements.refreshButton.classList.toggle("is-loading", loading);
    this.elements.trendLoading.hidden = !loading || filteredReadings.length > 0;
    this.elements.vectorLoading.hidden = !loading || Boolean(viewModel?.latest);

    if (this.active) {
      this.trendChart.render(filteredReadings, { period: this.period });
      this.vectorChart.render(viewModel, { period: this.period });
    }
  }

  renderTowerOptions(stations) {
    const fragment = this.document.createDocumentFragment();
    stations.forEach((station) => {
      const option = this.document.createElement("option");
      option.value = station.id;
      option.textContent = `${station.id} · ${station.name}`;
      fragment.append(option);
    });
    this.elements.towerSelect.replaceChildren(fragment);
    this.elements.towerSelect.value = this.selectedTowerId;
    this.elements.towerSelect.disabled = stations.length === 0;
  }

  renderFilters() {
    this.elements.dayPicker.value = this.day;
    this.elements.monthPicker.value = this.month;
    this.elements.customStart.value = this.customStart;
    this.elements.customEnd.value = this.customEnd;
    this.elements.customStart.max = this.customEnd;
    this.elements.customEnd.min = this.customStart;
    this.elements.dayPicker.hidden = this.period !== "day";
    this.elements.monthPicker.hidden = this.period !== "month";
    this.elements.customPickers.hidden = this.period !== "custom";
    this.elements.rangePicker.classList.toggle("is-custom", this.period === "custom");
    this.document.querySelectorAll("[data-tower-period]").forEach((button) => {
      const active = button.dataset.towerPeriod === this.period;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  renderError(stationCount) {
    const invalidCount = this.historyInvalidRows.get(this.selectedTowerId) || 0;
    const noReadings = Boolean(
      this.selectedTowerId
      && this.historyLoadedTowerIds.has(this.selectedTowerId)
      && this.currentReadings().length === 0
    );
    const message = this.registryState.error
      || this.archive.error || this.historyErrors.get(this.selectedTowerId)
      || (invalidCount ? `${invalidCount} invalid sensor reading(s) were ignored.` : "")
      || (noReadings ? `Google Sheet ${this.selectedTowerId} contains no valid sensor readings.` : "")
      || "";
    this.elements.errorBanner.hidden = !message;
    if (message) {
      this.elements.errorMessage.textContent = message;
    }

    const initialLoading = stationCount === 0 && Boolean(this.towerRegistry && !this.registryState.initialized);
    this.elements.emptyState.hidden = stationCount > 0;
    this.elements.emptyState.classList.toggle("is-loading", initialLoading);
    this.elements.emptyTitle.textContent = initialLoading ? "Loading towers…" : "No towers added";
    this.elements.emptyDescription.textContent = initialLoading
      ? "Loading the saved tower registry."
      : "Add a tower in System Settings to link its Tower ID with the matching Google Sheet tab.";
    this.elements.content.hidden = stationCount === 0;
  }

  renderMetrics(viewModel) {
    const station = viewModel?.station;
    const latest = viewModel?.latest;
    this.elements.selectedName.textContent = station?.name || "No tower selected";
    this.elements.selectedId.textContent = station?.id || "—";
    this.elements.selectedLocation.textContent = station?.location || "No location available";
    this.elements.batteryValue.textContent = Number.isFinite(latest?.battery) ? `${latest.battery.toFixed(2)} V` : "—";
    this.elements.xValue.textContent = latest ? `${latest.x.toFixed(2)}°` : "—";
    this.elements.yValue.textContent = latest ? `${latest.y.toFixed(2)}°` : "—";
    this.elements.zValue.textContent = formatAngle(viewModel?.structuralTiltDegrees);
    this.elements.resultantValue.textContent = formatAngle(viewModel?.relativeTiltDegrees);
    this.setMetricSeverity(this.elements.xCard, viewModel?.assessment?.levels.x);
    this.setMetricSeverity(this.elements.yCard, viewModel?.assessment?.levels.y);
    this.setMetricSeverity(this.elements.resultantCard, viewModel?.assessment?.levels.relative);
  }

  renderReadingStatus(viewModel) {
    const readingStatus = viewModel?.latest ? viewModel.readingStatus : null;
    const statusClass = readingStatus ?? "unavailable";
    const label = readingStatus === "unavailable"
      ? BASELINE_LABELS[viewModel.baselineStatus] ?? "Assessment unavailable"
      : STATUS_LABELS[readingStatus] ?? (this.historyErrors.has(this.selectedTowerId) ? "Baseline sync unavailable" : "Unavailable");
    this.elements.selectedStatus.className = `tower-status-badge ${statusClass}`;
    this.elements.assessment.className = `tower-tilt-assessment ${statusClass}`;
    this.elements.selectedStatus.textContent = label;
    this.elements.assessment.textContent = label;
    this.elements.liveNote.hidden = viewModel?.status !== "offline";
  }

  setMetricSeverity(card, level) {
    card.classList.toggle("is-warning", level === "warning");
    card.classList.toggle("is-alert", level === "critical");
  }

  renderVectorValues(viewModel) {
    const latest = viewModel?.latest;
    this.elements.vectorX.textContent = latest ? `${latest.x.toFixed(2)}°` : "—";
    this.elements.vectorY.textContent = latest ? `${latest.y.toFixed(2)}°` : "—";
    this.elements.vectorZ.textContent = formatAngle(viewModel?.structuralTiltDegrees);
    this.elements.vectorResultant.textContent = formatAngle(viewModel?.relativeTiltDegrees);
    this.elements.direction.textContent = `Relative: ${viewModel?.relativeDirection ?? "Unavailable"}`;
    this.elements.absoluteDirection.textContent = `Absolute: ${viewModel?.absoluteDirection ?? "Unavailable"}`;
    this.elements.angle.textContent = formatAngle(viewModel?.relativeTiltDegrees);
    const showAbsolute = Number.isFinite(viewModel?.absoluteTiltDegrees);
    this.elements.absoluteTilt.hidden = !showAbsolute;
    this.elements.absoluteTilt.textContent = showAbsolute ? `Absolute ${formatAngle(viewModel.absoluteTiltDegrees)}` : "";
    const count = latest?.averageSampleCount;
    const usesAverage = Boolean(count);
    for (const [axis, quantity] of [["X", "Roll"], ["Y", "Pitch"], ["Z", "Structural"]]) {
      const label = this.document.getElementById("towerVectorLabel" + axis);
      if (label) label.textContent = `${usesAverage ? "Avg " : ""}${axis} · ${quantity} (°)`;
    }
    const windowLabel = usesAverage ? ` · 3-sample window (${count}/3)` : " · Node sample";
    this.elements.lastReading.textContent = latest
      ? `Latest sample ${MONITORING_DATE_TIME.format(latest.timestamp)}${windowLabel}`
      : "No valid reading in this period";
    this.elements.orientationSource.textContent = usesAverage ? "current averaged orientation" : "current orientation";
    this.elements.baselineLegend.hidden = !viewModel?.baselineVector;
  }

  announce(message) {
    this.elements.liveStatus.textContent = "";
    this.window.setTimeout(() => {
      if (this.elements.liveStatus) {
        this.elements.liveStatus.textContent = message;
      }
    }, 0);
  }

  destroy() {
    this.close();
    this.abortController.abort();
    this.unsubscribeRegistry?.();
    this.unsubscribeSettings?.();
    this.unsubscribeReadings?.();
    this.trendChart.destroy();
    this.vectorChart.destroy();
    this.historyService?.destroy();
  }
}

function formatAngle(value) {
  return Number.isFinite(value) ? `${value.toFixed(2)}°` : "—";
}
