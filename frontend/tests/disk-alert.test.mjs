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
const originalRetention = { ...api.db.retention };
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
  api.db.retention.get = async () => ({ server: 'localhost', owner: 'SYS', table: 'DEFAULT_DBUS', exists: true, policy: null, context: 'current' });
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
  Object.assign(api.db.retention, originalRetention);Object.assign(api.settings, original.settings);Object.assign(api.jobs, original.jobs);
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


test('Retention remains accessible with protection OFF and above a stop dialog', async () => {
  const state = setup();let view;
  const settings = api.settings.get;api.settings.get = async () => ({ ...(await settings()), provider: { id: 'ls-plc', jobMode: 'fixed' } });
  try {
    state.diskProtection = { enabled: false, status: 'disabled' };
    view = await mount('index', React.createElement(MainRoutes));
    assert.equal(view.root.findAllByProps({ className: 'neo-disk-usage' }).length, 0);
    let open = view.root.findAll(n => n.type === 'button' && n.children.some(c => c === 'Retention'))[0];assert(open);
    await act(async () => open.props.onClick());await flush();
    assert.equal(dialogs(view).length, 1);assert.equal(dialogs(view)[0].props['aria-label'], 'Retention');
    await act(async () => dialogs(view)[0].findAllByType('button').findLast(b => b.children.includes('Close')).props.onClick());
    state.job = { ...state.job, controllerState: 'STOPPED', running: false, diskStopReason: 'Disk protection stopped collection.' };
    state.lastRun.lastStoredAt = 'stop-event';
    await act(async () => button(view, 'Refresh monitoring').props.onClick());await flush();await flush();
    assert.equal(dialogs(view)[0].props['aria-label'], 'Collection stopped');
    open = dialogs(view)[0].findAll(n => n.type === 'button' && n.children.includes('Retention'))[0];assert(open);
    await act(async () => open.props.onClick());await flush();
    assert.deepEqual(dialogs(view).map(d => d.props['aria-label']), ['Collection stopped', 'Retention']);
    await act(async () => dialogs(view)[1].findAllByType('button').findLast(b => b.children.includes('Close')).props.onClick());
    assert.deepEqual(dialogs(view).map(d => d.props['aria-label']), ['Collection stopped']);
  } finally { if (view) await act(async () => view.unmount());restore(); }
});

test('Monitoring Retention status skips automatic polling and refreshes after operator actions', async () => {
  const state=setup();let view,reads=0,policy=null;
  const settings=api.settings.get;api.settings.get=async()=>({...await settings(),provider:{id:'ls-plc',jobMode:'fixed'}});
  const info=()=>({server:'localhost',owner:'SYS',table:'DEFAULT_DBUS',exists:true,context:'current',policy});
  api.db.retention.get=async()=>{reads++;return structuredClone(info());};
  api.db.retention.add=async()=>{policy={name:'MANAGED',durationSeconds:10800,intervalSeconds:3600,state:'WAITING'};return info();};
  const originalInterval=globalThis.setInterval;const callbacks=[];
  globalThis.setInterval=(callback,delay,...args)=>{if(delay===5000){callbacks.push(callback);return originalInterval(callback,100000000,...args);}return originalInterval(callback,delay,...args);};
  const label=()=>view.root.findAll(n=>n.type==='span'&&n.props['aria-label']==='Retention status')[0];
  const byText=(dialog,name)=>dialog.findAll(n=>n.type==='button'&&n.children.includes(name))[0];
  try {
    view=await mount('index',React.createElement(MainRoutes));assert.equal(label().children[0],'Not applied');assert.equal(reads,1);assert(callbacks.length);
    await act(async()=>callbacks.forEach(fn=>fn()));await flush();await flush();assert.equal(reads,1);
    await act(async()=>button(view,'Refresh monitoring').props.onClick());await flush();assert.equal(reads,2);
    let open=view.root.findAll(n=>n.type==='button'&&n.children.includes('Retention'))[0];await act(async()=>open.props.onClick());await flush();assert.equal(reads,3);
    const dialog=dialogs(view)[0];
    for(const [name,value,unit] of [['Keep data for','3','HOUR'],['Check every','1','HOUR']]){
      await act(async()=>dialog.findByProps({'aria-label':name}).props.onChange({target:{value}}));
      await act(async()=>dialog.findByProps({'aria-label':name+' unit'}).props.onChange({target:{value:unit}}));
    }
    await act(async()=>byText(dialog,'Add Retention').props.onClick());await act(async()=>byText(dialog,'Apply Retention').props.onClick());await flush();
    // The dialog also rereads its optional table statistics after applying.
    assert.equal(label().children[0],'3 Hours @ 1 Hour');assert.equal(label().props.title,'3 Hours @ 1 Hour');assert.equal(reads,5);
    // Closing after an external change also refreshes the entry status.
    policy=null;await act(async()=>byText(dialog,'Close').props.onClick());await flush();
    assert.equal(label().children[0],'Not applied');assert.equal(reads,6);
  } finally {globalThis.setInterval=originalInterval;if(view)await act(async()=>view.unmount());restore();}
});
