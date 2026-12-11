'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRetentionManager, period, MAX_SECONDS } = require('../src/db/retention-manager.js');
const { createDbApi } = require('../src/cgi/db-api.js');
const http = require('../src/cgi/http.js');
const POLICY = 'DBUS_RET_1234567890ABCDEF';
const call = (manager, method, params) => new Promise((resolve, reject) => manager[method](params, (e, v) => e ? reject(e) : resolve(v)));
function fixture() {
  const server = { host: '127.0.0.1', port: 5656, user: 'sys', password: 'private-password', defaultTable: 'A' };
  const tables = new Map([['A', { ID: 10, TYPE: 6 }], ['B', { ID: 11, TYPE: 6 }]]);
  const policies = new Map(), assignments = new Map();
  const state = { queries: [], commands: [], closes: 0, releases: 0, busy: false, failAdd: false, failDrop: false, rowCloses: 0 };
  function query(sql, ...args) {
    state.queries.push({ sql, args });let result;
    if (sql.includes('M$RETENTION')) {
      assert(sql.includes('USER_ID ='));const name = args[1];result = policies.has(name) ? [{ USER_ID: 1, POLICY_NAME: name, ...policies.get(name) }] : [];
    } else if (sql.includes('AS DB_EPOCH')) {
      assert.equal(args[0], 'SYS');
      if (state.failTimezone) throw new Error('private-password timezone failure');
      result = [{ DB_EPOCH: state.dbEpoch ?? '1970-01-01 09:00:00' }];
    } else if (sql.includes('M$SYS_USERS')) { assert.equal(args[0], 'SYS');result = [{ USER_ID: 1 }]; }
    else if (sql.includes('M$SYS_TABLES')) { assert(sql.includes('USER_ID = ?'));assert.equal(args[1], 1);result = tables.has(args[0]) ? [tables.get(args[0])] : []; }
    else if (sql.includes('V$RETENTION_JOB')) {
      assert(sql.includes('USER_NAME = ?'));assert.equal(args[0], 'SYS');
      if (sql.includes('TABLE_NAME = ?')) result = assignments.has(args[1]) ? [{ POLICY_NAME: assignments.get(args[1]), STATE: 'WAITING' }] : [];
      else result = [...assignments].filter(([, p]) => p === args[1]).map(([t]) => ({ TABLE_NAME: t }));
    } else if (sql === 'SELECT COUNT(*) AS ROW_COUNT FROM A') {
      if (state.failCount) throw new Error('private-password count failure');
      result = [{ ROW_COUNT: state.count ?? '1200' }];
    } else if (sql === 'SELECT TO_CHAR(TO_TIMESTAMP(MIN(MIN_TIME))) AS MN, TO_CHAR(TO_TIMESTAMP(MAX(MAX_TIME))) AS MX FROM V$A_STAT') {
      if (state.failStats) throw new Error('private-password stats failure');
      result = state.times ?? [{ MN: '1700000000123456789', MX: '1700000120123456789' }];
    } else throw new Error('Unexpected query: ' + sql);
    result.close = () => state.rowCloses++;
    return result;
  }
  function exec(sql) {
    state.commands.push(sql);let m;
    if ((m = /^CREATE RETENTION (\w+) DURATION (\d+) SEC INTERVAL (\d+) SEC$/.exec(sql))) {
      if (policies.has(m[1])) throw new Error('already exists');policies.set(m[1], { DURATION: Number(m[2]), INTERVAL: Number(m[3]) });
    } else if ((m = /^ALTER TABLE (\w+) ADD RETENTION (\w+)$/.exec(sql))) {
      if (state.failAdd) throw new Error('MACHCLI-ERR-2700: injected ADD failure');
      if (assignments.has(m[1])) throw new Error('already applied');assignments.set(m[1], m[2]);
    } else if ((m = /^ALTER TABLE (\w+) DROP RETENTION$/.exec(sql))) { assignments.delete(m[1]);if (state.afterDetach) state.afterDetach(); }
    else if ((m = /^DROP RETENTION (\w+)$/.exec(sql))) {
      if (state.failDrop) throw new Error('MACHCLI-ERR-2702: injected cleanup failure');
      if ([...assignments.values()].includes(m[1])) throw new Error('policy in use');policies.delete(m[1]);
    } else throw new Error('Unexpected command: ' + sql);
  }
  const manager = createRetentionManager({
    serverStore: { get(name, cb) { cb(null, name === 'local' ? server : null); } },
    policyName: () => POLICY,
    operationLock: { acquire() { if (state.busy) throw Object.assign(new Error('busy'), { code: 'JOB_CONFLICT' });return { assertOwned() {}, release() { state.releases++; } }; } },
    clientFactory(config) { assert.equal(config.password, 'private-password');return { connect: () => ({ query, exec, close() { state.closes++; } }), close() {} }; },
  });
  const params = { server: 'local', table: 'A' };
  const draft = async () => ({ ...params, context: (await call(manager, 'get', params)).context, duration: { value: '2', unit: 'DAY' }, interval: { value: '1', unit: 'HOUR' } });
  const removal = (info) => ({ ...params, context: info.context, policyName: info.policy.name, durationSeconds: info.policy.durationSeconds, intervalSeconds: info.policy.intervalSeconds });
  return { manager, server, tables, policies, assignments, state, params, draft, removal };
}

test('retention periods reject blank, fractional, zero, injection and overflow values', () => {
  assert.equal(period({ value: '2', unit: 'MONTH' }, false), 5184000);
  assert.equal(period({ value: MAX_SECONDS, unit: 'SEC' }, true), MAX_SECONDS);
  for (const value of [undefined, {}, { value: '', unit: 'DAY' }, { value: 0, unit: 'DAY' }, { value: -1, unit: 'DAY' }, { value: 1.5, unit: 'DAY' }, { value: '1; DROP TABLE A', unit: 'SEC' }, { value: 1, unit: '__proto__' }, { value: MAX_SECONDS + 1, unit: 'SEC' }, { value: MAX_SECONDS, unit: 'DAY' }])
    assert.throws(() => period(value, false), e => e.code === 'RETENTION_INVALID');
  assert.throws(() => period({ value: 1, unit: 'MONTH' }, true), e => e.code === 'RETENTION_INVALID');
});

test('retention complete create/apply/read/remove cycle uses DB metadata and closes all resources', async () => {
  const f = fixture();assert.equal((await call(f.manager, 'get', f.params)).policy, null);
  const added = await call(f.manager, 'add', await f.draft());
  assert.deepEqual(added.policy, { name: POLICY, durationSeconds: 172800, intervalSeconds: 3600, state: 'WAITING', managed: true });
  assert(!JSON.stringify(added).includes('private-password'));assert(!JSON.stringify(added).includes('buffer'));
  const removed = await call(f.manager, 'remove', f.removal(added));assert.equal(removed.policy, null);assert.equal(f.policies.size, 0);
  assert.equal((await call(f.manager, 'remove', f.removal(added))).policy, null);
  assert.equal(f.state.releases, 3);assert.equal(f.state.closes, 5);assert.equal(f.state.rowCloses, f.state.queries.length);
});

test('missing/replaced tables, stale profiles and no confirmation cannot mutate DB', async () => {
  for (const scenario of ['missing', 'replaced', 'profile', 'unconfirmed']) {
    const f = fixture(), d = await f.draft();
    if (scenario === 'missing') f.tables.delete('A');
    if (scenario === 'replaced') f.tables.set('A', { ID: 99, TYPE: 6 });
    if (scenario === 'profile') f.server.defaultTable = 'B';
    if (scenario === 'unconfirmed') delete d.context;
    await assert.rejects(call(f.manager, 'add', d), e => /^RETENTION_/.test(e.code));assert.equal(f.state.commands.length, 0);
  }
  const f = fixture();f.tables.delete('A');const missing = await call(f.manager, 'get', f.params);assert.equal(missing.exists, false);assert.equal(missing.context, null);
});

test('external policy is detached without dropping its object; managed shared policy is preserved', async () => {
  for (const name of ['EXTERNAL_POLICY', POLICY]) {
    const f = fixture();f.policies.set(name, { DURATION: 60, INTERVAL: 10 });f.assignments.set('A', name);
    if (name === POLICY) f.assignments.set('B', name);
    const info = await call(f.manager, 'get', f.params);await call(f.manager, 'remove', f.removal(info));
    assert.equal(f.assignments.has('A'), false);assert(f.policies.has(name));
    assert.equal(f.state.commands.some(s => s.startsWith('DROP RETENTION')), false);
    if (name === POLICY) assert.equal(f.assignments.get('B'), POLICY);
  }
});

test('ADD rollback removes only its own unused object and releases the operation lock', async () => {
  const f = fixture();f.state.failAdd = true;
  await assert.rejects(call(f.manager, 'add', await f.draft()), e => e.code === 'RETENTION_OPERATION_FAILED');
  assert.equal(f.policies.size, 0);assert.equal(f.assignments.size, 0);assert.equal(f.state.releases, 1);
});

test('detach succeeds even when cleanup fails and the response explains the partial outcome', async () => {
  const f = fixture(), added = await call(f.manager, 'add', await f.draft());f.state.failDrop = true;
  const result = await call(f.manager, 'remove', f.removal(added));
  assert.equal(result.policy, null);assert.equal(f.policies.size, 1);assert.equal(result.warnings.length, 1);assert.equal(f.assignments.size, 0);
});

test('changed assignments, duplicate additions and concurrent operations are not silently overwritten', async () => {
  const f = fixture(), added = await call(f.manager, 'add', await f.draft());
  await assert.rejects(call(f.manager, 'add', await f.draft()), e => e.code === 'RETENTION_ALREADY_EXISTS');
  f.policies.set('OTHER', { DURATION: 60, INTERVAL: 10 });f.assignments.set('A', 'OTHER');
  await assert.rejects(call(f.manager, 'remove', f.removal(added)), e => e.code === 'RETENTION_CHANGED');assert.equal(f.assignments.get('A'), 'OTHER');
  f.state.busy = true;await assert.rejects(call(f.manager, 'remove', f.removal(added)), e => e.code === 'RETENTION_BUSY');
});

test('metadata failure is never reported as an unapplied policy and raw errors do not leak passwords', async () => {
  const f = fixture();f.assignments.set('A', 'MISSING');
  await assert.rejects(call(f.manager, 'get', f.params), e => e.code === 'RETENTION_UNAVAILABLE');
  const m = createRetentionManager({ serverStore: { get(n, cb) { cb(null, f.server); } }, clientFactory() { throw new Error('private-password'); } });
  await assert.rejects(call(m, 'get', f.params), e => e.code === 'RETENTION_OPERATION_FAILED' && !JSON.stringify(e).includes('private-password'));
});

test('retention endpoint dispatches GET/POST/DELETE separately from the running-Job profile edit gate', () => {
  for (const [method, operation, status] of [['GET', 'get', 200], ['POST', 'add', 201], ['DELETE', 'remove', 200]]) {
    const calls = [], replies = [];
    const api = createDbApi({ productPolicy: { target: 'ls' }, store: {}, viewer: {}, metadataReader: {}, method: () => method,
      retention: { [operation](params, cb) { calls.push(params);cb(null, { exists: true }); } },
      http: { ...http, readQuery: () => ({ ok: true, value: { server: 'local' } }), readBody: () => ({ ok: true, value: { server: 'local' } }), reply(code, data) { replies.push({ code, data }); }, fail(e) { throw e; } },
    });
    api.run('table-retention');assert.equal(calls.length, 1);assert.equal(replies[0].code, status);
  }
  for (const code of ['RETENTION_BUSY', 'RETENTION_CHANGED', 'RETENTION_NOT_SUPPORTED']) assert.equal(http.statusForError({ code }), 409);
});

test('unsupported table types and unsafe identifiers never issue a DDL command', async () => {
  const f = fixture();f.tables.set('A', { ID: 10, TYPE: 0 });
  await assert.rejects(call(f.manager, 'get', f.params), e => e.code === 'RETENTION_NOT_SUPPORTED');
  f.tables.set('A', { ID: 10, TYPE: 6 });
  for (const value of ['A; DROP TABLE B', 'SYS.A', '../A', '', 'A"']) {
    f.server.defaultTable = value;
    await assert.rejects(call(f.manager, 'get', { server: 'local', table: value }), e => e.code === 'RETENTION_INVALID');
  }
  assert.equal(f.state.commands.length, 0);
});


test('failed ADD and failed rollback report the remaining owned policy explicitly', async () => {
  const f = fixture();f.state.failAdd = true;f.state.failDrop = true;
  await assert.rejects(call(f.manager, 'add', await f.draft()), e => e.code === 'RETENTION_OPERATION_FAILED' && e.details.warnings.some(w => w.includes(POLICY)));
  assert(f.policies.has(POLICY));assert.equal(f.assignments.size, 0);assert.equal(f.state.releases, 1);
});


test('an external reattachment after detach is returned as current state with a warning', async () => {
  const f = fixture(), added = await call(f.manager, 'add', await f.draft());
  f.state.afterDetach = () => { f.policies.set('EXTERNAL', { DURATION: 120, INTERVAL: 60 });f.assignments.set('A', 'EXTERNAL'); };
  const result = await call(f.manager, 'remove', f.removal(added));
  assert.equal(result.policy.name, 'EXTERNAL');assert(result.warnings.some(w => /another Retention policy/.test(w)));
  assert(f.policies.has('EXTERNAL'));assert(!f.policies.has(POLICY));
});

test('table statistics are opt-in, exact text and never queried by status or mutation', async () => {
  const f = fixture();
  for (const includeStats of [undefined, false, 'false', '1']) {
    const result = await call(f.manager, 'get', { ...f.params, includeStats });assert(!('stats' in result));
  }
  assert(!f.state.queries.some(q => /COUNT\(\*\)|_STAT/.test(q.sql)));
  f.state.count = '9007199254740993';
  const result = await call(f.manager, 'get', { ...f.params, includeStats: 'true' });
  assert.deepEqual(result.stats, { rowCount: f.state.count, minTimeNs: '1700000000123456789', maxTimeNs: '1700000120123456789', timeZoneOffsetMinutes: 540, error: null });
  for (const count of [1200, 9007199254740993n]) {
    f.state.count = count;
    assert.equal((await call(f.manager, 'get', { ...f.params, includeStats: true })).stats.rowCount, String(count));
  }
  f.state.count = Number.MAX_SAFE_INTEGER + 1;
  const unsafe = await call(f.manager, 'get', { ...f.params, includeStats: true });
  assert.equal(unsafe.stats.rowCount, null);assert(unsafe.stats.error);
  const n = f.state.queries.filter(q => /COUNT\(\*\)|_STAT/.test(q.sql)).length;
  const added = await call(f.manager, 'add', { ...await f.draft(), includeStats: true });
  assert(!('stats' in added));assert.equal(f.state.queries.filter(q => /COUNT\(\*\)|_STAT/.test(q.sql)).length, n);
  assert.equal(f.state.rowCloses, f.state.queries.length);
});

test('empty/partial statistics keep policy metadata usable and redact driver errors', async () => {
  const f = fixture();f.state.count = '0';f.state.times = [{ MN: null, MX: null }];
  let result = await call(f.manager, 'get', { ...f.params, includeStats: true });
  assert.deepEqual(result.stats, { rowCount: '0', minTimeNs: null, maxTimeNs: null, timeZoneOffsetMinutes: 540, error: null });
  f.state.failStats = true;
  result = await call(f.manager, 'get', { ...f.params, includeStats: true });
  assert.equal(result.exists, true);assert.equal(result.policy, null);assert.equal(result.stats.rowCount, '0');assert(result.stats.error);
  assert(!JSON.stringify(result).includes('private-password'));
  f.state.failStats = false;f.state.failCount = true;f.state.times = [{ MN: '1700000000000000001', MX: '1700000000000000002' }];
  result = await call(f.manager, 'get', { ...f.params, includeStats: true });
  assert.equal(result.stats.rowCount, null);assert.equal(result.stats.minTimeNs, '1700000000000000001');assert(result.stats.error);
  f.tables.delete('A');
  result = await call(f.manager, 'get', { ...f.params, includeStats: true });assert(!('stats' in result));
});

test('database timezone uses the actual session clock and never guesses from another session or the host', async () => {
  const f = fixture();
  for (const [clock, offset] of [['1970-01-01 00:00:00', 0], ['1970-01-01 09:00:00', 540], ['1969-12-31 20:00:00', -240], ['1970-01-01 05:45:00', 345], ['1969-12-31 23:30:00', -30], ['1970-01-01 23:59:00', 1439]]) {
    f.state.dbEpoch = clock;
    const result = await call(f.manager, 'get', { ...f.params, includeStats: true });
    assert.equal(result.stats.timeZoneOffsetMinutes, offset);assert.equal(result.stats.error, null);
  }
  for (const clock of ['', 'wrong', '1970-01-02 00:00:00', '1970-01-01 24:00:00', '1970-01-01 09:00:01']) {
    f.state.dbEpoch = clock;
    const result = await call(f.manager, 'get', { ...f.params, includeStats: true });
    assert.equal(result.stats.timeZoneOffsetMinutes, null);assert.match(result.stats.error, /time zone/);
    assert.equal(result.stats.rowCount, '1200');assert.equal(result.policy, null);
  }
  f.state.failTimezone = true;
  const result = await call(f.manager, 'get', { ...f.params, includeStats: true });
  assert.equal(result.stats.timeZoneOffsetMinutes, null);assert(!JSON.stringify(result).includes('private-password'));
});
