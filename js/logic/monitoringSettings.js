export const MonitoringSettings = (() => {
  const valid = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;

  function baseline(value) {
    if (!valid(value?.x, -180, 180) || !valid(value?.y, -180, 180) ||
        (value.z != null && !valid(value.z, 0, 180))) return null;
    return { x: value.x, y: value.y, ...(value.z == null ? {} : { z: value.z }) };
  }

  function inclination(value) {
    if (!valid(value?.x, 0.1, 90) || !valid(value?.y, 0.1, 90) ||
        !valid(value?.relativeWarning, 0.1, 180) || !valid(value?.relativeCritical, 0.1, 180) ||
        value.relativeCritical <= value.relativeWarning) return null;
    return { x: value.x, y: value.y, relativeWarning: value.relativeWarning, relativeCritical: value.relativeCritical };
  }

  function changes(input) {
    if (!input || typeof input !== "object") return null;
    const reference = input.baseline === undefined ? undefined : baseline(input.baseline);
    const limits = input.inclination === undefined ? undefined : inclination(input.inclination);
    if (reference === null || limits === null || (!reference && !limits)) return null;
    return { ...(reference ? { baseline: reference } : {}), ...(limits ? { inclination: limits } : {}) };
  }

  function revisions(value) {
    if (!Array.isArray(value)) return [];
    return value.flatMap(change => {
      const reference = typeof change?.scope === "string" && change.scope.length <= 512 ? baseline(change.baseline) : null;
      const limits = inclination(change?.inclination);
      if (!Number.isSafeInteger(change?.effectiveFrom) || change.effectiveFrom < 0 || (!reference && !limits)) return [];
      return [{ effectiveFrom: change.effectiveFrom,
        ...(reference ? { baseline: reference, scope: change.scope } : {}),
        ...(limits ? { inclination: limits } : {}) }];
    });
  }

  function at(revisions, timestamp, scope) {
    let reference;
    let limits;
    for (let index = (revisions?.length ?? 0) - 1; index >= 0; index -= 1) {
      const change = revisions[index];
      if (change.effectiveFrom > timestamp) continue;
      if (!reference && change.baseline && change.scope === scope) reference = change;
      if (!limits && change.inclination) limits = change.inclination;
      if (reference && limits) break;
    }
    return { reference, limits };
  }

  function editor(value) {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0 || typeof value.writeEnabled !== "boolean") return null;
    return { revision: value.revision, writeEnabled: value.writeEnabled,
      baseline: baseline(value.baseline), inclination: inclination(value.inclination) };
  }

  return Object.freeze({ baseline, inclination, changes, revisions, at, editor });
})();
