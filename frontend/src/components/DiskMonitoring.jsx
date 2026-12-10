import React from "react";
import { diskUsageLevel } from "../disk-monitoring";

function bytes(value) {
  if (!Number.isFinite(value) || value < 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let amount = value;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index += 1; }
  return `${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${units[index]}`;
}

export default function DiskMonitoring({ value }) {
  if (!value || value.enabled === false) return null;
  // Never show an old measurement as current after service stop or lookup failure.
  const measured = value.enabled === true && !value.stale && ["ok", "blocked"].includes(value.status);
  const level = diskUsageLevel(value);
  const hint = level === "critical" ? "Storage limit reached" : level === "warning" ? "Approaching the storage limit" : undefined;
  return <dl className="neo-disk-usage" aria-label="File system storage">
    <dt>File System Total</dt><dd>{measured ? bytes(value.totalBytes) : "—"}</dd>
    <dt>Used</dt><dd>{measured ? bytes(value.usedBytes) : "—"}</dd>
    <dt className={`neo-disk-usage__available${level !== "normal" ? ` is-${level}` : ""}`} title={hint}>Available</dt>
    <dd className={`neo-disk-usage__available${level !== "normal" ? ` is-${level}` : ""}`} title={hint}>{measured ? bytes(value.availableBytes) : "—"}</dd>
  </dl>;
}
