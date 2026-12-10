import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";
import { diskUsageLevel, diskStopNotification } from "../src/disk-monitoring.js";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const vite = await createServer({ configFile: false, root: new URL("..", import.meta.url).pathname,
  optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false },
  ssr: { external: ["react"] }, appType: "custom", logLevel: "error" });
const { default: DiskMonitoring } = await vite.ssrLoadModule("/src/components/DiskMonitoring.jsx");
after(() => vite.close());
const text = (node) => typeof node === "string" ? node : (Array.isArray(node) ? node : node?.children || []).map(text).join(" ");
const value = { enabled: true, status: 'ok', mode: 'percent', limit: 90, usedPercent: 20,
  totalBytes: 8192, usedBytes: 2048, availableBytes: 6144, stale: false };

test('only three compact filesystem values are shown; stale/OFF/errors never show old figures', async () => {
  let view;
  const show = async (value) => {
    await act(() => { if (view) view.update(React.createElement(DiskMonitoring, { value }));
      else view = create(React.createElement(DiskMonitoring, { value })); });
    return text(view.toJSON());
  };
  try {
    let output = await show(value);
    assert.equal(view.root.findAllByType('dt').length, 3);
    assert.equal(view.root.findAllByType('dd').length, 3);
    assert.match(output, /File System Total.*8 KiB.*Used.*2 KiB.*Available.*6 KiB/);
    assert.doesNotMatch(output, /LIMIT|PROTECTION|WITHIN|CHECKED|DISABLED|%/);
    assert.equal(view.root.findAllByType('section').length, 0);
    await show({ ...value, enabled: false, status: 'disabled' });
    assert.equal(view.toJSON(), null);
    await show({ ...value, enabled: false, stale: true });
    assert.equal(view.toJSON(), null);
    for (const patch of [{ stale: true }, { status: 'unavailable' }]) {
      output = await show({ ...value, ...patch });
      assert.equal(view.root.findAllByType('dd').filter(d => d.children[0] === '—').length, 3);
      assert.doesNotMatch(output, /KiB|LIMIT|PROTECTION|MEASUREMENT/);
    }
    await show({ ...value, usedPercent: 81 });
    assert.equal(view.root.findAll(n => n.type === 'dt' && n.props.className?.includes('is-warning')).length, 1);
    assert.equal(view.root.findAll(n => n.type === 'dd' && n.props.className?.includes('is-warning')).length, 1);
    await show({ ...value, status: 'blocked', usedPercent: 90, availableBytes: 0 });
    assert.equal(view.root.findAll(n => n.type === 'dd' && n.props.className?.includes('is-critical')).length, 1);
    assert.match(text(view.toJSON()), /0 B/);
  } finally { await act(() => view.unmount()); }
});

test('Available colour uses the configured mode and its boundary, including bytes', () => {
  for (const [usage, expected] of [[80.99, 'normal'], [81, 'warning'], [89.99, 'warning'], [90, 'critical']])
    assert.equal(diskUsageLevel({ ...value, usedPercent: usage }), expected);
  assert.equal(diskUsageLevel({ ...value, mode: 'bytes', limit: 2000, dataBytes: 1799, usedPercent: 99 }), 'normal');
  assert.equal(diskUsageLevel({ ...value, mode: 'bytes', limit: 2000, dataBytes: 1800 }), 'warning');
  assert.equal(diskUsageLevel({ ...value, mode: 'bytes', limit: 2000, dataBytes: 2000 }), 'critical');
  for (const patch of [{ stale: true }, { enabled: false }, { status: 'unavailable' }, { limit: NaN }, { usedPercent: undefined }])
    assert.equal(diskUsageLevel({ ...value, usedPercent: 90, ...patch }), 'normal');
});

test('stop identity distinguishes real runs without depending on each measurement timestamp', () => {
  const job = { revision: 1, controllerState: 'STOPPED', diskStopReason: 'Delete data and configure Retention' };
  assert.equal(diskStopNotification('a', { ...job, controllerState: 'RUNNING' }, {}), null);
  assert.equal(diskStopNotification('a', { ...job, diskStopReason: null }, {}), null);
  const a = diskStopNotification('a', job, { lastStoredAt: 'one' });
  assert.equal(a.eventKey, diskStopNotification('a', job, { lastStoredAt: 'one' }).eventKey);
  assert.notEqual(a.eventKey, diskStopNotification('a', job, { lastStoredAt: 'two' }).eventKey);
});
