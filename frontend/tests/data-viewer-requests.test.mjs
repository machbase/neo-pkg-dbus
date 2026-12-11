import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { createServer } from 'vite';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const vite = await createServer({
  configFile: false, root: new URL('..', import.meta.url).pathname,
  resolve: { alias: { '@product': new URL('../../products/ls/frontend/index.jsx', import.meta.url).pathname } },
  server: { middlewareMode: true, hmr: false }, ssr: { external: ['react', 'react-router'] },
  appType: 'custom', logLevel: 'error',
});
after(() => vite.close());
const { default: DataViewerPage } = await vite.ssrLoadModule('/src/data-viewer/DataViewerPage.jsx');
const { MemoryRouter } = await vite.ssrLoadModule('/src/App.jsx');
const { api } = await vite.ssrLoadModule('/src/api.js');
const flush = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const input = (view, label) => view.root.findByProps({ 'aria-label': label });
const endButton = view => view.root.findByProps({ title: 'Move to end page' });

async function fixture(run) {
  const original = { ...api.db.tables }, pending = [], notices = [], requests = [];
  const notify = (...args) => notices.push(args);
  Object.assign(api.db.tables, {
    columns: async () => ({ columns: [] }),
    tags: async () => ({ tags: [{ name: 'FAST' }, { name: 'SLOW' }] }),
    stat: async () => ({ minTime: '2020-01-01T00:00:00Z', maxTime: '2026-12-10T12:20:00Z' }),
    data: async args => {
      requests.push(args);
      if (args.includeTotal) { const next = deferred(); pending.push(next); return next.promise; }
      return { rows: [{ name: 'FAST', time: new Date().toISOString(), value: args.page || 1 }], hasMore: true, page: args.page || 1 };
    },
  });
  let view;
  try {
    await act(async () => { view = create(React.createElement(MemoryRouter, {}, React.createElement(DataViewerPage, {
      job: 'line-a', tagPagination: true, notify,
      detail: { config: { database: { server: 'localhost', table: 'TAG', valueColumn: 'VALUE' } } },
    }))); });
    await flush(); await flush();
    if (!input(view, 'FAST select').props.checked) {
      await act(async () => input(view, 'FAST select').props.onChange());
      await flush();
    }
    const startEnd = async () => {
      let done;
      await act(async () => { done = endButton(view).props.onClick(); });
      assert.equal(pending.length > 0, true);
      assert.equal(input(view, 'Rows per tag').props.disabled, true);
      return { count: pending.at(-1), done };
    };
    await run({ view, pending, notices, requests, startEnd });
  } finally {
    if (view) await act(async () => view.unmount());
    Object.assign(api.db.tables, original);
  }
}

test('LS: a delayed end-page Count cannot overwrite a newer manual page', async () => fixture(async ({ view, startEnd }) => {
  const old = await startEnd();
  await act(async () => input(view, 'Current result page').props.onChange({ target: { value: '2' } }));
  await act(async () => input(view, 'Current result page').props.onKeyDown({ key: 'Enter' }));
  await flush();
  assert.equal(input(view, 'Current result page').props.value, '2');
  await act(async () => { old.count.resolve({ lastPage: 9 }); await old.done; });
  await flush();
  assert.equal(input(view, 'Current result page').props.value, '2');
  assert.equal(input(view, 'Rows per tag').props.disabled, false);
}));

for (const change of ['tag', 'refresh', 'rows', 'direction']) {
  test(`LS: ${change} changes cancel Count, release controls, and permit a new end request`, async () => fixture(async ({ view, notices, startEnd }) => {
    const old = await startEnd();
    await act(async () => {
      if (change === 'tag') input(view, 'SLOW select').props.onChange();
      if (change === 'refresh') input(view, 'Refresh time range').props.onClick();
      // Rows / tag is disabled in the UI while counting; invoke its callback to
      // cover other callers that can change the page size programmatically.
      if (change === 'rows') input(view, 'Rows per tag').props.onChange({ target: { value: '10' } });
      if (change === 'direction') view.root.findAll(n => n.type === 'button' && n.children.includes('Forward'))[0].props.onClick();
    });
    if (change === 'rows') await act(async () => input(view, 'Rows per tag').props.onKeyDown({ key: 'Enter' }));
    await flush(); await flush();
    assert.equal(input(view, 'Rows per tag').props.disabled, false);
    const current = await startEnd();
    await act(async () => { old.count.reject(new Error('obsolete Count failed')); await old.done; });
    assert.equal(input(view, 'Rows per tag').props.disabled, true, 'old finally must not unlock the newer request');
    assert.deepEqual(notices, [], 'obsolete errors must not produce an alert');
    await act(async () => { current.count.resolve({ lastPage: 3 }); await current.done; });
    await flush();
    assert.equal(input(view, 'Current result page').props.value, '3');
    assert.equal(input(view, 'Rows per tag').props.disabled, false);
  }));
}
