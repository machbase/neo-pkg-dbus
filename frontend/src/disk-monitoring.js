// Display-only thresholds. Collection protection remains the native policy.
export function diskUsageLevel(value) {
  if (!value?.enabled || value.stale || !["ok", "blocked"].includes(value.status)) return "normal";
  if (value.status === "blocked") return "critical";
  const usage = value.mode === "bytes" ? value.dataBytes : value.usedPercent;
  if (!Number.isFinite(usage) || !Number.isFinite(value.limit) || value.limit <= 0) return "normal";
  return usage >= value.limit ? "critical" : usage >= value.limit * 0.9 ? "warning" : "normal";
}

export function isDiskProtectionError(error) {
  return ["DISK_LIMIT_REACHED", "DISK_MEASUREMENT_FAILED"].includes(error?.code);
}

export function diskStopNotification(name, job, lastRun) {
  if (job?.controllerState !== "STOPPED" || typeof job.diskStopReason !== "string" || !job.diskStopReason) return null;
  return {
    jobName: name,
    reason: job.diskStopReason,
    stopped: true,
    eventKey: JSON.stringify([name, job.revision, job.diskStopReason, lastRun?.lastRunAt, lastRun?.lastStoredAt]),
  };
}
