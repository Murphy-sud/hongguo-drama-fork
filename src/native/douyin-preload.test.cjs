// Offline regression for the isolated Douyin preload shim (no Electron runtime or page network).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PRELOAD_SOURCE = fs.readFileSync(path.join(__dirname, 'douyin-preload.js'), 'utf8');

function createPreloadHarness(overrides = {}, globals = {}) {
  const injected = [];
  const sent = [];
  const ipcListeners = new Map();
  const exposed = {};
  const bundle = {
    enabled: true,
    libs: ['// lib-a', '// lib-b'],
    script: '// userscript',
    gmInfo: { script: { name: '抖音优化', version: '2026.12.23' } },
    values: { stored: { a: 1 } },
    menuCommands: [],
    ...overrides,
  };
  const electron = {
    contextBridge: {
      exposeInMainWorld(name, api) { exposed[name] = api; },
    },
    ipcRenderer: {
      sendSync(channel) {
        assert.equal(channel, 'douyin-userscript-bootstrap');
        return bundle;
      },
      send(channel, payload) { sent.push({ channel, payload }); },
      on(channel, listener) {
        if (!ipcListeners.has(channel)) ipcListeners.set(channel, []);
        ipcListeners.get(channel).push(listener);
      },
    },
    webFrame: {
      executeJavaScript(source) {
        injected.push(source);
        return Promise.resolve();
      },
    },
  };
  const context = vm.createContext({
    require: name => {
      if (name === 'electron') return electron;
      throw new Error(`unexpected require: ${name}`);
    },
    console: { log() {}, warn() {}, error() {} },
    Promise,
    JSON,
    Map,
    Set,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    TextEncoder,
    btoa,
    atob,
    Blob,
    DOMParser: class DOMParser {},
    setTimeout,
    clearTimeout,
    ...globals,
  });
  vm.runInContext(PRELOAD_SOURCE, context, { filename: 'douyin-preload.js' });
  return {
    injected,
    sent,
    exposed,
    bundle,
    emit(channel, payload) {
      for (const listener of ipcListeners.get(channel) || []) listener({}, payload);
    },
  };
}

function createShimContext(bundle) {
  const calls = [];
  const eventHandlers = [];
  const bridge = {
    onEvent(callback) { eventHandlers.push(callback); },
    setValue(key, value) { calls.push(['setValue', key, value]); },
    deleteValue(key) { calls.push(['deleteValue', key]); },
    xhrStart(id, options) { calls.push(['xhrStart', id, options]); },
    xhrAbort(id) { calls.push(['xhrAbort', id]); },
    downloadStart(id, options) { calls.push(['downloadStart', id, options]); },
    downloadAbort(id) { calls.push(['downloadAbort', id]); },
    menuRegister(id, name) { calls.push(['menuRegister', id, name]); },
    menuUnregister(id) { calls.push(['menuUnregister', id]); },
  };
  class FakeBlob {
    constructor(parts, options) {
      this.parts = parts;
      this.type = options?.type || '';
    }
  }
  const context = vm.createContext({
    __hongguoUserscriptBridge: bridge,
    console: { log() {}, warn() {}, error() {} },
    TextEncoder,
    btoa,
    atob,
    Blob: FakeBlob,
    DOMParser: class DOMParser {
      parseFromString(text, mode) { return { text, mode }; }
    },
    Promise,
    JSON,
    Map,
    Set,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    ArrayBuffer,
    Uint8Array,
  });
  return { context, calls, eventHandlers, Bundle: bundle };
}

async function waitForInjection(harness, expected) {
  const started = Date.now();
  while (harness.injected.length < expected) {
    if (Date.now() - started > 1000) throw new Error('timed out waiting for injection');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('preload injects shim, dependency libraries and userscript into the main world in order', async () => {
  const harness = createPreloadHarness();
  assert.equal(typeof harness.exposed.__hongguoUserscriptBridge?.onEvent, 'function');
  assert.equal(typeof harness.exposed.__hongguoUserscriptBridge?.setFullscreen, 'function');
  await waitForInjection(harness, 5);
  assert.equal(harness.injected.length, 5);
  assert.match(harness.injected[0], /installEmbeddedHelpers/);
  assert.match(harness.injected[0], /hongguo-douyin-panel-style/);
  assert.match(harness.injected[1], /GM_getValue/);
  assert.match(harness.injected[1], /GM_xmlhttpRequest/);
  assert.equal(harness.injected[2], '// lib-a');
  assert.equal(harness.injected[3], '// lib-b');
  assert.equal(harness.injected[4], '// userscript');

  harness.exposed.__hongguoUserscriptBridge.setValue('k', 2);
  harness.exposed.__hongguoUserscriptBridge.menuRegister('m', '菜单');
  harness.exposed.__hongguoUserscriptBridge.setFullscreen(true);
  assert.deepEqual(JSON.parse(JSON.stringify(harness.sent)), [
    { channel: 'douyin-gm-set', payload: { key: 'k', value: 2 } },
    { channel: 'douyin-gm-menu-register', payload: { id: 'm', name: '菜单' } },
    { channel: 'douyin-embed-fullscreen', payload: { active: true } },
  ]);
});

test('preload waits for the document root before injecting the userscript', async () => {
  const document = { documentElement: null };
  class FakeMutationObserver {
    constructor(callback) { this.callback = callback; }
    observe() {}
    disconnect() {}
  }
  const harness = createPreloadHarness({}, { document, MutationObserver: FakeMutationObserver });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(harness.injected.length, 0);
  document.documentElement = {};
  await waitForInjection(harness, 5);
  assert.equal(harness.injected.length, 5);
  assert.match(harness.injected[0], /installEmbeddedHelpers/);
  assert.equal(harness.injected[4], '// userscript');
});

test('preload skips userscript injection when userscript is disabled', async () => {
  const harness = createPreloadHarness({ enabled: false });
  assert.equal(typeof harness.exposed.__hongguoUserscriptBridge?.setValue, 'function');
  await waitForInjection(harness, 1);
  assert.equal(harness.injected.length, 1);
  assert.match(harness.injected[0], /installEmbeddedHelpers/);
  assert.equal(harness.injected[0].includes('GM_xmlhttpRequest'), false);
});

async function loadShim() {
  const harness = createPreloadHarness();
  await waitForInjection(harness, 5);
  const shimSource = harness.injected[1];
  const shim = createShimContext(harness.bundle);
  vm.runInContext(shimSource, shim.context, { filename: 'douyin-userscript-shim.js' });
  return { harness, shim };
}

test('shim storage APIs clone values, forward writes and notify listeners once', async () => {
  const { shim } = await loadShim();
  const ctx = shim.context;
  assert.deepEqual({ ...ctx.GM_info.script }, { name: '抖音优化', version: '2026.12.23' });
  assert.equal(vm.runInContext('unsafeWindow === globalThis', shim.context), true);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.GM_getValue('stored'))), { a: 1 });
  assert.equal(ctx.GM_getValue('missing', 'fallback'), 'fallback');
  assert.deepEqual([...ctx.GM_listValues()], ['stored']);
  const fetched = ctx.GM_getValue('stored');
  fetched.a = 99;
  assert.equal(ctx.GM_getValue('stored').a, 1);

  const changes = [];
  const listenerId = ctx.GM_addValueChangeListener('watched', (...args) => changes.push(args));
  ctx.GM_setValues({ watched: 1, other: 'x' });
  assert.deepEqual(
    shim.calls.filter(call => call[0] === 'setValue').map(call => [call[1], call[2]]),
    [['watched', 1], ['other', 'x']],
  );
  shim.eventHandlers[0]({ kind: 'gm-change', key: 'watched', value: 1, remote: false });
  assert.deepEqual(changes.map(args => [...args]), [['watched', undefined, 1, false]]);
  shim.eventHandlers[0]({ kind: 'gm-change', key: 'watched', value: 2, remote: true });
  assert.deepEqual([...changes.at(-1)], ['watched', 1, 2, true]);
  shim.eventHandlers[0]({ kind: 'gm-change', key: 'watched', deleted: true, remote: false });
  assert.deepEqual([...changes.at(-1)], ['watched', 2, undefined, false]);
  assert.equal(ctx.GM_getValue('watched', 'gone'), 'gone');

  ctx.GM_deleteValue('other');
  assert.ok(shim.calls.some(call => call[0] === 'deleteValue' && call[1] === 'other'));
  ctx.GM_deleteValue('never-set');
  assert.equal(shim.calls.filter(call => call[0] === 'deleteValue' && call[1] === 'never-set').length, 0);

  ctx.GM_removeValueChangeListener(listenerId);
  shim.eventHandlers[0]({ kind: 'gm-change', key: 'watched', value: 3, remote: false });
  assert.equal(changes.length, 3);

  shim.eventHandlers[0]({ kind: 'gm-reset', values: { reset: true } });
  assert.deepEqual([...ctx.GM_listValues()], ['reset']);
  assert.equal(ctx.GM_getValue('reset'), true);
});

test('shim registers menu commands and handles menu-command events', async () => {
  const { shim } = await loadShim();
  const ctx = shim.context;
  const clicked = [];
  const id = ctx.GM_registerMenuCommand('打开设置', () => clicked.push('run'));
  assert.equal(typeof id, 'string');
  const register = shim.calls.find(call => call[0] === 'menuRegister');
  assert.equal(register[1], id);
  assert.equal(register[2], '打开设置');
  shim.eventHandlers[0]({ kind: 'menu-command', id });
  shim.eventHandlers[0]({ kind: 'menu-command', id: 'unknown' });
  assert.deepEqual(clicked, ['run']);
  ctx.GM_unregisterMenuCommand(id);
  const unregister = shim.calls.find(call => call[0] === 'menuUnregister');
  assert.equal(unregister[1], id);
  shim.eventHandlers[0]({ kind: 'menu-command', id });
  assert.deepEqual(clicked, ['run']);
  assert.equal(ctx.GM_getResourceText('anything'), '');
});

test('shim GM_xmlhttpRequest serializes requests and invokes response callbacks', async () => {
  const { shim } = await loadShim();
  const ctx = shim.context;
  const responses = [];
  const errors = [];
  const aborts = [];
  const handle = ctx.GM_xmlhttpRequest({
    url: 'https://www.douyin.com/aweme/v1/web/test',
    method: 'post',
    headers: { 'X-Test': '1' },
    data: 'payload',
    timeout: 5000,
    responseType: 'json',
    anonymous: true,
    onload: response => responses.push(response),
    onerror: response => errors.push(response),
    onabort: response => aborts.push(response),
  });
  const start = shim.calls.find(call => call[0] === 'xhrStart');
  assert.match(start[1], /^xhr-/);
  assert.deepEqual(JSON.parse(JSON.stringify(start[2])), {
    url: 'https://www.douyin.com/aweme/v1/web/test',
    method: 'POST',
    headers: { 'X-Test': '1' },
    data: 'payload',
    timeout: 5000,
    responseType: 'json',
    redirect: 'follow',
    omitCookies: true,
  });
  shim.eventHandlers[0]({
    kind: 'xhr', id: start[1], event: 'load',
    data: {
      status: 200, statusText: 'OK', finalUrl: 'https://www.douyin.com/aweme/v1/web/test',
      responseHeaders: 'X-Test: 1\r\n', responseText: '{"ok":true}', contentType: 'application/json',
    },
  });
  assert.equal(responses.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(responses[0].response)), { ok: true });
  assert.equal(responses[0].status, 200);
  assert.equal(responses[0].readyState, 4);
  assert.equal(responses[0].responseURL, 'https://www.douyin.com/aweme/v1/web/test');
  assert.match(responses[0].responseHeaders, /X-Test: 1/);

  const handle2 = ctx.GM_xmlhttpRequest({
    url: 'https://www.douyin.com/aweme/v1/cancel',
    onerror: response => errors.push(response),
    onabort: response => aborts.push(response),
  });
  handle2.abort();
  const abortStart = shim.calls.filter(call => call[0] === 'xhrStart').at(-1);
  assert.equal(shim.calls.at(-1)[0], 'xhrAbort');
  assert.equal(shim.calls.at(-1)[1], abortStart[1]);
  shim.eventHandlers[0]({ kind: 'xhr', id: abortStart[1], event: 'abort', data: {} });
  assert.equal(aborts.length, 1);
  assert.equal(errors.length, 0);

  ctx.GM_xmlhttpRequest({
    url: 'https://www.douyin.com/aweme/v1/error',
    onerror: response => errors.push(response),
  });
  const errorStart = shim.calls.filter(call => call[0] === 'xhrStart').at(-1);
  shim.eventHandlers[0]({ kind: 'xhr', id: errorStart[1], event: 'error', data: { error: 'network' } });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error, 'network');

  const binaryResponses = [];
  ctx.GM_xmlhttpRequest({
    url: 'https://www.douyin.com/aweme/v1/web/bin',
    responseType: 'arraybuffer',
    onload: response => binaryResponses.push(response),
  });
  const binStart = shim.calls.filter(call => call[0] === 'xhrStart').at(-1);
  shim.eventHandlers[0]({
    kind: 'xhr', id: binStart[1], event: 'load',
    data: { status: 200, responseText: '', responseBase64: Buffer.from('hi').toString('base64') },
  });
  assert.equal(binaryResponses[0].response.byteLength, 2);
  assert.equal(new Uint8Array(binaryResponses[0].response)[0], 0x68);
  assert.equal(handle.abort(), undefined);
});

test('shim GM_download forwards options and reports lifecycle events', async () => {
  const { shim } = await loadShim();
  const ctx = shim.context;
  const loads = [];
  const errors = [];
  const progress = [];
  const handle = ctx.GM_download({
    url: 'https://www.douyin.com/media/video.mp4',
    name: '视频.mp4',
    headers: { Referer: 'https://www.douyin.com/' },
    timeout: 1000,
    anonymous: true,
    onload: data => loads.push(data),
    onerror: data => errors.push(data),
    onprogress: data => progress.push(data),
  });
  const start = shim.calls.find(call => call[0] === 'downloadStart');
  assert.match(start[1], /^download-/);
  assert.deepEqual(JSON.parse(JSON.stringify(start[2])), {
    url: 'https://www.douyin.com/media/video.mp4',
    name: '视频.mp4',
    headers: { Referer: 'https://www.douyin.com/' },
    timeout: 1000,
    omitCookies: true,
  });
  shim.eventHandlers[0]({
    kind: 'download', id: start[1], event: 'loadstart',
    data: { finalUrl: 'https://www.douyin.com/media/video.mp4' },
  });
  assert.equal(errors.length, 0, 'loadstart must keep the download active');
  shim.eventHandlers[0]({
    kind: 'download', id: start[1], event: 'progress',
    data: { loaded: 5, total: 10, lengthComputable: true, status: 200 },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(progress[0])), { loaded: 5, total: 10, lengthComputable: true, status: 200, finalUrl: 'https://www.douyin.com/media/video.mp4' });
  shim.eventHandlers[0]({
    kind: 'download', id: start[1], event: 'load',
    data: { status: 200, statusText: 'OK', fileName: '视频.mp4', finalUrl: 'https://www.douyin.com/media/video.mp4' },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(loads)), [{
    status: 200, statusText: 'OK', finalUrl: 'https://www.douyin.com/media/video.mp4', fileName: '视频.mp4',
  }]);
  assert.equal(errors.length, 0);
  handle.abort();
  assert.equal(shim.calls.filter(call => call[0] === 'downloadAbort').length, 0);

  const second = ctx.GM_download('https://www.douyin.com/media/other.mp4', 'other.mp4');
  const secondStart = shim.calls.filter(call => call[0] === 'downloadStart').at(-1);
  assert.equal(secondStart[2].url, 'https://www.douyin.com/media/other.mp4');
  assert.equal(secondStart[2].name, 'other.mp4');
  second.abort();
  assert.equal(shim.calls.at(-1)[0], 'downloadAbort');
  assert.equal(shim.calls.at(-1)[1], secondStart[1]);

  ctx.GM_download({
    url: 'https://www.douyin.com/media/fail.mp4',
    onerror: data => errors.push(data),
    ontimeout: data => errors.push(data),
  });
  const failStart = shim.calls.filter(call => call[0] === 'downloadStart').at(-1);
  shim.eventHandlers[0]({ kind: 'download', id: failStart[1], event: 'timeout', data: { error: 'timeout' } });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error, 'timeout');
});
