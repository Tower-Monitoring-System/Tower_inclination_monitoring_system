// Page-owned history request. The shared live snapshot continues polling independently.
export class HistoryRangeLoader {
  constructor(load, onUpdate) {
    this.load = load;
    this.onUpdate = onUpdate;
  }

  clear() {
    this.controller?.abort();
    this.controller = null;
    this.key = null;
    this.error = null;
    this.older = null;
    this.combined = null;
    this.recent = null;
    this.coveredBefore = null;
  }

  update(towerId, range, recent, truncated) {
    const before = Math.min(range?.before ?? 0, recent[0]?.timestamp ?? 0);
    if (!this.load || !towerId || !range || !truncated || before <= range.from) {
      this.clear();
      return;
    }
    const key = JSON.stringify([towerId, range.from, range.before]);
    if (key !== this.key) {
      this.clear();
      this.key = key;
    }
    const from = this.coveredBefore ?? range.from;
    if (from >= before || this.controller || this.error) return;
    const controller = new AbortController();
    this.controller = controller;
    void this.load(towerId, { from, before }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      this.older = this.older ? [...this.older, ...result.readings] : result.readings;
      this.recent = null;
      this.coveredBefore = before;
    }).catch(error => {
      if (!controller.signal.aborted) this.error = error.message;
    }).finally(() => {
      if (controller.signal.aborted) return;
      this.controller = null;
      this.onUpdate();
    });
  }

  readings(recent) {
    if (!this.older?.length) return recent;
    if (this.recent !== recent) {
      this.recent = recent;
      const cutoff = recent[0]?.timestamp ?? Infinity;
      this.combined = Object.freeze([...this.older.filter(reading => reading.timestamp < cutoff), ...recent]);
    }
    return this.combined;
  }
}
