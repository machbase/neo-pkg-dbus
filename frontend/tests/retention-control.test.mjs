import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { createServer } from 'vite';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const vite = await createServer({ configFile: false, root: new URL('..', import.meta.url).pathname,
  optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false }, ssr: { external: ['react'] }, appType: 'custom', logLevel: 'error' });
const { default: Control } = await vite.ssrLoadModule('/src/components/RetentionControl.jsx');
const { api } = await vite.ssrLoadModule('/src/api.js');
after(() => vite.close());
const originalGet = api.db.retention.get, originalStatus = api.jobs.status;
const info = { server: 'local', table: 'A', owner: 'SYS', exists: true, policy: null };
const applied = { ...info, policy: { durationSeconds: 10800, intervalSeconds: 3600, state: 'WAITING' } };
const flush = async () => { await act(async () => new Promise(resolve => setTimeout(resolve, 0))); };
const badge = view => view.root.findByProps({ 'aria-label': 'Retention status' });
async function cleanup(view) { if(view)await act(async()=>view.unmount());api.db.retention.get=originalGet;api.jobs.status=originalStatus; }

test('status fetches on entry or explicit refresh, not on unrelated parent rerenders', async () => {
  let view, calls=0, opens=0, props={server:'local',table:'A',refreshKey:0,onOpen(){opens++;}};
  api.db.retention.get=async params=>{assert(!('includeStats' in params));calls++;return calls===1?applied:info;};
  try {
    await act(async()=>{view=create(React.createElement(Control,props));});await flush();
    assert.equal(badge(view).children[0],'3 Hours @ 1 Hour');assert.equal(badge(view).props.title,'3 Hours @ 1 Hour');
    for(let i=0;i<3;i++)await act(async()=>view.update(React.createElement(Control,{...props})));
    assert.equal(calls,1);
    await act(async()=>view.root.findByType('button').props.onClick());assert.equal(opens,1);
    props={...props,refreshKey:1};await act(async()=>view.update(React.createElement(Control,props)));await flush();
    assert.equal(calls,2);assert.equal(badge(view).children[0],'Not applied');assert.doesNotMatch(badge(view).props.title,/@/);
  } finally { await cleanup(view); }
});

test('an old table response cannot replace the new table state', async () => {
  let view, release, oldSignal;
  api.db.retention.get=(params,options)=>params.table==='A'?new Promise(r=>{release=r;oldSignal=options.signal;}):Promise.resolve({...info,table:'B'});
  try {
    await act(async()=>{view=create(React.createElement(Control,{server:'local',table:'A'}));});
    await act(async()=>view.update(React.createElement(Control,{server:'local',table:'B'})));await flush();
    assert.equal(oldSignal.aborted,true);assert.equal(badge(view).children[0],'Not applied');
    await act(async()=>release(applied));assert.equal(badge(view).children[0],'Not applied');
  } finally { await cleanup(view); }
});

test('failed metadata is unavailable until refreshed; a missing table is not shown as Not applied', async () => {
  let view;
  api.db.retention.get=async()=>{throw new Error('network');};
  try {
    await act(async()=>{view=create(React.createElement(Control,{server:'local',table:'A',refreshKey:0}));});await flush();
    assert.equal(badge(view).children[0],'Unavailable');
    api.db.retention.get=async()=>({...info,exists:false});
    await act(async()=>view.update(React.createElement(Control,{server:'local',table:'A',refreshKey:1})));await flush();
    assert.equal(badge(view).children[0],'Table missing');
  } finally { await cleanup(view); }
});

test('alert entry resolves the current Job table once and missing defaults never query SQL', async () => {
  let view, statusCalls=0, gets=0;
  api.jobs.status=async name=>{statusCalls++;assert.equal(name,'job-1');return {job:{config:{database:{server:'local',table:'CURRENT'}}}};};
  api.db.retention.get=async params=>{gets++;assert.equal(params.table,'CURRENT');return {...info,table:'CURRENT'};};
  try {
    await act(async()=>{view=create(React.createElement(Control,{jobName:'job-1'}));});await flush();
    assert.equal(statusCalls,1);assert.equal(gets,1);assert.equal(badge(view).children[0],'Not applied');
    await act(async()=>view.update(React.createElement(Control,{server:'local',table:'',disabled:true})));await flush();
    assert.equal(gets,1);assert.equal(view.root.findByType('button').props.disabled,true);assert.equal(badge(view).children[0],'Unavailable');
  } finally { await cleanup(view); }
});
