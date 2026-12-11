'use strict';

const path = require('path');
const { error } = require('../config/errors.js');
const { createServerStore } = require('./server-store.js');
const { createJobOperationLock } = require('../jobs/operation-lock.js');

const UNITS = Object.freeze({ SEC: 1, MIN: 60, HOUR: 3600, DAY: 86400, MONTH: 2592000 });
// Keep both SQL seconds literals within signed 32-bit range (about 68 years).
// This is an application bound, not a claim about the engine's maximum range.
const MAX_SECONDS = 2147483647;
const IDENTIFIER = /^[A-Z_][A-Z0-9_$]{0,127}$/;
const MANAGED_POLICY = /^DBUS_RET_[A-Z0-9]{16}$/;

function identifier(value, label) {
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!IDENTIFIER.test(normalized)) throw error('RETENTION_INVALID', `Invalid ${label}.`);
  return normalized;
}
function period(value, interval) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw error('RETENTION_INVALID', 'Enter a retention duration and execution interval.');
  const unit = value.unit;
  const amount = typeof value.value === 'string' && /^\d+$/.test(value.value) ? Number(value.value) : value.value;
  if (!Object.prototype.hasOwnProperty.call(UNITS, unit) || (interval && unit === 'MONTH')
    || !Number.isSafeInteger(amount) || amount < 1 || amount > Math.floor(MAX_SECONDS / UNITS[unit])) {
    throw error('RETENTION_INVALID', 'Use a positive whole number and a supported unit; each period must not exceed 2,147,483,647 seconds.');
  }
  return amount * UNITS[unit];
}
function rows(connection, sql, ...args) {
  let result;
  try {
    result = connection.query(sql, ...args);
    return result ? Array.from(result) : [];
  } finally {
    if (result && typeof result.close === 'function') result.close();
  }
}
const field = (row, name) => row && (row[name] === undefined ? row[name.toLowerCase()] : row[name]);
function defaultName() {
  return 'DBUS_RET_' + (Date.now().toString(36) + Math.random().toString(36).slice(2) + '0000000000000000').slice(0, 16).toUpperCase();
}
function failure(cause) {
  if (cause && /^(RETENTION_|DB_SERVER_)/.test(cause.code || '')) return cause;
  // Never put connection arguments/passwords in an HTTP response.
  const match = /MACHCLI-ERR-\d+/.exec(String(cause && cause.message || cause || ''));
  return error('RETENTION_OPERATION_FAILED', 'The Retention operation could not be completed. Check the database connection and permissions, then reload its current settings.',
    match ? { databaseCode: match[0] } : {});
}
function lockKey(values) {
  // A bounded filename also handles long DB identifiers. This hash is only a
  // lock namespace; it is not an authentication or confirmation token.
  let a = 2166136261, b = 2246822519;
  for (const c of JSON.stringify(values)) {
    a = Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0;
    b = Math.imul(b ^ c.charCodeAt(0), 3266489917) >>> 0;
  }
  return `retention-${a.toString(16)}-${b.toString(16)}`;
}

function createRetentionManager(options) {
  const settings = options || {};
  const store = settings.serverStore || createServerStore({ cgiRoot: settings.cgiRoot });
  const clientFactory = settings.clientFactory || ((config) => new (require('machcli').Client)(config));
  let locks = settings.operationLock;
  function operationLocks() {
    if (!locks) locks = createJobOperationLock({ directory: path.join(settings.cgiRoot, 'conf.d', '.retention-operation-locks') });
    return locks;
  }
  function withServer(params, callback, work) {
    if (!params || typeof params.server !== 'string' || !params.server.trim()) {
      callback(error('RETENTION_INVALID', 'Select a saved Database Server.')); return;
    }
    store.get(params.server, (storeError, server) => {
      if (storeError || !server) { callback(storeError || error('DB_SERVER_NOT_FOUND', 'Database Server was not found.')); return; }
      let client, connection, result, problem;
      try {
        const table = identifier(server.defaultTable || params.table, 'table name');
        if (params.table && identifier(params.table, 'table name') !== table) throw error('RETENTION_CHANGED', 'The Database table setting changed. Reload and confirm the target again.');
        const owner = identifier(server.user, 'database user');
        client = clientFactory({ host: server.host, port: server.port, user: server.user, password: server.password });
        connection = client.connect();
        result = work(connection, { server: params.server, host: server.host, port: server.port, owner, table });
      } catch (cause) { problem = failure(cause); }
      finally {
        try { if (connection) connection.close(); } catch (_) {}
        try { if (client && typeof client.close === 'function') client.close(); } catch (_) {}
      }
      callback(problem || null, result);
    });
  }
  function snapshot(connection, target) {
    const user = rows(connection, 'SELECT USER_ID FROM M$SYS_USERS WHERE NAME = ?', target.owner)[0];
    if (!user) throw error('RETENTION_UNAVAILABLE', 'The database owner could not be verified.');
    const ownerId = field(user, 'USER_ID');
    const table = rows(connection, 'SELECT ID, TYPE FROM M$SYS_TABLES WHERE NAME = ? AND USER_ID = ? AND DATABASE_ID = -1', target.table, ownerId)[0];
    const base = { server: target.server, owner: target.owner, table: target.table, exists: Boolean(table), policy: null, context: null };
    if (!table) return base;
    if (Number(field(table, 'TYPE')) !== 6) throw error('RETENTION_NOT_SUPPORTED', 'LS Retention management requires an existing TAG table.');
    base.context = JSON.stringify([target.server, target.host, target.port, target.owner, target.table, String(field(table, 'ID'))]);
    const job = rows(connection, 'SELECT POLICY_NAME, STATE FROM V$RETENTION_JOB WHERE USER_NAME = ? AND TABLE_NAME = ?', target.owner, target.table)[0];
    if (!job) return base;
    const policyName = String(field(job, 'POLICY_NAME'));
    // INTERVAL is a reserved SQL token in 8.5. Use the official catalog's '*'
    // projection, and copy only named public fields (JSH Rows also expose buffers).
    const policy = rows(connection, 'SELECT * FROM M$RETENTION WHERE USER_ID = ? AND POLICY_NAME = ?', ownerId, policyName)[0];
    if (!policy) throw error('RETENTION_UNAVAILABLE', 'The applied Retention policy could not be verified. Reload its current settings.');
    const durationSeconds = Number(field(policy, 'DURATION')), intervalSeconds = Number(field(policy, 'INTERVAL'));
    if (![durationSeconds, intervalSeconds].every(v => Number.isSafeInteger(v) && v > 0)) throw error('RETENTION_UNAVAILABLE', 'The policy periods could not be represented safely.');
    base.policy = { name: policyName, durationSeconds, intervalSeconds, state: String(field(job, 'STATE') || ''), managed: MANAGED_POLICY.test(policyName) };
    return base;
  }
  function checkExpected(params, current) {
    if (!current.exists) throw error('RETENTION_TABLE_NOT_FOUND', 'The table does not exist. Create it before configuring Retention.');
    if (typeof params.context !== 'string' || !params.context) throw error('RETENTION_INVALID', 'Reload and confirm the Retention target before applying changes.');
    if (params.context !== current.context) throw error('RETENTION_CHANGED', 'The target table changed. Reload and confirm it again.');
  }
  function tableStats(connection, target) {
    // Modal-only reads: inline status and Monitoring polling must not scan the
    // STAT view or count data. Keep epoch nanoseconds and INT64 counts as text,
    // avoiding JSH timezone parsing and JavaScript's 53-bit integer boundary.
    const stats = { rowCount: null, minTimeNs: null, maxTimeNs: null, timeZoneOffsetMinutes: null, error: null };
    try {
      // With no client TIMEZONE override, SQLCLI inherits the server timezone.
      // Machbase sessions use a fixed +/-HHMM offset. Format the known epoch
      // instant in this same connection to obtain its effective offset, even
      // for custom OS zone names that browser Intl does not recognize. Only
      // this known-zero clock is parsed as UTC; actual data remains epoch ns.
      const clock = field(rows(connection, "SELECT TO_CHAR(FROM_TIMESTAMP(0), 'YYYY-MM-DD HH24:MI:SS') AS DB_EPOCH FROM M$SYS_USERS WHERE NAME = ?", target.owner)[0], 'DB_EPOCH');
      if (typeof clock !== 'string' || !/^(1969-12-31|1970-01-01) \d{2}:\d{2}:00$/.test(clock)) throw new Error('Invalid database timezone');
      const offset = Date.parse(clock.replace(' ', 'T') + 'Z') / 60000;
      if (!Number.isInteger(offset) || Math.abs(offset) > 1439) throw new Error('Invalid database timezone offset');
      stats.timeZoneOffsetMinutes = offset;
    } catch (_) { stats.error = 'The database time zone could not be read. Refresh to retry.'; }
    try {
      // Keep COUNT(*) bare: wrapping it in TO_CHAR disables the fast whole-
      // table count path on the tested engine and scans large tables instead.
      const count = field(rows(connection, `SELECT COUNT(*) AS ROW_COUNT FROM ${target.table}`)[0], 'ROW_COUNT');
      if (typeof count === 'string' && /^\d+$/.test(count)) stats.rowCount = count;
      else if (typeof count === 'bigint' && count >= BigInt(0)) stats.rowCount = String(count);
      else if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) stats.rowCount = String(count);
      else throw new Error('Count cannot be represented exactly');
    } catch (_) { stats.error = 'Some table statistics could not be read. Refresh to retry.'; }
    try {
      const times = rows(connection, `SELECT TO_CHAR(TO_TIMESTAMP(MIN(MIN_TIME))) AS MN, TO_CHAR(TO_TIMESTAMP(MAX(MAX_TIME))) AS MX FROM V$${target.table}_STAT`)[0];
      if (!times) throw new Error('Missing statistics');
      for (const [key, alias] of [['minTimeNs', 'MN'], ['maxTimeNs', 'MX']]) {
        const value = field(times, alias);
        if (value !== null && (typeof value !== 'string' || !/^-?\d+$/.test(value))) throw new Error('Invalid time');
        stats[key] = value;
      }
    } catch (_) {
      stats.minTimeNs = null;stats.maxTimeNs = null;
      stats.error = 'Some table statistics could not be read. Refresh to retry.';
    }
    return stats;
  }
  function usersOf(connection, target, name) {
    return rows(connection, 'SELECT TABLE_NAME FROM V$RETENTION_JOB WHERE USER_NAME = ? AND POLICY_NAME = ?', target.owner, name);
  }
  function unusedDrop(connection, target, name) {
    if (usersOf(connection, target, name).length) return false;
    connection.exec(`DROP RETENTION ${name}`);
    return true;
  }
  function mutate(params, callback, action) {
    withServer(params, callback, (connection, target) => {
      const first = snapshot(connection, target);
      checkExpected(params, first);
      let handle;
      try {
        try { handle = operationLocks().acquire(lockKey([target.host, target.port, target.owner, target.table])); }
        catch (cause) {
          if (cause && cause.code === 'JOB_CONFLICT') throw error('RETENTION_BUSY', 'Another Retention request is in progress for this table. Please retry after it completes.');
          throw cause;
        }
        const current = snapshot(connection, target);
        checkExpected(params, current);
        handle.assertOwned();
        return action(connection, target, current);
      } finally { if (handle) handle.release(); }
    });
  }
  return {
    get(params, callback) {
      withServer(params, callback, (connection, target) => {
        const current = snapshot(connection, target);
        if (current.exists && (params.includeStats === true || params.includeStats === 'true')) current.stats = tableStats(connection, target);
        return current;
      });
    },
    add(params, callback) {
      let durationSeconds, intervalSeconds;
      try { durationSeconds = period(params && params.duration, false); intervalSeconds = period(params && params.interval, true); }
      catch (cause) { callback(cause); return; }
      mutate(params, callback, (connection, target, current) => {
        if (current.policy) throw error('RETENTION_ALREADY_EXISTS', 'This table already has a Retention policy. Delete its assignment before adding another.');
        let name, created = false;
        const warnings = [];
        for (let attempt = 0; attempt < 5; attempt += 1) {
          name = (settings.policyName || defaultName)();
          if (!MANAGED_POLICY.test(name)) throw error('RETENTION_INVALID', 'The generated policy name is invalid.');
          if (rows(connection, 'SELECT POLICY_NAME FROM M$RETENTION WHERE USER_ID = (SELECT USER_ID FROM M$SYS_USERS WHERE NAME = ?) AND POLICY_NAME = ?', target.owner, name).length) continue;
          connection.exec(`CREATE RETENTION ${name} DURATION ${durationSeconds} SEC INTERVAL ${intervalSeconds} SEC`);
          created = true; break;
        }
        if (!created) throw error('RETENTION_BUSY', 'A unique Retention policy name could not be allocated. Please retry.');
        try {
          // A change by an external SQL client between our reads is still
          // governed by the engine's DDL rules; these commands are not a transaction.
          connection.exec(`ALTER TABLE ${target.table} ADD RETENTION ${name}`);
        } catch (cause) {
          // This request owns only the policy it just created. Never remove a
          // pre-existing or shared policy as an ADD rollback.
          try { unusedDrop(connection, target, name); } catch (_) { warnings.push(`The newly created policy ${name} is unused but could not be removed.`); }
          const problem = failure(cause);
          problem.details = { ...problem.details, ...(warnings.length ? { warnings } : {}) };
          throw problem;
        }
        const actual = snapshot(connection, target);
        if (!actual.policy || actual.policy.name !== name) throw error('RETENTION_CHANGED', 'The policy assignment changed during the request. Reload its current settings.');
        return { ...actual, warnings };
      });
    },
    remove(params, callback) {
      mutate(params, callback, (connection, target, current) => {
        // An acknowledged/late retry after a completed removal is harmless.
        if (!current.policy) return { ...current, warnings: [] };
        if (params.policyName !== current.policy.name || Number(params.durationSeconds) !== current.policy.durationSeconds
          || Number(params.intervalSeconds) !== current.policy.intervalSeconds) {
          throw error('RETENTION_CHANGED', 'The applied policy changed. Reload and confirm the current policy before deleting it.');
        }
        connection.exec(`ALTER TABLE ${target.table} DROP RETENTION`);
        const warnings = [];
        if (current.policy.managed) {
          try { unusedDrop(connection, target, current.policy.name); }
          catch (_) { warnings.push(`Retention was disabled for this table, but unused policy ${current.policy.name} could not be removed.`); }
        }
        const actual = snapshot(connection, target);
        if (actual.policy) warnings.push('The previous assignment was removed, but another Retention policy is now applied. Review the current settings before changing them.');
        return { ...actual, warnings };
      });
    },
  };
}

module.exports = { createRetentionManager, period, MAX_SECONDS, MANAGED_POLICY };
