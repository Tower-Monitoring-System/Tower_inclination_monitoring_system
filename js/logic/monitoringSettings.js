export const MonitoringSettings = (() => {
  const compatibleNode = Object.freeze({
    firmware: "node-folded-pitch-spatial-tilt",
    coordinateConvention: "roll-folded-pitch",
    zConvention: "structural-tilt",
    aggregation: "raw"
  });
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
    const baselineEffectiveFrom = input.baselineEffectiveFrom;
    if (baselineEffectiveFrom !== undefined && (!reference || !Number.isSafeInteger(baselineEffectiveFrom) ||
        baselineEffectiveFrom < 0 || baselineEffectiveFrom % 1000 !== 0)) return null;
    return { ...(reference ? { baseline: reference } : {}), ...(limits ? { inclination: limits } : {}),
      ...(baselineEffectiveFrom === undefined ? {} : { baselineEffectiveFrom }) };
  }

  function referenceStart(change) {
    return change.baselineEffectiveFrom ?? change.effectiveFrom;
  }

  function activeReferences(revisions) {
    const references = [];
    let superseded;
    // Each correction or deletion skips one earlier occurrence of that start in the same period.
    for (let index = (revisions?.length ?? 0) - 1; index >= 0; index -= 1) {
      const change = revisions[index];
      if (change.baseline && !superseded?.delete(JSON.stringify([change.scope, referenceStart(change)]))) references.push(change);
      const replaced = change.baselineRemovedFrom ?? change.baselineCorrectionOf;
      if (replaced !== undefined) {
        if (!superseded) superseded = new Set();
        superseded.add(JSON.stringify([change.scope, replaced]));
      }
    }
    return references;
  }

  function parseScope(scope) {
    if (typeof scope !== "string" || scope.length > 512) return null;
    if (/^unprofiled:(?:-1|[0-9]+)$/.test(scope)) return [];
    try {
      const key = JSON.parse(scope);
      if (Array.isArray(key) && key.length === 3 && typeof key[0] === "string" && key[0].trim() &&
          ["roll-folded-pitch", "roll-principal-pitch"].includes(key[1]) &&
          Number.isSafeInteger(key[2]) && key[2] >= 0) return key;
    } catch {
      return null;
    }
    return null;
  }

  function binding(change, towerId, key) {
    if (!Object.hasOwn(change, "towerId") && !Object.hasOwn(change, "coordinateConvention") &&
        !Object.hasOwn(change, "measurementPeriod")) return {};
    const { coordinateConvention, measurementPeriod } = change;
    if (change.towerId !== towerId || !["roll-folded-pitch", "roll-principal-pitch"].includes(coordinateConvention) ||
        (coordinateConvention === "roll-principal-pitch" && Math.abs(change.baseline.y) > 90)) return null;
    if (!key.length) return measurementPeriod === null ? { towerId, coordinateConvention, measurementPeriod: null } : null;
    if (measurementPeriod?.firmware !== key[0] || coordinateConvention !== key[1] ||
        measurementPeriod?.effectiveFrom !== key[2] || referenceStart(change) < key[2]) return null;
    const end = measurementPeriod.effectiveThrough;
    if (end !== null && (!Number.isSafeInteger(end) || end < referenceStart(change))) return null;
    return { towerId, coordinateConvention, measurementPeriod: {
      firmware: key[0], effectiveFrom: key[2], effectiveThrough: end
    } };
  }

  function revisions(value, towerId) {
    if (!Array.isArray(value)) return null;
    const result = [];
    let previous = -1;
    for (const change of value) {
      if (!Number.isSafeInteger(change?.effectiveFrom) || change.effectiveFrom < 0 || change.effectiveFrom < previous) return null;
      if (Object.hasOwn(change, "baselineRemovedFrom")) {
        const { effectiveFrom, scope, baselineRemovedFrom } = change;
        if (!Number.isSafeInteger(baselineRemovedFrom) || baselineRemovedFrom < 0 || baselineRemovedFrom > effectiveFrom ||
            change.towerId !== towerId || !parseScope(scope)?.length ||
            Object.keys(change).some(key => !["effectiveFrom", "scope", "towerId", "baselineRemovedFrom"].includes(key))) return null;
        const targets = activeReferences(result).filter(item => item.scope === scope && referenceStart(item) === baselineRemovedFrom);
        if (targets.length !== 1 || !targets[0].measurementPeriod) return null;
        previous = effectiveFrom;
        result.push({ effectiveFrom, scope, towerId, baselineRemovedFrom });
        continue;
      }
      const edits = changes(change);
      if (!edits || referenceStart(change) > change.effectiveFrom) return null;
      let reference = {};
      if (edits.baseline) {
        const key = parseScope(change.scope);
        if (!key || (key.length && (referenceStart(change) < key[2] ||
            (key[1] === "roll-principal-pitch" && Math.abs(edits.baseline.y) > 90)))) return null;
        const savedBinding = binding(change, towerId, key);
        if (!savedBinding) return null;
        const correction = change.baselineCorrectionOf;
        if (correction !== undefined) {
          const existing = activeReferences(result).filter(item => item.scope === change.scope);
          const targets = existing.filter(item => referenceStart(item) === correction);
          if (!savedBinding.measurementPeriod || targets.length !== 1 || !targets[0].measurementPeriod || !Number.isSafeInteger(correction) ||
              edits.baselineEffectiveFrom === undefined ||
              existing.some(item => referenceStart(item) === edits.baselineEffectiveFrom) ||
              JSON.stringify(targets[0].baseline) !== JSON.stringify(edits.baseline)) return null;
        }
        if (Object.hasOwn(change, "automaticPeriod") &&
            (change.automaticPeriod !== true || edits.baseline.z === undefined ||
             savedBinding.measurementPeriod?.firmware !== compatibleNode.firmware ||
             savedBinding.measurementPeriod?.effectiveFrom !== change.effectiveFrom ||
             savedBinding.coordinateConvention !== compatibleNode.coordinateConvention)) return null;
        reference = { scope: change.scope, ...savedBinding,
          ...(correction === undefined ? {} : { baselineCorrectionOf: correction }),
          ...(change.automaticPeriod ? { automaticPeriod: true } : {}) };
      } else if (["scope", "towerId", "coordinateConvention", "measurementPeriod", "automaticPeriod", "baselineCorrectionOf"]
        .some(field => Object.hasOwn(change, field))) {
        return null;
      }
      previous = change.effectiveFrom;
      result.push({ effectiveFrom: previous, ...edits, ...reference });
    }
    return result;
  }

  function at(revisions, timestamp, scope) {
    let reference;
    let limits;
    for (const change of activeReferences(revisions)) {
      const start = referenceStart(change);
      if (change.scope === scope && start <= timestamp && (!reference || start > referenceStart(reference)) &&
          !(Number.isFinite(change.measurementPeriod?.effectiveThrough) && change.measurementPeriod.effectiveThrough < timestamp)) {
        reference = change;
      }
    }
    for (let index = (revisions?.length ?? 0) - 1; index >= 0; index -= 1) {
      const change = revisions[index];
      if (change.inclination && change.effectiveFrom <= timestamp) {
        limits = change.inclination;
        break;
      }
    }
    return { reference, limits };
  }


  function periodChange(input) {
    const firmware = typeof input?.firmware === "string" ? input.firmware.trim() : "";
    const { coordinateConvention, zConvention, aggregation, effectiveFrom, effectiveThrough, closeOpenPeriod } = input ?? {};
    if (!firmware || firmware.length > 80 || /[\u0000-\u001f\u007f]/.test(firmware) ||
        !["roll-folded-pitch", "roll-principal-pitch", "unknown"].includes(coordinateConvention) ||
        !["structural-tilt", "yaw", "unknown"].includes(zConvention) ||
        !["raw", "three-records"].includes(aggregation) ||
        !Number.isSafeInteger(effectiveFrom) || effectiveFrom < 0 || effectiveFrom % 1000 !== 0 ||
        !(effectiveThrough === null || (Number.isSafeInteger(effectiveThrough) &&
          effectiveThrough >= effectiveFrom && effectiveThrough % 1000 === 0)) ||
        (aggregation === "three-records" && (effectiveThrough === null || coordinateConvention === "unknown")) ||
        typeof closeOpenPeriod !== "boolean") return null;
    return { firmware, coordinateConvention, zConvention, aggregation, effectiveFrom, effectiveThrough, closeOpenPeriod };
  }

  function writeChanges(input) {
    if (input && Object.hasOwn(input, "removeBaselineFrom")) {
      const from = input.removeBaselineFrom;
      return Object.keys(input).length === 1 && Number.isSafeInteger(from) && from >= 0
        ? { removeBaselineFrom: from } : null;
    }
    if (!input || !Object.hasOwn(input, "period")) {
      const edits = changes(input);
      if (!edits || input.historicalBaseline === undefined) return edits;
      const { confirmed, corrects } = input.historicalBaseline ?? {};
      if (edits.baselineEffectiveFrom === undefined || confirmed !== true ||
          (corrects !== undefined && (!Number.isSafeInteger(corrects) || corrects < 0))) return null;
      return { ...edits, historicalBaseline: { confirmed, ...(corrects === undefined ? {} : { corrects }) } };
    }
    if (["baseline", "baselineEffectiveFrom", "inclination", "historicalBaseline"].some(key => Object.hasOwn(input, key))) return null;
    const period = periodChange(input.period);
    return period ? { period } : null;
  }

  function metadataEditor(value) {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0 || typeof value.writeEnabled !== "boolean") return null;
    return { revision: value.revision, writeEnabled: value.writeEnabled, invalid: value.invalid === true };
  }

  function writeRevision(monitoring, edits) {
    return edits?.period ? monitoring?.metadataEditor?.revision : monitoring?.settings?.revision;
  }

  function editor(value) {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0 || typeof value.writeEnabled !== "boolean") return null;
    return { revision: value.revision, writeEnabled: value.writeEnabled,
      baseline: baseline(value.baseline), inclination: inclination(value.inclination),
      ...(Number.isSafeInteger(value.baselineEffectiveFrom) && value.baselineEffectiveFrom >= 0
        ? { baselineEffectiveFrom: value.baselineEffectiveFrom } : {}),
      ...(typeof value.baselineBlocker === "string" && value.baselineBlocker.length <= 220
        ? { baselineBlocker: value.baselineBlocker } : {}),
      ...(Array.isArray(value.baselineHistory) ? { baselineHistory: value.baselineHistory.flatMap(item => {
        const angles = baseline(item?.baseline);
        return angles && Number.isSafeInteger(item.from) && item.from >= 0 &&
          typeof item.firmware === "string" && item.firmware.length <= 80
          ? [{ from: item.from, firmware: item.firmware, baseline: angles }] : [];
      }) } : {}) };
  }

  return Object.freeze({ compatibleNode, baseline, inclination, changes, revisions, referenceStart, activeReferences, at, editor, periodChange, writeChanges, metadataEditor, writeRevision });
})();
