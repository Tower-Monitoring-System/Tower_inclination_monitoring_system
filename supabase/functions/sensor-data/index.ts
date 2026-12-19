import { createClient } from "npm:@supabase/supabase-js@2";
// BEGIN GENERATED MONITORING SETTINGS
const MonitoringSettings = (() => {
  const compatibleNode = Object.freeze({
    firmware: "node-folded-pitch-spatial-tilt",
    coordinateConvention: "roll-folded-pitch",
    zConvention: "structural-tilt",
    aggregation: "raw"
  });
  const valid = (value: any, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;

  function baseline(value: any) {
    if (!valid(value?.x, -180, 180) || !valid(value?.y, -180, 180) ||
        (value.z != null && !valid(value.z, 0, 180))) return null;
    return { x: value.x, y: value.y, ...(value.z == null ? {} : { z: value.z }) };
  }

  function inclination(value: any) {
    if (!valid(value?.x, 0.1, 90) || !valid(value?.y, 0.1, 90) ||
        !valid(value?.relativeWarning, 0.1, 180) || !valid(value?.relativeCritical, 0.1, 180) ||
        value.relativeCritical <= value.relativeWarning) return null;
    return { x: value.x, y: value.y, relativeWarning: value.relativeWarning, relativeCritical: value.relativeCritical };
  }

  function changes(input: any) {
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

  function referenceStart(change: any) {
    return change.baselineEffectiveFrom ?? change.effectiveFrom;
  }

  function activeReferences(revisions: any) {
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

  function parseScope(scope: string | null) {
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

  function binding(change: any, towerId: any, key: any) {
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

  function revisions(value: any, towerId: any) {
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

  function at(revisions: any, timestamp: number, scope: string | null) {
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


  function periodChange(input: any) {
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

  function writeChanges(input: any) {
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

  function metadataEditor(value: any) {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0 || typeof value.writeEnabled !== "boolean") return null;
    return { revision: value.revision, writeEnabled: value.writeEnabled, invalid: value.invalid === true };
  }

  function writeRevision(monitoring: any, edits: any) {
    return edits?.period ? monitoring?.metadataEditor?.revision : monitoring?.settings?.revision;
  }

  function editor(value: any) {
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
// END GENERATED MONITORING SETTINGS

type SensorRow = {
  Date: string;
  Time: string;
  X: number;
  Y: number;
  Z: number | null;
  Battery: number | null;
};

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATE_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
const INVALID_SHEET_NAME_PATTERN = /[:\\/?*\[\]]/;
const MAXIMUM_ROWS = 20000;
const UPSTREAM_TIMEOUT_MS = 25000;
const CACHE_TTL_MS = 3000;
const CACHE_MAX_ENTRIES = 4;
const CACHE_MAX_BYTES = 8_000_000;
const MAXIMUM_IN_FLIGHT_KEYS = 16;
const ALLOWED_ROLES = new Set(["owner", "operator"]);
type HistoryRange = { from: number; before: number };
type MonitoringWrite = { revision: number; changes: object; writeToken: string };
type SensorDataResult = { body: string; status: number };
type CachedResult = { result: SensorDataResult; expiresAt: number; bytes: number };
// Isolate-local only. Authorization is checked afresh before either map is used.
const successfulReads = new Map<string, CachedResult>();
const inFlightReads = new Map<string, Promise<SensorDataResult>>();
let cachedBytes = 0;

function getCorsOrigin(request: Request) {
  const requestOrigin = request.headers.get("origin") || "";
  const configuredOrigins = (Deno.env.get("SENSOR_DATA_ALLOWED_ORIGINS") || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (configuredOrigins.length === 0) {
    return requestOrigin || "*";
  }
  return configuredOrigins.includes(requestOrigin) ? requestOrigin : "";
}

function responseHeaders(corsOrigin: string) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    Vary: "Origin"
  });
  if (corsOrigin) {
    headers.set("Access-Control-Allow-Origin", corsOrigin);
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  return headers;
}

function jsonResponse(body: Record<string, unknown>, status: number, corsOrigin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders(corsOrigin)
  });
}

function sensorDataResult(body: Record<string, unknown>, status: number): SensorDataResult {
  return { body: JSON.stringify(body), status };
}

function removeCachedRead(key: string) {
  const cached = successfulReads.get(key);
  if (cached) {
    cachedBytes -= cached.bytes;
    successfulReads.delete(key);
  }
}

async function readSensorData(cacheKey: string, appsScriptUrl: string, sharedSecret: string, towerId: string) {
  const now = Date.now();
  for (const [key, cached] of successfulReads) {
    if (cached.expiresAt <= now) {
      removeCachedRead(key);
    }
  }
  const cached = successfulReads.get(cacheKey);
  if (cached) {
    return cached.result;
  }
  const pending = inFlightReads.get(cacheKey);
  if (pending) {
    return pending;
  }

  const read = fetchSensorData(appsScriptUrl, sharedSecret, towerId).then((result) => {
    // Count UTF-16 storage conservatively; failed and oversized responses are never retained.
    const bytes = result.body.length * 2;
    if (inFlightReads.get(cacheKey) === read && result.status === 200 && bytes <= CACHE_MAX_BYTES) {
      removeCachedRead(cacheKey);
      while (successfulReads.size >= CACHE_MAX_ENTRIES || cachedBytes + bytes > CACHE_MAX_BYTES) {
        const oldestKey = successfulReads.keys().next().value;
        if (oldestKey === undefined) break;
        removeCachedRead(oldestKey);
      }
      successfulReads.set(cacheKey, { result, expiresAt: Date.now() + CACHE_TTL_MS, bytes });
      cachedBytes += bytes;
    }
    return result;
  });
  // Bound bookkeeping when many different tower requests arrive together. The
  // overflow request still works, but is not retained for request coalescing.
  const tracked = inFlightReads.size < MAXIMUM_IN_FLIGHT_KEYS;
  if (tracked) {
    inFlightReads.set(cacheKey, read);
  }
  try {
    return await read;
  } finally {
    if (tracked && inFlightReads.get(cacheKey) === read) {
      inFlightReads.delete(cacheKey);
    }
  }
}

function normalizeDate(value: unknown) {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  const isoMatch = text.match(DATE_PATTERN);
  const localMatch = text.match(LOCAL_DATE_PATTERN);
  const match = isoMatch || (localMatch
    ? [localMatch[0], localMatch[3], localMatch[2], localMatch[1]]
    : null);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function normalizeTime(value: unknown) {
  if (typeof value !== "string") {
    return null;
  }
  const match = value.trim().match(TIME_PATTERN);
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  if (hours > 23 || minutes > 59 || seconds > 59) {
    return null;
  }
  return `${match[1]}:${match[2]}:${String(seconds).padStart(2, "0")}`;
}

function normalizeNumber(value: unknown, minimum: number, maximum: number) {
  const parsed = typeof value === "string" && value.trim() ? Number(value.replace(",", ".")) : value;
  if (typeof parsed !== "number") return null;
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : null;
}

function normalizeRow(value: unknown): SensorRow | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const date = normalizeDate(row.Date);
  const time = normalizeTime(row.Time);
  const x = normalizeNumber(row.X, -180, 180);
  const y = normalizeNumber(row.Y, -180, 180);
  const z = normalizeNumber(row.Z, -180, 180);
  const battery = normalizeNumber(row.Battery, 0, 24);

  if (date === null || time === null || x === null || y === null) {
    return null;
  }
  return { Date: date, Time: time, X: x, Y: y, Z: z, Battery: battery };
}

function validateTowerId(value: unknown) {
  if (typeof value !== "string") {
    return { valid: false as const, error: "Tower ID must be a string." };
  }
  const towerId = value.trim();
  if (!towerId) {
    return { valid: false as const, error: "Tower ID is required." };
  }
  if (
    towerId.length > 100
    || INVALID_SHEET_NAME_PATTERN.test(towerId)
    || towerId.startsWith("'")
    || towerId.endsWith("'")
  ) {
    return { valid: false as const, error: "Tower ID is not a valid Google Sheet name." };
  }
  return { valid: true as const, towerId };
}

Deno.serve(async (request) => {
  const corsOrigin = getCorsOrigin(request);
  if (!corsOrigin) {
    return jsonResponse({ ok: false, error: "Origin is not allowed." }, 403, "");
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: responseHeaders(corsOrigin) });
  }
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed." }, 405, corsOrigin);
  }

  const authorization = request.headers.get("authorization") || "";
  const jwt = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!jwt) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401, corsOrigin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appsScriptUrl = Deno.env.get("GOOGLE_APPS_SCRIPT_URL");
  const sharedSecret = Deno.env.get("GOOGLE_APPS_SCRIPT_SHARED_SECRET");
  if (!supabaseUrl || !serviceRoleKey || !appsScriptUrl || !sharedSecret) {
    return jsonResponse({ ok: false, error: "Sensor data service is not configured." }, 503, corsOrigin);
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(appsScriptUrl)) {
    return jsonResponse({ ok: false, error: "Sensor data service is not configured." }, 503, corsOrigin);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(jwt);
  if (userError || !userData.user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401, corsOrigin);
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileError || !profile || !ALLOWED_ROLES.has(profile.role)) {
    return jsonResponse({ ok: false, error: "Access denied." }, 403, corsOrigin);
  }

  let requestPayload: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new TypeError("Request body must be an object.");
    }
    requestPayload = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: "Request body is invalid." }, 400, corsOrigin);
  }

  let towerId = "";
  if (Object.prototype.hasOwnProperty.call(requestPayload, "towerId")) {
    const validation = validateTowerId(requestPayload.towerId);
    if (!validation.valid) {
      return jsonResponse({ ok: false, error: validation.error }, 400, corsOrigin);
    }
    towerId = validation.towerId;
  }

  // Include all configuration that can change the source or authorization
  // context. Default-sheet reads and explicitly named towers stay separate.
  const cacheKey = JSON.stringify([supabaseUrl, serviceRoleKey, appsScriptUrl, sharedSecret, towerId]);
  let result: SensorDataResult;
  if (requestPayload.action === "write-monitoring") {
    const writeToken = Deno.env.get("SENSOR_MONITORING_WRITE_SECRET");
    if (!writeToken || writeToken.length < 32 || writeToken === sharedSecret) {
      return jsonResponse({ ok: false, error: "Settings editing is not configured." }, 503, corsOrigin);
    }
    const changes = MonitoringSettings.writeChanges(requestPayload.changes);
    const revision = requestPayload.revision;
    if (!towerId || !changes || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
      return jsonResponse({ ok: false, error: "Select a tower and check the reference, thresholds or metadata fields before saving." }, 400, corsOrigin);
    }
    const datedBaseline = "baselineEffectiveFrom" in changes && changes.baselineEffectiveFrom !== undefined;
    if ((datedBaseline || "removeBaselineFrom" in changes) && profile.role !== "owner") {
      return jsonResponse({ ok: false, errorCode: "BASELINE_HISTORY_FORBIDDEN", error: "Only an administrator can change baseline history." }, 403, corsOrigin);
    }
    if (datedBaseline) {
      if (!("historicalBaseline" in changes && changes.historicalBaseline)) {
        return jsonResponse({ ok: false, errorCode: "BASELINE_EFFECTIVE_TIME", error: "Confirm the baseline values and effective time before saving." }, 400, corsOrigin);
      }
    }
    result = await fetchSensorData(appsScriptUrl, sharedSecret, towerId, { changes, revision, writeToken });
    if (result.status === 200) {
      // Discard both the selected and default snapshots. An earlier in-flight read must not repopulate them.
      for (const key of [cacheKey, JSON.stringify([supabaseUrl, serviceRoleKey, appsScriptUrl, sharedSecret, ""])]) {
        removeCachedRead(key);
        inFlightReads.delete(key);
      }
    }
  } else if (requestPayload.action === undefined) {
    const range = requestPayload.range as Partial<HistoryRange> | null | undefined;
    if (range === undefined) {
      result = await readSensorData(cacheKey, appsScriptUrl, sharedSecret, towerId);
    } else if (!towerId || !range || typeof range.from !== "number" || typeof range.before !== "number" ||
        !Number.isSafeInteger(range.from) || range.from < 0 ||
        !Number.isSafeInteger(range.before) || range.before <= range.from || range.before > 8.64e15) {
      return jsonResponse({ ok: false, error: "Select a valid tower and history interval." }, 400, corsOrigin);
    } else {
      result = await fetchSensorData(appsScriptUrl, sharedSecret, towerId, undefined, { from: range.from, before: range.before });
    }
  } else {
    return jsonResponse({ ok: false, error: "Unsupported sensor data action." }, 400, corsOrigin);
  }
  return new Response(result.body, { status: result.status, headers: responseHeaders(corsOrigin) });
});

function normalizeMeasurementPeriods(value: unknown, towerId: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(period => {
    const { effectiveFrom, effectiveThrough, firmware, coordinateConvention, baseline, zConvention, aggregation } = period ?? {};
    if (typeof towerId !== "string" || period?.towerId !== towerId ||
        typeof firmware !== "string" || !firmware.trim() ||
        !Number.isSafeInteger(effectiveFrom) || effectiveFrom < 0 ||
        !(effectiveThrough === null || (Number.isSafeInteger(effectiveThrough) && effectiveThrough >= effectiveFrom)) ||
        !["roll-folded-pitch", "roll-principal-pitch", "unknown"].includes(coordinateConvention) ||
        !["structural-tilt", "yaw", "unknown"].includes(zConvention) || !["raw", "three-records"].includes(aggregation) ||
        (aggregation === "three-records" && effectiveThrough === null)) return [];
    const x = normalizeNumber(baseline?.x, -180, 180);
    const y = normalizeNumber(baseline?.y, -180, 180);
    const z = normalizeNumber(baseline?.z, 0, 180);
    return [{
      towerId, firmware: firmware.trim(), coordinateConvention, effectiveFrom, effectiveThrough, zConvention, aggregation,
      baseline: x === null || y === null ? null : { x, y, ...(z === null ? {} : { z }) }
    }];
  });
}

function normalizeMonitoring(value: unknown, towerId: unknown) {
  if (!value || typeof value !== "object") return null;
  const { baseline, inclination, spatialTiltFrom, coordinateFrom, measurementPeriods, settingsRevisions, settings, metadataEditor, baselineConfigError: upstreamBaselineError } = value as {
    baseline?: Record<string, unknown> | null;
    inclination?: Record<string, unknown> | null;
    spatialTiltFrom?: unknown;
    coordinateFrom?: unknown;
    measurementPeriods?: unknown;
    settingsRevisions?: unknown;
    metadataEditor?: unknown;
    baselineConfigError?: unknown;
    settings?: unknown;
  };
  const x = normalizeNumber(inclination?.x, 0.1, 90);
  const y = normalizeNumber(inclination?.y, 0.1, 90);
  const relativeWarning = normalizeNumber(inclination?.relativeWarning, 0.1, 180);
  const relativeCritical = normalizeNumber(inclination?.relativeCritical, 0.1, 180);
  const validLimits = x !== null && y !== null &&
    relativeWarning !== null && relativeCritical !== null && relativeCritical > relativeWarning;

  const baselineX = normalizeNumber(baseline?.x, -180, 180);
  const baselineY = normalizeNumber(baseline?.y, -180, 180);
  const z = normalizeNumber(baseline?.z, 0, 180);
  const effectiveFrom = normalizeNumber(baseline?.effectiveFrom, 0, Number.MAX_SAFE_INTEGER);
  const from = normalizeNumber(spatialTiltFrom, 0, Number.MAX_SAFE_INTEGER);
  const xyFrom = normalizeNumber(coordinateFrom, 0, Number.MAX_SAFE_INTEGER);
  const periods = normalizeMeasurementPeriods(measurementPeriods, towerId);
  const revisions = settingsRevisions === undefined ? [] : MonitoringSettings.revisions(settingsRevisions, towerId);
  const baselineConfigError = upstreamBaselineError === true || revisions === null;
  const editor = baselineConfigError ? null : MonitoringSettings.editor(settings);
  const metadata = MonitoringSettings.metadataEditor(metadataEditor);
  return {
    baseline: baselineConfigError || baselineX === null || baselineY === null ? null : {
      x: baselineX, y: baselineY, ...(z === null ? {} : { z }),
      ...(effectiveFrom === null ? {} : { effectiveFrom })
    },
    inclination: validLimits ? { x, y, relativeWarning, relativeCritical } : null,
    ...(from === null ? {} : { spatialTiltFrom: from }),
    ...(xyFrom === null ? {} : { coordinateFrom: xyFrom }),
    ...(periods.length ? { measurementPeriods: periods } : {}),
    ...(baselineConfigError ? { baselineConfigError: true } : {}),
    ...(!baselineConfigError && revisions?.length ? { settingsRevisions: revisions } : {}),
    ...(editor ? { settings: editor } : {}),
    ...(metadata ? { metadataEditor: metadata } : {})
  };
}

async function fetchSensorData(appsScriptUrl: string, sharedSecret: string, towerId: string, update?: MonitoringWrite, range?: HistoryRange): Promise<SensorDataResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstreamResponse = await fetch(appsScriptUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(update ? { token: sharedSecret, towerId, action: "write-monitoring", ...update }
        : { token: sharedSecret, ...(towerId ? { towerId } : {}), ...(range ? { range } : {}) }),
      redirect: "follow",
      signal: controller.signal
    });
    if (!upstreamResponse.ok) {
      return sensorDataResult({ ok: false, error: "Sensor data source is unavailable." }, 502);
    }

    const responseText = await upstreamResponse.text();
    if (responseText.length > 5_000_000) {
      return sensorDataResult({ ok: false, error: "Sensor data response is too large." }, 502);
    }

    let upstreamPayload: unknown;
    try {
      upstreamPayload = JSON.parse(responseText);
    } catch {
      return sensorDataResult({ ok: false, error: "Sensor data source returned an invalid response." }, 502);
    }

    const payload = upstreamPayload as {
      ok?: unknown;
      data?: unknown;
      error?: unknown;
      errorCode?: unknown;
      meta?: { action?: unknown; towerId?: unknown; truncated?: unknown; monitoring?: unknown; range?: HistoryRange };
    };
    if (!payload || payload.ok !== true) {
      const errorCode = typeof payload?.errorCode === "string" ? payload.errorCode : "UPSTREAM_ERROR";
      const upstreamMessage = typeof payload?.error === "string" && payload.error.length <= 220
        ? payload.error
        : "Sensor data source returned an invalid response.";
      const status = errorCode === "SHEET_NOT_FOUND" ? 404
        : ["INVALID_TOWER_ID", "INVALID_SETTINGS", "BASELINE_COORDINATE_REQUIRED", "BASELINE_PITCH_RANGE", "BASELINE_Z_CONVENTION", "BASELINE_EFFECTIVE_TIME", "INVALID_HISTORY_RANGE", "INVALID_METADATA", "METADATA_OVERLAP", "METADATA_BASELINE_CONFLICT"].includes(errorCode) ? 400
        : ["SETTINGS_CONFLICT", "BASELINE_REMOVAL_CONFLICT"].includes(errorCode) ? 409
        : ["BUSY", "SETTINGS_UNAVAILABLE", "UNAUTHORIZED"].includes(errorCode) && update ? 503 : 502;
      return sensorDataResult({ ok: false, error: upstreamMessage, errorCode }, status);
    }
    if (update) {
      const monitoring = normalizeMonitoring(payload.meta?.monitoring, payload.meta?.towerId);
      if (payload.meta?.action !== "write-monitoring" || payload.meta.towerId !== towerId ||
          MonitoringSettings.writeRevision(monitoring, update.changes) !== update.revision + 1) {
        return sensorDataResult({ ok: false, error: "Apps Script did not confirm the settings update." }, 502);
      }
      return sensorDataResult({ ok: true, meta: { action: "write-monitoring", towerId, monitoring } }, 200);
    }
    if (!Array.isArray(payload.data)) {
      return sensorDataResult({ ok: false, error: "Sensor data source returned an invalid response." }, 502);
    }
    if (payload.data.length > MAXIMUM_ROWS) {
      return sensorDataResult({ ok: false, error: "Sensor data response is too large." }, 502);
    }

    if (towerId && payload.meta?.towerId !== towerId) {
      return sensorDataResult({ ok: false, error: "Apps Script responded with readings for a different tower." }, 502);
    }
    if (range && (payload.meta?.range?.from !== range.from || payload.meta.range.before !== range.before)) {
      return sensorDataResult({ ok: false, error: "Apps Script did not confirm the requested history interval." }, 502);
    }
    const data = payload.data.map(normalizeRow).filter((row): row is SensorRow => row !== null);
    if (payload.data.length > 0 && data.length === 0) {
      return sensorDataResult({ ok: false, error: "Sensor data source contains no valid rows." }, 502);
    }

    return sensorDataResult(
      {
        ok: true,
        data,
        meta: {
          received: payload.data.length,
          accepted: data.length,
          rejected: payload.data.length - data.length,
          generatedAt: new Date().toISOString(),
          truncated: payload.meta?.truncated === true,
          ...(range ? { range } : {}),
          monitoring: normalizeMonitoring(payload.meta?.monitoring, payload.meta?.towerId),
          towerId: typeof payload.meta?.towerId === "string" ? payload.meta.towerId : null
        }
      },
      200
    );
  } catch (error) {
    console.error(
      "sensor-data upstream request failed",
      error instanceof Error ? error.name : "UnknownError"
    );
    return controller.signal.aborted
      ? sensorDataResult({ ok: false, error: "Sensor data source timed out.", errorCode: "UPSTREAM_TIMEOUT" }, 504)
      : sensorDataResult({ ok: false, error: "Sensor data source is unavailable." }, 502);
  } finally {
    clearTimeout(timeoutId);
  }
}
