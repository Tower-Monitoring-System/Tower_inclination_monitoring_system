export const MONITORING_ZONE = "Asia/Ho_Chi_Minh";
const VIETNAM_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: MONITORING_ZONE, year: "numeric", month: "2-digit", day: "2-digit"
});
export const MONITORING_DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: MONITORING_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
});

export function localIsoDate(timestamp = Date.now()) {
  const parts = Object.fromEntries(VIETNAM_DATE.formatToParts(timestamp).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function shiftLocalDate(date, days) {
  const timestamp = localDateTime(date);
  if (!Number.isFinite(timestamp)) return localIsoDate();
  return localIsoDate(timestamp + days * 86400000);
}

export function localDateTime(date, time = "00:00:00") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) return NaN;
  const timestamp = Date.parse(`${date}T${time}+07:00`);
  return Number.isFinite(timestamp) && localIsoDate(timestamp) === date ? timestamp : NaN;
}

export function monitoringRange({ period, day, month, year, startDate, endDate }) {
  if (period === "all") return { from: 0, before: Infinity };
  if (period === "month" || period === "year") {
    const date = period === "month" ? `${month}-01` : `${year}-01-01`;
    const from = localDateTime(date);
    if (!Number.isFinite(from)) return null;
    const next = new Date(date + "T00:00:00Z");
    next.setUTCMonth(next.getUTCMonth() + (period === "month" ? 1 : 12));
    return { from, before: localDateTime(next.toISOString().slice(0, 10)) };
  }
  const first = period === "custom" ? startDate : day;
  const last = period === "custom" ? endDate : day;
  const from = localDateTime(first);
  const through = localDateTime(last);
  return Number.isFinite(from) && from <= through ? { from, before: through + 86400000 } : null;
}
