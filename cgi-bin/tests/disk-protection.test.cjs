'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { defaultSettings, loadSettings } = require('../src/config/settings-loader.js');
const { validateSettings } = require('../src/config/settings-validator.js');
const { refreshLsPolicy, createLsRuntime } = require('../src/collector/ls-runtime.js');
const { diskControlError, diskMonitoring } = require('../src/collector/disk-protection.js');
const { statusForError } = require('../src/cgi/http.js');
const { JobManager } = require('../src/jobs/manager.js');
const { SettingsManager } = require('../src/config/settings-manager.js');
const { setupRoot, jobConfig, call } = require('./job-fixture.cjs');

test('disk settings stay internal, default OFF, and survive native policy generation', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbus-disk-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'conf.d'));
  const settings = defaultSettings();
  assert.equal(settings.ls.diskProtection.enabled, false);
  assert.equal('dataPath' in settings.ls.diskProtection, false);
  const initialFile = path.join(root, 'conf.d/settings.json');
  fs.writeFileSync(initialFile, JSON.stringify(settings));
  refreshLsPolicy(root);
  assert.equal('server' in JSON.parse(fs.readFileSync(path.join(root, 'conf.d/go-collector.json'))).diskProtection, false);
  settings.ls.diskProtection = { enabled: true, mode: 'bytes', limit: 102400, checkIntervalMs: 1000 };
  const file = path.join(root, 'conf.d/settings.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  refreshLsPolicy(root);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'conf.d/go-collector.json'))).diskProtection, { ...settings.ls.diskProtection, server: 'localhost' });
  assert.deepEqual(loadSettings(file).ls.diskProtection, settings.ls.diskProtection);
  settings.defaults.database.server = 'protected-db';
  settings.ls.diskProtection.dataPath = '/retired/manual/path';
  fs.writeFileSync(file, JSON.stringify(settings));
  refreshLsPolicy(root);
  const generated = JSON.parse(fs.readFileSync(path.join(root, 'conf.d/go-collector.json')));
  assert.equal(generated.diskProtection.server, 'protected-db');
  assert.equal('dataPath' in generated.diskProtection, false);
  delete settings.ls.diskProtection.dataPath;
  for (const patch of [{ enabled: 'true' }, { mode: 'both' }, { limit: 0 }, { limit: 1.5 },
    { limit: Number.MAX_SAFE_INTEGER + 1 }, { checkIntervalMs: 999 }, { checkIntervalMs: 3600001 }]) {
    assert.throws(() => validateSettings({ ...settings, ls: { ...settings.ls, diskProtection: { ...settings.ls.diskProtection, ...patch } } }), { code: 'SETTINGS_INVALID' });
  }
  settings.ls.diskProtection = { ...settings.ls.diskProtection, mode: 'percent', limit: 90.5 };
  assert.equal(validateSettings(settings).ls.diskProtection.limit, 90.5);
  settings.ls.diskProtection.limit = 100.1;
  assert.throws(() => validateSettings(settings), { code: 'SETTINGS_INVALID' });
});

test('native exit codes preserve disk reasons through JSH and HTTP', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbus-disk-control-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'bin'));
  for (const file of ['bin/neo-dbus-collector', 'neo-dbus-control.js', 'neo-dbus-launcher.js']) fs.writeFileSync(path.join(root, file), 'fixture');
  for (const [exitCode, code, status] of [[20, 'DISK_LIMIT_REACHED', 409], [21, 'DISK_MEASUREMENT_FAILED', 503]]) {
    const runtime = createLsRuntime({ cgiRoot: root, process: { exec: (_script, _action, _name, replyFile, requestId) => {
      fs.writeFileSync(replyFile, JSON.stringify({ requestId, ok: false, code }));
      return 1; // The real JSH boundary may flatten every non-zero code to 1.
    } } });
    await assert.rejects(new Promise((resolve, reject) => runtime.start('alpha', (e) => e ? reject(e) : resolve())), { code });
    assert.equal(statusForError(diskControlError(exitCode)), status);
    assert.deepEqual(fs.readdirSync(path.join(root, 'data')), []);
  }
  assert.equal(diskControlError(1), null);
});

test('public Settings cannot expose, update or indirectly reset the disk policy', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbus-disk-private-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'conf.d'));
  fs.mkdirSync(path.join(root, 'product'));
  fs.writeFileSync(path.join(root, 'product/index.js'), "module.exports={target:'ls',minimumIntervalMs:1,validateProductConfig:x=>x};");
  const settings = defaultSettings();
  settings.ls.diskProtection = { ...settings.ls.diskProtection, enabled: true, mode: 'bytes', limit: '2G', dataPath: '/data/private' };
  const file = path.join(root, 'conf.d/settings.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  const manager = new SettingsManager({ cgiRoot: root });
  const value = await call(manager, 'get');
  assert.equal(value.ls, undefined);
  assert.equal(JSON.stringify(value).includes('/data/private'), false);
  await assert.rejects(call(manager, 'update', { ls: { diskProtection: { enabled: false } } }), { code: 'SETTINGS_INVALID' });
  const { diskProtection, ...other } = settings.ls;
  await call(manager, 'update', { ls: other });
  const { dataPath: _retiredPath, ...expected } = diskProtection;
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).ls.diskProtection, expected);
});

test('control replies cannot be missing or borrowed from another request; cleanup runs on errors', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbus-disk-reply-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'bin'));
  for (const file of ['bin/neo-dbus-collector', 'neo-dbus-control.js', 'neo-dbus-launcher.js']) fs.writeFileSync(path.join(root, file), 'fixture');
  const requests = new Set();
  for (const kind of ['missing', 'wrong-request', 'success']) {
    const runtime = createLsRuntime({ cgiRoot: root, process: { exec: (_script, _action, _name, file, requestId) => {
      assert.equal(requests.has(requestId), false); requests.add(requestId);
      if (kind !== 'missing') fs.writeFileSync(file, JSON.stringify({ requestId: kind === 'wrong-request' ? 'old-request' : requestId, ok: true }));
      return 0;
    } } });
    const operation = new Promise((resolve, reject) => runtime.start('alpha', (e) => e ? reject(e) : resolve()));
    if (kind === 'success') await operation;
    else await assert.rejects(operation, /reply/);
    assert.deepEqual(fs.readdirSync(path.join(root, 'data')), []);
  }
});

test('Stop and log/skip controls do not require writable reply storage', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbus-disk-stop-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'bin'));
  for (const file of ['bin/neo-dbus-collector', 'neo-dbus-control.js', 'neo-dbus-launcher.js', 'data']) fs.writeFileSync(path.join(root, file), 'fixture');
  const runtime = createLsRuntime({ cgiRoot: root, process: { exec: (...args) => {
    assert.equal(args.length, 3);
    return 0;
  } } });
  for (const method of ['stop', 'refreshLog', 'clearOverrun']) {
    await new Promise((resolve, reject) => runtime[method]('alpha', (e) => e ? reject(e) : resolve()));
  }
});

test('Job Start returns the disk error instead of CONTROLLER_OPERATION_FAILED', async (t) => {
  const root = setupRoot('dbus-disk-manager-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const exitCode of [20, 21]) {
    const manager = new JobManager({ cgiRoot: root,
      productPolicy: { target: 'ls', minimumIntervalMs: 1, validationLimits: {}, validateProductConfig: (config) => config },
      lsRuntime: { ensureRunning: (done) => done(null), start: (_name, done) => done(diskControlError(exitCode)) },
    });
    if (exitCode === 20) manager.indexRepository.write(manager.repository.create('alpha', jobConfig()));
    await assert.rejects(call(manager, 'start', 'alpha'), { code: diskControlError(exitCode).code });
  }
});

test('monitoring distinguishes live, stopped, stale and absent measurements without probing disks', () => {
  const value = { enabled: true, status: 'ok', checkedAt: new Date().toISOString(), checkIntervalMs: 1000 };
  assert.equal(diskMonitoring({ service: { controllerState: 'RUNNING' }, runtime: { diskProtection: value } }).stale, false);
  assert.equal(diskMonitoring({ service: { controllerState: 'STOPPED' }, runtime: { diskProtection: value } }).stale, true);
  value.checkedAt = '2020-01-01T00:00:00Z';
  assert.equal(diskMonitoring({ service: { controllerState: 'RUNNING' }, runtime: { diskProtection: value } }).stale, true);
  assert.equal(diskMonitoring({ runtime: {} }).status, 'unavailable');
});
