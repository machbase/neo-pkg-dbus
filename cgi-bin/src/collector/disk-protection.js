'use strict';

const { error } = require('../config/errors.js');

function diskControlError(exitCode) {
  if (exitCode === 20) return error('DISK_LIMIT_REACHED',
    'Disk usage has reached the configured limit. Delete unnecessary data and configure Retention or shorten its retention period. Disk space may be reclaimed gradually after DELETE. Wait until measured usage falls below the limit, then start collection manually.');
  if (exitCode === 21) return error('DISK_MEASUREMENT_FAILED',
    'Disk usage cannot be verified. Check the internal disk protection settings and storage access before starting collection.');
  return null;
}

function diskMonitoring(overview) {
  const value = overview.runtime && overview.runtime.diskProtection;
  const serviceState = overview.service && overview.service.controllerState || 'UNKNOWN';
  const active = ['RUNNING', 'STARTING'].includes(serviceState);
  const checkedAt = value && Date.parse(value.checkedAt);
  const old = !Number.isFinite(checkedAt) || Date.now() - checkedAt > Math.max(30000, Number(value.checkIntervalMs || 5000) * 3 + 10000);
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value, serviceState, stale: !active || (value.enabled === true && old) }
    : { status: 'unavailable', serviceState, stale: true };
}

module.exports = { diskControlError, diskMonitoring };
