import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const vite = await createServer({ configFile: false, root: new URL("..", import.meta.url).pathname,
  resolve: { alias: { "@product": new URL("../../products/ls/frontend/index.jsx", import.meta.url).pathname } },
  server: { middlewareMode: true, hmr: false, ws: false }, ssr: { external: ["react", "react-router"] }, appType: "custom", logLevel: "error" });
const { AppProvider, ConnectedSide, MainRoutes, MemoryRouter } = await vite.ssrLoadModule("/src/App.jsx");
const { api } = await vite.ssrLoadModule("/src/api.js");
after(() => vite.close());
const flush = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const dialogs = view => view.root.findAll(n => n.type === 'section' && n.props.role === 'dialog');
const button = (view, label) => view.root.findAll(n => n.type === 'button' && n.props['aria-label'] === label)[0];
const config = { schedule: { intervalMs: 10 }, execution: { savePolicy: 'perMethod' }, log: { level: 'info' },
  database: { server: 'localhost', table: 'DEFAULT_DBUS', valueColumn: 'VALUE' }, methodCalls: [] };
const originalWindow = globalThis.window, originalChannel = globalThis.BroadcastChannel;
const original = { settings: { ...api.settings }, jobs: { ...api.jobs } };
class Channel {
  static peers = new Set(); static sent = [];
  constructor(name) { this.name = name; Channel.peers.add(this); }
  postMessage(data) { Channel.sent.push(data); for (const p of Channel.peers) if (p !== this && p.name === this.name) queueMicrotask(() => p.onmessage?.({ data })); }
  close() { Channel.peers.delete(this); }
}
function setup() {
  globalThis.window = { addEventListener() {}, removeEventListener() {}, localStorage: { setItem() {}, removeItem() {} } };
  globalThis.BroadcastChannel = Channel;Channel.sent.length = 0;
  const job = { name: 'job-1', revision: 1, statusKnown: true, installed: true, configState: 'installed',
    controllerState: 'RUNNING', running: true, config };
  const state = { job, lastRun: { lastRunAt: 'first', lastStoredAt: 'first' },
    diskProtection: { enabled: true, status: 'ok', mode: 'percent', limit: 90, totalBytes: 8192, usedBytes: 2048, availableBytes: 6144, usedPercent: 25 } };
  api.settings.get = async () => ({ provider: null, logging: {}, defaults: { database: { server: 'localhost' } } });
  api.jobs.list = async () => [state.job];
  api.jobs.status = async () => structuredClone(state);
  return state;
}
async function mount(surface, children) {
  let view;
  await act(async () => { view = create(React.createElement(MemoryRouter, { initialEntries: [surface === 'side' ? '/' : '/jobs/job-1'] },
    React.createElement(AppProvider, { surface }, children))); });
  await flush();await flush();return view;
}
function restore() {
  Object.assign(api.settings, original.settings);Object.assign(api.jobs, original.jobs);
  if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow;
  if (originalChannel === undefined) delete globalThis.BroadcastChannel; else globalThis.BroadcastChannel = originalChannel;
}

test('a protection stop opens a modal once; polling does not reopen it and a new run does', async () => {
  const state = setup();let view;
  try {
    view = await mount('index', React.createElement(MainRoutes));
    const dl = view.root.findByProps({ className: 'neo-disk-usage' });
    let parent = dl.parent;while (parent && parent.type !== 'article') parent = parent.parent;
    assert(parent?.props.className.includes('neo-overview-card'));
    assert.equal(dialogs(view).length, 0);
    state.job = { ...state.job, controllerState: 'STOPPED', running: false,
      diskStopReason: 'Delete unnecessary data and configure Retention. Space is reclaimed gradually after DELETE. Start manually.' };
    const refresh = async () => { await act(async () => button(view, 'Refresh monitoring').props.onClick());await flush();await flush(); };
    await refresh();assert.equal(dialogs(view).length, 1);
    assert.equal(dialogs(view)[0].props['aria-label'], 'Collection stopped');
    assert.match(JSON.stringify(view.toJSON()), /Retention.*gradually after DELETE/);
    await act(async () => dialogs(view)[0].findAllByType('button').find(b => b.children.includes('OK')).props.onClick());
    for (let i = 0; i < 3; ++i) await refresh();
    assert.equal(dialogs(view).length, 0);
    state.lastRun.lastStoredAt = 'second-run';await refresh();assert.equal(dialogs(view).length, 1);
  } finally { if (view) await act(async () => view.unmount());restore(); }
});

test('a blocked Start in side opens Main modal, deduplicates transports, and allows another attempt', async () => {
  const state = setup();state.job = { ...state.job, controllerState: 'STOPPED', running: false };let side,main;
  api.jobs.start = async () => { throw { code: 'DISK_LIMIT_REACHED' }; };
  try {
    side = await mount('side', React.createElement(ConnectedSide));main = await mount('main', React.createElement(MainRoutes));
    const start = async () => { await act(async () => button(side, 'job-1 Start').props.onClick());await flush();await flush(); };
    await start();assert.equal(dialogs(side).length, 0);assert.equal(dialogs(main).length, 1);
    assert.equal(dialogs(main)[0].props['aria-label'], 'Cannot start collection');
    const message = Channel.sent.findLast(m => m.type === 'disk-alert');assert(message);
    await act(async () => dialogs(main)[0].findAllByType('button').find(b => b.children.includes('OK')).props.onClick());
    await act(async () => { for (const p of Channel.peers) p.onmessage?.({ data: message }); });await flush();
    assert.equal(dialogs(main).length, 0);
    await start();assert.equal(dialogs(main).length, 1);
  } finally {
    if (side) await act(async () => side.unmount());if (main) await act(async () => main.unmount());restore();
  }
});
