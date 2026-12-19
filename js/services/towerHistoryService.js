export class TowerHistoryService {
  constructor(sensorDataService) {
    if (!sensorDataService || typeof sensorDataService.fetchReadings !== "function") {
      throw new TypeError("TowerHistoryService requires a SensorDataService instance.");
    }
    this.sensorDataService = sensorDataService;
    this.derived = new WeakMap();
  }

  async fetchReadings(towerId, options = {}) {
    const requestedTowerId = typeof towerId === "string" ? towerId.trim() : "";
    if (!requestedTowerId) {
      throw new TypeError("A Tower ID is required to load Google Sheet data.");
    }
    const result = await this.sensorDataService.fetchReadings({ ...options, towerId: requestedTowerId });
    return this.derive(requestedTowerId, result);
  }

  async fetchHistory(towerId, range, signal) {
    const result = await this.sensorDataService.fetchHistory(towerId, range, signal);
    return this.derive(towerId, result);
  }

  derive(towerId, result) {
    let byTower = this.derived.get(result.readings);
    if (!byTower) { byTower = new Map(); this.derived.set(result.readings, byTower); }
    let readings = byTower.get(towerId);
    if (!readings) readings = Object.freeze(result.readings.map((reading) => Object.freeze({
      stationId: towerId,
      x: reading.x,
      y: reading.y,
      z: reading.z,
      battery: reading.battery,
      date: reading.date,
      time: reading.time,
      timestamp: reading.timestamp
    })));
    byTower.set(towerId, readings);

    return Object.freeze({
      readings: Object.freeze(readings),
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
