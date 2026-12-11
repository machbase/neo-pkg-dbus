export const MAX_RETENTION_SECONDS = 2147483647;
export const RETENTION_UNITS = [
  { value: "SEC", label: "Seconds", seconds: 1 },
  { value: "MIN", label: "Minutes", seconds: 60 },
  { value: "HOUR", label: "Hours", seconds: 3600 },
  { value: "DAY", label: "Days", seconds: 86400 },
  { value: "MONTH", label: "Months (30 days)", seconds: 2592000 },
];
export function retentionSeconds(period, interval = false) {
  const unit = RETENTION_UNITS.find(unit => unit.value === period?.unit && (!interval || unit.value !== "MONTH"));
  if (!unit || !/^\d+$/.test(String(period?.value ?? ""))) return null;
  const number = Number(period.value);
  return Number.isSafeInteger(number) && number > 0 && number <= Math.floor(MAX_RETENTION_SECONDS / unit.seconds) ? number * unit.seconds : null;
}
export function retentionPeriodText(seconds) {
  for (const unit of [...RETENTION_UNITS.slice(0, 4)].reverse()) {
    if (Number.isSafeInteger(seconds) && seconds > 0 && seconds % unit.seconds === 0) {
      const amount = seconds / unit.seconds;
      return `${amount.toLocaleString()} ${amount === 1 ? unit.label.toLowerCase().replace(/s$/, "") : unit.label.toLowerCase()}`;
    }
  }
  return "—";
}
export function retentionStatusView({ loading, error, info } = {}) {
  if (loading) return { label: "Checking…", tone: "muted", title: "Checking the table's Retention settings…" };
  if (error || !info || typeof info.exists !== "boolean") return { label: "Unavailable", tone: "warning", title: "Unable to read Retention status. Open Retention or refresh Monitoring to retry." };
  if (!info.exists) return { label: "Table missing", tone: "warning", title: "Create the table before configuring Retention." };
  if (info.policy === null) return { label: "Not applied", tone: "muted", title: "No Retention policy is applied to this table." };
  const policy = info.policy;
  if (!policy || ![policy.durationSeconds, policy.intervalSeconds].every(value => Number.isSafeInteger(value) && value > 0)) {
    return { label: "Unavailable", tone: "warning", title: "The policy periods could not be verified. Open Retention to reload them." };
  }
  const period = seconds => retentionPeriodText(seconds).replace(/\b[a-z]/g, letter => letter.toUpperCase());
  const details = `${period(policy.durationSeconds)} @ ${period(policy.intervalSeconds)}`;
  return { label: details, tone: "applied", title: details };
}

export function retentionTableStatsView(stats) {
  const view = { rowCount: "—", minTime: "—", maxTime: "—", duration: "—", averagePerMinute: "—", timeZone: "Time zone unavailable" };
  if (!stats) return view;
  const offset = Number.isInteger(stats.timeZoneOffsetMinutes) && Math.abs(stats.timeZoneOffsetMinutes) <= 1439 ? stats.timeZoneOffsetMinutes : null;
  if (offset !== null) {
    const absolute = Math.abs(offset), pad = value => String(value).padStart(2, "0");
    view.timeZone = offset === 0 ? "UTC" : `UTC${offset < 0 ? "-" : "+"}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
  }
  const count = typeof stats.rowCount === "string" && /^\d+$/.test(stats.rowCount) ? BigInt(stats.rowCount) : null;
  if (count !== null) view.rowCount = count.toLocaleString();
  // A zero count may coexist briefly with stale per-Tag statistics after DELETE.
  if (count === 0n) return view;
  const epoch = value => typeof value === "string" && /^-?\d+$/.test(value) ? BigInt(value) : null;
  const min = epoch(stats.minTimeNs), max = epoch(stats.maxTimeNs);
  if (min === null || max === null || max < min) return view;
  const iso = (ns, minutes = 0) => {
    // Floor negative epochs too, so -1 ns belongs to the previous millisecond.
    const ms = ns >= 0n ? ns / 1000000n : (ns - 999999n) / 1000000n;
    // Apply only the explicit DB session offset, never the browser's local TZ.
    const date = new Date(Number(ms) + minutes * 60000);
    return Number.isFinite(date.getTime()) ? date.toISOString().replace("T", " ").replace("Z", "") : null;
  };
  const first = iso(min), last = iso(max);
  if (!first || !last) return view;
  if (offset !== null) { view.minTime = iso(min, offset) || "—";view.maxTime = iso(max, offset) || "—"; }
  const seconds = Number(max - min) / 1e9;
  let whole = Math.floor(seconds);
  const parts = [];
  for (const [unit, size] of [["d", 86400], ["h", 3600], ["m", 60]]) {
    const amount = Math.floor(whole / size);whole %= size;
    if (amount) parts.push(`${amount}${unit}`);
  }
  if (whole || !parts.length) parts.push(`${seconds < 1 ? seconds.toLocaleString(undefined, { maximumFractionDigits: 3 }) : whole}s`);
  view.duration = parts.join(" ");
  // This is a retained-data estimate, not an instantaneous collection rate.
  // Very short/zero spans cannot provide a useful per-minute estimate.
  if (count !== null && seconds >= 1) view.averagePerMinute = (Number(count) * 60 / seconds).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return view;
}
