import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { createServer } from 'vite';
import { MAX_RETENTION_SECONDS, retentionSeconds, retentionStatusView, retentionPeriodText, retentionTableStatsView } from '../src/retention-model.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const vite = await createServer({ configFile: false, root: new URL('..', import.meta.url).pathname,
  optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false }, ssr: { external: ['react'] }, appType: 'custom', logLevel: 'error' });
const { default: Panel } = await vite.ssrLoadModule('/src/components/RetentionPanel.jsx');
const { api } = await vite.ssrLoadModule('/src/api.js');
after(() => vite.close());
const original = { ...api.db.retention }, status = api.jobs.status;
const text = node => typeof node === 'string' ? node : (Array.isArray(node) ? node : node?.children || []).map(text).join(' ');
const flush = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
const button = (view, name) => view.root.findAll(n => n.type === 'button' && text(n.toJSON ? n.toJSON() : n).trim() === name)[0]
  || view.root.findAll(n => n.type === 'button' && n.props['aria-label'] === name)[0];
const click = async (view, name) => { const b = button(view, name);assert(b, name);assert(!b.props.disabled, name);await act(async () => { b.props.onClick(); });await flush(); };
const info = { server: 'local', owner: 'SYS', table: 'CURRENT', exists: true, policy: null, context: 'verified-current-table' };
async function mount(target = { server: 'local', table: 'CURRENT' }, props = {}) {
  let view;await act(async () => { view = create(React.createElement(Panel, { target, onClose() {}, ...props })); });await flush();return view;
}
function setup() { api.db.retention.get = async () => structuredClone(info); }
async function period(view) {
  for (const [label, value] of [['Keep data for', '10'], ['Check every', '1']]) {
    await act(async () => { view.root.findByProps({ 'aria-label': label }).props.onChange({ target: { value } }); });
    await act(async () => { view.root.findByProps({ 'aria-label': label + ' unit' }).props.onChange({ target: { value: 'MIN' } }); });
  }
}
async function cleanup(view) { if (view) await act(async () => view.unmount());Object.assign(api.db.retention, original);api.jobs.status = status; }

test('period boundaries and fixed month remain valid without implicit defaults', () => {
  for (const value of ['', '0', '-1', '1.2', '1e2', String(MAX_RETENTION_SECONDS + 1)]) assert.equal(retentionSeconds({ value, unit: 'SEC' }), null);
  assert.equal(retentionSeconds({ value: String(MAX_RETENTION_SECONDS), unit: 'SEC' }), MAX_RETENTION_SECONDS);
  assert.equal(retentionSeconds({ value: '1', unit: 'MONTH' }), 2592000);
  assert.equal(retentionSeconds({ value: '1', unit: 'MONTH' }, true), null);
  assert.equal(retentionPeriodText(600), '10 minutes');
});

test('new form starts blank, requires both periods, confirms impact and submits once', async () => {
  setup();let view;let calls = 0, release;
  api.db.retention.add = params => { calls++;assert.equal(params.context, info.context);assert.deepEqual(params.duration, { value: '10', unit: 'MIN' });return new Promise(r => { release = () => { const actual = { ...info, policy: { name: 'DBUS_RET_TEST', durationSeconds: 600, intervalSeconds: 60, state: 'WAITING' } };api.db.retention.get = async () => actual;r(actual); }; }); };
  try {
    view = await mount();assert.equal(button(view, 'Add Retention').props.disabled, true);
    assert.equal(view.root.findByProps({ 'aria-label': 'Keep data for' }).props.value, '');
    const input = view.root.findByProps({ 'aria-label': 'Keep data for' });
    assert.equal(input.props.type, 'number');assert.equal(input.props.min, '1');assert.equal(input.props.step, '1');
    assert.equal(view.root.findAll(n => n.type === 'button' && /^(Increase|Decrease) /.test(n.props['aria-label'] || '')).length, 0);
    await period(view);
    await act(async () => view.root.findByProps({ 'aria-label': 'Keep data for' }).props.onChange({ target: { value: '0' } }));
    assert.equal(view.root.findByProps({ 'aria-label': 'Keep data for' }).props['aria-invalid'], true);
    assert.equal(button(view, 'Add Retention').props.disabled, true);assert.match(text(view.toJSON()), /Enter a whole number/);
    await period(view);await click(view, 'Add Retention');assert.equal(calls, 0);
    assert.match(text(view.toJSON()), /older.*deleted.*cannot be recovered/);
    const apply = button(view, 'Apply Retention');await act(async () => { apply.props.onClick();apply.props.onClick(); });assert.equal(calls, 1);
    await act(async () => release());assert.match(text(view.toJSON()), /Retention was applied/);assert(button(view, 'Delete Retention'));
  } finally { await cleanup(view); }
});

test('missing table and metadata failure never offer a mutation', async () => {
  let view;setup();api.db.retention.get = async () => ({ ...info, exists: false });
  try {
    view = await mount();assert.match(text(view.toJSON()), /does not exist/);assert(!button(view, 'Add Retention'));
    await cleanup(view);view = null;setup();api.db.retention.get = async () => { throw new Error('Connection unavailable'); };
    view = await mount();assert.match(text(view.toJSON()), /Connection unavailable/);assert.doesNotMatch(text(view.toJSON()), /No Retention policy/);assert(!button(view, 'Add Retention'));
    setup();await click(view, 'Reload Settings');assert(button(view, 'Add Retention'));
  } finally { await cleanup(view); }
});

test('a Job resolves its current effective table when opened', async () => {
  setup();let view, got;api.jobs.status = async name => { assert.equal(name, 'a');return { job: { config: { database: { server: 'local', table: 'CURRENT' } } } }; };
  api.db.retention.get = async params => { got = params;return info; };
  try { view = await mount({ jobName: 'a' });assert.deepEqual(got, { server: 'local', table: 'CURRENT', includeStats: true }); }
  finally { await cleanup(view); }
});

test('a submitted operation survives closing, and next opening reloads the actual result', async () => {
  setup();let view, release, changed = 0;
  api.db.retention.add = () => new Promise(resolve => { release = resolve; });
  try {
    view = await mount(undefined, { onChanged() { changed++; } });await period(view);await click(view, 'Add Retention');await click(view, 'Apply Retention');
    await act(async () => view.unmount());view = null;
    const actual = { ...info, policy: { name: 'COMPLETE', durationSeconds: 600, intervalSeconds: 60, state: 'WAITING' } };
    await act(async () => release(actual));assert.equal(changed, 1);
    api.db.retention.get = async () => actual;view = await mount();assert.match(text(view.toJSON()), /COMPLETE/);
  } finally { await cleanup(view); }
});

test('lost response reloads DB state and removal cleanup warning remains visible', async () => {
  setup();let view;
  const applied = { ...info, policy: { name: 'EXTERNAL', durationSeconds: 600, intervalSeconds: 60, state: 'WAITING' } };
  api.db.retention.add = async () => { api.db.retention.get = async () => applied;throw Object.assign(new Error('request aborted'), { name: 'AbortError' }); };
  api.db.retention.remove = async params => { assert.equal(params.policyName, 'EXTERNAL');api.db.retention.get = async () => info;return { ...info, warnings: ['Retention disabled; unused policy could not be removed.'] }; };
  try {
    view = await mount();await period(view);await click(view, 'Add Retention');await click(view, 'Apply Retention');
    assert.match(text(view.toJSON()), /outcome is unknown/);assert.match(text(view.toJSON()), /EXTERNAL/);
    await click(view, 'Delete Retention');await click(view, 'Disable Retention');
    assert.match(text(view.toJSON()), /unused policy could not be removed/);assert(button(view, 'Add Retention'));
  } finally { await cleanup(view); }
});

test('API transport keeps method, structured body and abort signal for all operations', async () => {
  const oldFetch = globalThis.fetch;const calls = [], controller = new AbortController();
  globalThis.fetch = async (url, options) => { calls.push({ url, options });return { ok: true, status: 200, json: async () => ({ ok: true, data: info }) }; };
  try {
    const realApi = await import('../src/api.js');
    await realApi.api.db.retention.get({ server: 'local', table: 'A' }, { signal: controller.signal });
    await realApi.api.db.retention.add({ server: 'local', duration: { value: 1, unit: 'DAY' } }, { signal: controller.signal });
    await realApi.api.db.retention.remove({ server: 'local', policyName: 'current' }, { signal: controller.signal });
    assert.match(calls[0].url, /retention\?server=local&table=A$/);
    assert.deepEqual(calls.map(c => c.options.method), ['GET','POST','DELETE']);
    assert(calls.every(c => c.options.signal === controller.signal));
    assert.deepEqual(JSON.parse(calls[1].options.body).duration, { value: 1, unit: 'DAY' });
  } finally { globalThis.fetch = oldFetch; }
});


test('failed apply displays its partial-cleanup warning while reloading the table', async () => {
  setup();let view;
  api.db.retention.add = async () => { throw Object.assign(new Error('Apply failed.'), { details: { warnings: ['Unused DBUS_RET_PENDING could not be removed.'] } }); };
  try {
    view = await mount();await period(view);await click(view, 'Add Retention');await click(view, 'Apply Retention');
    assert.match(text(view.toJSON()), /Apply failed.*Unused DBUS_RET_PENDING could not be removed/);
    assert(button(view, 'Add Retention'));
  } finally { await cleanup(view); }
});


test('assignment status and period tooltip distinguish WAITING policies from missing or unavailable metadata', () => {
  const applied = { ...info, policy: { durationSeconds: 10800, intervalSeconds: 3600, state: 'WAITING' } };
  assert.deepEqual(retentionStatusView({ info: applied }), { label: '3 Hours @ 1 Hour', tone: 'applied', title: '3 Hours @ 1 Hour' });
  assert.equal(retentionStatusView({ info }).label, 'Not applied');
  assert.equal(retentionStatusView({ info: { ...info, exists: false } }).label, 'Table missing');
  for (const state of [{ error: true }, {}, { info: { exists: true } }, { info: { ...info, policy: { durationSeconds: -1, intervalSeconds: 0 } } }]) assert.equal(retentionStatusView(state).label, 'Unavailable');
  assert.equal(retentionStatusView({ loading: true, info: applied }).label, 'Checking…');
});

test('stored-data summary preserves exact counts and epoch calculations, and avoids invalid rate estimates', () => {
  const stats = { rowCount: '1200', minTimeNs: '1700000000123456789', maxTimeNs: '1700000120123456789', timeZoneOffsetMinutes: 0 };
  const result = retentionTableStatsView(stats);
  assert.equal(result.rowCount, (1200).toLocaleString());assert.equal(result.minTime, '2023-11-14 22:13:20.123');
  assert.equal(result.maxTime, '2023-11-14 22:15:20.123');assert.equal(result.duration, '2m');assert.equal(result.averagePerMinute, '600');
  assert.equal(retentionTableStatsView({ ...stats, rowCount: '9007199254740993' }).rowCount, 9007199254740993n.toLocaleString());
  for (const value of [undefined, { rowCount: '0' }, { ...stats, rowCount: '0' }, { ...stats, minTimeNs: null }, { ...stats, maxTimeNs: stats.minTimeNs }, { ...stats, maxTimeNs: '1700000000123456790' }, { ...stats, maxTimeNs: '1' }, { ...stats, minTimeNs: 'bad' }, { ...stats, maxTimeNs: '999999999999999999999999999' }]) {
    assert.equal(retentionTableStatsView(value).averagePerMinute, '—');
  }
  assert.equal(retentionTableStatsView({ minTimeNs: '-1', maxTimeNs: '1', timeZoneOffsetMinutes: 0 }).minTime, '1969-12-31 23:59:59.999');
});

test('data-range display follows the DB offset while elapsed period and rate remain timezone independent', () => {
  const stats = { rowCount: '1200', minTimeNs: '1700000000123456789', maxTimeNs: '1700000120123456789' };
  for (const [offset, label, expected] of [[540,'UTC+09:00','2023-11-15 07:13:20.123'],[-240,'UTC-04:00','2023-11-14 18:13:20.123'],[345,'UTC+05:45','2023-11-15 03:58:20.123'],[-30,'UTC-00:30','2023-11-14 21:43:20.123'],[0,'UTC','2023-11-14 22:13:20.123']]) {
    const result = retentionTableStatsView({ ...stats, timeZoneOffsetMinutes: offset });
    assert.equal(result.timeZone, label);assert.equal(result.minTime, expected);assert.equal(result.duration, '2m');assert.equal(result.averagePerMinute, '600');
  }
  for (const offset of [undefined, null, '540', 1440, -1440, 0.5]) {
    const result = retentionTableStatsView({ ...stats, timeZoneOffsetMinutes: offset });
    assert.equal(result.timeZone, 'Time zone unavailable');assert.equal(result.minTime, '—');assert.equal(result.maxTime, '—');
    assert.equal(result.duration, '2m');assert.equal(result.averagePerMinute, '600');
  }
});

test('only modal reads request statistics; manual refresh updates without background polling', async () => {
  setup();let view, calls = 0;
  const stats = { rowCount: '1200', minTimeNs: '1700000000123456789', maxTimeNs: '1700000120123456789', timeZoneOffsetMinutes: 540 };
  api.db.retention.get = async params => { calls++;assert.equal(params.includeStats, true);return { ...info, stats: { ...stats, rowCount: calls === 1 ? '1200' : '2400' } }; };
  try {
    view = await mount();assert.match(text(view.toJSON()), /First data \(UTC\+09:00\).*2023-11-15 07:13:20.123.*2m.*not the current input rate/);
    assert.equal(calls, 1);await act(async () => view.update(React.createElement(Panel, { target: { server: 'local', table: 'CURRENT' }, onClose() {} })));await flush();assert.equal(calls, 1);
    await click(view, 'Refresh');assert.equal(calls, 2);assert.match(text(view.toJSON()), new RegExp((2400).toLocaleString()));
  } finally { await cleanup(view); }
});

test('statistics failure permits retention changes and does not turn successful ADD into failure', async () => {
  setup();let view;
  api.db.retention.get = async () => ({ ...info, stats: { rowCount: '1200', error: 'Some table statistics could not be read.' } });
  const actual = { ...info, policy: { name: 'SAVED', durationSeconds: 600, intervalSeconds: 60, state: 'WAITING' } };
  api.db.retention.add = async () => { api.db.retention.get = async () => { throw new Error('refresh failed'); };return actual; };
  try {
    view = await mount();assert.match(text(view.toJSON()), /statistics could not be read/);
    await period(view);await click(view, 'Add Retention');await click(view, 'Apply Retention');
    assert.match(text(view.toJSON()), /Retention was applied/);assert.match(text(view.toJSON()), /SAVED/);
    assert.match(text(view.toJSON()), /statistics could not be refreshed/);assert(button(view, 'Delete Retention'));
    assert.equal(view.root.findAll(n => n.props.role === 'alert').length, 0);
  } finally { await cleanup(view); }
});
