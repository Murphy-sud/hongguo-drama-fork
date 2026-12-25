// Offline regression for embedded Douyin web view controller (no Electron runtime, network or real windows).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const {
  createDouyinController,
  isAllowedDouyinUrl,
  isHttpUrl,
  parseUserScriptMeta,
  loadUserscriptBundle,
  clearUserscriptBundleCache,
  compareVersions,
  sanitizeDownloadName,
  normalizeBounds,
  sanitizeNetRequestHeaders,
  SCRIPT_UPDATE_URLS,
} = require('./douyin-web');

const START_URL = 'https://www.douyin.com/';

async function waitFor(predicate, timeout = 1500) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error('timed out waiting for condition');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

function createHarness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-douyin-'));
  const userData = path.join(root, 'user');
  const downloads = path.join(root, 'downloads');
  const douyinDownloads = path.join(root, 'douyinvideo');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(downloads, { recursive: true });
  const requests = [];
  const opened = [];
  const openedPaths = [];
  const shownInFolder = [];
  const rendererMessages = [];
  const createdViews = [];
  const cleared = [];
  const rawIpcMain = new EventEmitter();
  let lastMenuTemplate = null;
  const net = {
    request(options) {
      const request = new EventEmitter();
      request.options = options;
      request.written = [];
      request.ended = false;
      request.aborted = false;
      request.write = data => { request.written.push(data); };
      request.end = () => { request.ended = true; };
      request.abort = () => {
        if (request.aborted) return;
        request.aborted = true;
        request.emit('abort');
      };
      requests.push(request);
      return request;
    },
  };
  const session = {
    permissions: {},
    setPermissionRequestHandler(fn) { session.permissions.request = fn; },
    setPermissionCheckHandler(fn) { session.permissions.check = fn; },
    setDisplayMediaRequestHandler(fn) { session.permissions.display = fn; },
    clearStorageData: async () => { cleared.push('storage'); },
    clearCache: async () => { cleared.push('cache'); },
    clearAuthCache: async () => { cleared.push('auth'); },
  };
  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      this.session = session;
      this.mainFrame = { url: START_URL };
      this.sent = [];
      this.destroyed = false;
      this.currentUrl = '';
      this.loaded = [];
      this.backCalls = 0;
      this.forwardCalls = 0;
      this.reloadCalls = 0;
      this.canGoBackValue = false;
      this.canGoForwardValue = false;
      const contents = this;
      this.navigationHistory = {
        canGoBack: () => contents.canGoBackValue,
        canGoForward: () => contents.canGoForwardValue,
        goBack: () => { contents.backCalls += 1; },
        goForward: () => { contents.forwardCalls += 1; },
      };
    }
    send(channel, payload) { this.sent.push({ channel, payload }); }
    isDestroyed() { return this.destroyed; }
    loadURL(url) { this.loaded.push(url); this.currentUrl = url; return Promise.resolve(); }
    reload() { this.reloadCalls += 1; this.emit('did-start-loading'); return Promise.resolve(); }
    getURL() { return this.currentUrl; }
    getTitle() { return '抖音'; }
    close() { this.destroyed = true; }
    setWindowOpenHandler(fn) { this.windowOpenHandler = fn; }
  }
  class FakeWebContentsView extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new FakeWebContents();
      this.bounds = null;
      this.visible = null;
      createdViews.push(this);
    }
    setBounds(bounds) { this.bounds = { ...bounds }; }
    setVisible(visible) { this.visible = visible; }
  }
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      const children = [];
      this.contentView = {
        children,
        addChildView(view) { children.push(view); },
        removeChildView(view) {
          const index = children.indexOf(view);
          if (index >= 0) children.splice(index, 1);
        },
      };
      this.webContents = {
        getZoomFactor: () => 1.25,
        send: (channel, payload) => { rendererMessages.push({ channel, payload }); },
        isDestroyed: () => false,
      };
      this.fullscreen = false;
      this.fullscreenCalls = [];
      this.contentSize = { width: 1400, height: 900 };
    }
    isDestroyed() { return false; }
    getContentBounds() {
      return { x: 80, y: 60, width: this.contentSize.width, height: this.contentSize.height };
    }
    isFullScreen() { return this.fullscreen; }
    setFullScreen(flag) {
      const next = !!flag;
      this.fullscreen = next;
      this.fullscreenCalls.push(next);
      this.emit(next ? 'enter-full-screen' : 'leave-full-screen');
    }
  }
  const window = new FakeWindow();
  const app = {
    getPath(name) {
      if (name === 'userData') return userData;
      if (name === 'downloads') return downloads;
      return root;
    },
  };
  const shell = {
    openExternal: async url => { opened.push(url); },
    openPath: async target => { openedPaths.push(target); return ''; },
    showItemInFolder: target => { shownInFolder.push(target); },
  };
  let dialogResult = { canceled: false, filePaths: [path.join(root, 'custom-douyin')] };
  let lastDialogOptions = null;
  const dialog = {
    async showOpenDialog(...args) {
      lastDialogOptions = args.at(-1);
      return dialogResult;
    },
  };
  const Menu = {
    buildFromTemplate(template) {
      lastMenuTemplate = template;
      return { popup() {}, template };
    },
  };
  function create(overrides = {}) {
    return createDouyinController({
      WebContentsView: FakeWebContentsView,
      rawIpcMain,
      app,
      shell,
      net,
      Menu,
      dialog,
      getMainWindow: () => window,
      getDownloadRoot: () => downloads,
      ...overrides,
    });
  }
  return {
    root, userData, downloads, douyinDownloads, requests, opened, openedPaths, shownInFolder,
    rendererMessages, createdViews, cleared, rawIpcMain, session, window, create,
    getLastMenuTemplate: () => lastMenuTemplate,
    getLastDialogOptions: () => lastDialogOptions,
    setDialogResult: next => { dialogResult = next; },
  };
}

function senderEvent(contents) {
  return { sender: contents, senderFrame: contents.mainFrame };
}

function fakeResponse(status, headers, statusText) {
  const response = new EventEmitter();
  response.statusCode = status;
  response.statusMessage = statusText || (status === 200 ? 'OK' : 'Error');
  response.headers = headers || {};
  const raw = [];
  for (const [key, value] of Object.entries(response.headers)) {
    for (const item of Array.isArray(value) ? value : [value]) raw.push(key, item);
  }
  response.rawHeaders = raw;
  return response;
}

test('Douyin navigation allowlist only accepts official hosts over http(s) without credentials', () => {
  assert.equal(isAllowedDouyinUrl('https://www.douyin.com/'), true);
  assert.equal(isAllowedDouyinUrl('https://www.douyin.com/video/123'), true);
  assert.equal(isAllowedDouyinUrl('http://douyin.com/'), true);
  assert.equal(isAllowedDouyinUrl('https://www.iesdouyin.com/share/video/1'), true);
  for (const url of [
    'https://evil.example/', 'https://www.douyin.com.evil.example/', 'https://evil-douyin.com/',
    'https://douyin.com@evil.example/', 'https://user:secret@www.douyin.com/',
    'javascript:alert(1)', 'file:///tmp/index.html', 'ftp://www.douyin.com/', '', null,
  ]) {
    assert.equal(isAllowedDouyinUrl(url), false, String(url));
  }
  assert.equal(isHttpUrl('https://example.com/'), true);
  assert.equal(isHttpUrl('https://user:pass@example.com/'), false);
  assert.equal(isHttpUrl('javascript:alert(1)'), false);
});

test('bundled userscript metadata and libraries are complete', () => {
  const parsed = parseUserScriptMeta('// ==UserScript==\n// @name 抖音优化\n// @version 2026.12.23\n// @grant GM_getValue\n// @match *://*.douyin.com/*\n// ==/UserScript==\n');
  assert.equal(parsed.meta.name, '抖音优化');
  assert.equal(parsed.meta.version, '2026.12.23');
  assert.deepEqual(parsed.meta.grants, ['GM_getValue']);
  assert.deepEqual(parsed.meta.matches, ['*://*.douyin.com/*']);
  const bundle = loadUserscriptBundle();
  assert.equal(bundle.libs.length, 5);
  assert.match(bundle.script, /==UserScript==/);
  assert.equal(bundle.meta.name, '抖音优化');
  assert.equal(bundle.meta.version, '2026.12.23');
  assert.equal(bundle.meta.license, 'GPL-3.0-only');
  assert.equal(bundle.meta.namespace, 'https://github.com/WhiteSevs/TamperMonkeyScript');
  assert.ok(bundle.meta.grants.includes('GM_xmlhttpRequest'));
  assert.ok(bundle.meta.grants.includes('GM_download'));
  assert.ok(bundle.meta.grants.includes('GM_getValue'));
  assert.ok(bundle.meta.grants.includes('unsafeWindow'));
  assert.ok(bundle.libs[1].includes('2.15.4'));
  assert.ok(bundle.libs[2].includes('2.0.12'));
  assert.ok(bundle.libs[3].includes('4.2.11'));
  assert.ok(bundle.libs[4].includes('1.7.4'));
});

test('download names and view bounds are sanitized and zoom adjusted', () => {
  assert.equal(sanitizeDownloadName('../../evil?.mp4', 'https://www.douyin.com/x'), 'evil_.mp4');
  assert.equal(sanitizeDownloadName('', 'https://www.douyin.com/media/%E8%A7%86%E9%A2%91.mp4'), '视频.mp4');
  assert.equal(sanitizeDownloadName('..', 'https://www.douyin.com/'), 'download');
  assert.deepEqual(normalizeBounds({ x: 10, y: 20, width: 300, height: 200 }, 1.25), { x: 13, y: 25, width: 375, height: 250 });
  assert.deepEqual(normalizeBounds({ x: -5, y: 'bad', width: Infinity, height: 10 }, 1), { x: 0, y: 0, width: 0, height: 10 });
  assert.equal(compareVersions('2026.12.23', '2026.12.23'), 0);
  assert.equal(compareVersions('2026.12.24', '2026.12.23') > 0, true);
  assert.equal(compareVersions('2026.12.23', '2026.12.23.1') < 0, true);
  assert.equal(compareVersions('2026.9.30', '2026.12.23') < 0, true);
});

test('controller creates isolated view, syncs bounds/state and enforces navigation policy', async () => {
  const harness = createHarness();
  const controller = harness.create();
  try {
    const boundsResult = controller.setBounds({ x: 10, y: 20, width: 300, height: 200 });
    assert.deepEqual(boundsResult.bounds, { x: 13, y: 25, width: 375, height: 250 });
    const shown = controller.setVisible(true);
    assert.equal(shown.success, true);
    assert.equal(harness.createdViews.length, 1);
    const view = harness.createdViews[0];
    const prefs = view.options.webPreferences;
    assert.equal(prefs.partition, 'persist:douyin-web');
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.sandbox, true);
    assert.equal(path.basename(prefs.preload), 'douyin-preload.js');
    assert.deepEqual(view.bounds, { x: 13, y: 25, width: 375, height: 250 });
    assert.equal(view.visible, true);
    assert.deepEqual(view.webContents.loaded, [START_URL]);
    assert.equal(view.webContents.permissions, undefined);
    let decision = true;
    harness.session.permissions.request(view.webContents, 'media', value => { decision = value; });
    assert.equal(decision, false);
    assert.equal(harness.session.permissions.check(view.webContents, 'media'), false);
    assert.ok(harness.rendererMessages.some(message => message.channel === 'douyin-state' && message.payload.visible === true));

    const wc = view.webContents;
    let prevented = false;
    wc.emit('will-navigate', { preventDefault() { prevented = true; } }, 'https://evil.example/');
    assert.equal(prevented, true);
    prevented = false;
    wc.emit('will-navigate', { preventDefault() { prevented = true; } }, 'https://www.douyin.com/video/1');
    assert.equal(prevented, false);
    prevented = false;
    wc.emit('will-redirect', { preventDefault() { prevented = true; } }, 'https://evil.example/');
    assert.equal(prevented, true);
    assert.equal(wc.windowOpenHandler({ url: 'https://evil.example/' }).action, 'deny');
    assert.equal(wc.windowOpenHandler({ url: 'javascript:alert(1)' }).action, 'deny');
    await waitFor(() => harness.opened.includes('https://evil.example/'));
    assert.equal(harness.opened.some(url => url.startsWith('javascript:')), false);
    assert.equal(wc.windowOpenHandler({ url: 'https://www.douyin.com/video/2' }).action, 'deny');
    await waitFor(() => wc.loaded.includes('https://www.douyin.com/video/2'));

    wc.canGoBackValue = true;
    wc.canGoForwardValue = true;
    assert.equal(controller.getState().canGoBack, true);
    assert.equal((await controller.command('back')).success, true);
    assert.equal((await controller.command('forward')).success, true);
    assert.equal(wc.backCalls, 1);
    assert.equal(wc.forwardCalls, 1);
    wc.emit('did-finish-load');
    assert.equal(controller.getState().ready, true);
    assert.equal(controller.getState().loading, false);
    wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://www.douyin.com/', true);
    assert.equal(controller.getState().error, 'ERR_NAME_NOT_RESOLVED');
    wc.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'https://www.douyin.com/', true);
    assert.equal(controller.getState().error, 'ERR_NAME_NOT_RESOLVED');
    assert.equal((await controller.command('home')).success, true);
    assert.equal(wc.loaded.at(-1), START_URL);
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('GM bootstrap, storage persistence, menu commands and script enable toggle', async () => {
  const harness = createHarness();
  let controller = harness.create();
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    const event = { ...senderEvent(wc), returnValue: null };
    harness.rawIpcMain.emit('douyin-userscript-bootstrap', event);
    assert.equal(event.returnValue.enabled, true);
    assert.equal(event.returnValue.libs.length, 5);
    assert.equal(event.returnValue.gmInfo.script.name, '抖音优化');
    assert.equal(event.returnValue.gmInfo.script.version, '2026.12.23');
    const forged = { sender: wc, senderFrame: { url: 'https://evil.example/' }, returnValue: null };
    harness.rawIpcMain.emit('douyin-userscript-bootstrap', forged);
    assert.equal(forged.returnValue.enabled, false);
    const foreign = { sender: new EventEmitter(), senderFrame: wc.mainFrame, returnValue: null };
    harness.rawIpcMain.emit('douyin-userscript-bootstrap', foreign);
    assert.equal(foreign.returnValue.enabled, false);

    harness.rawIpcMain.emit('douyin-gm-set', senderEvent(wc), { key: 'filter', value: { ads: true, words: ['a'] } });
    let change = wc.sent.filter(item => item.channel === 'douyin-gm-event' && item.payload.kind === 'gm-change').at(-1);
    assert.deepEqual(change.payload, { kind: 'gm-change', key: 'filter', value: { ads: true, words: ['a'] }, remote: false });
    harness.rawIpcMain.emit('douyin-gm-delete', senderEvent(wc), { key: 'temporary' });
    harness.rawIpcMain.emit('douyin-gm-set', senderEvent(wc), { key: 'temporary', value: 1 });
    harness.rawIpcMain.emit('douyin-gm-delete', senderEvent(wc), { key: 'temporary' });
    change = wc.sent.filter(item => item.channel === 'douyin-gm-event' && item.payload.kind === 'gm-change').at(-1);
    assert.equal(change.payload.deleted, true);

    wc.emit('did-finish-load');
    harness.rawIpcMain.emit('douyin-gm-menu-register', senderEvent(wc), { id: 'menu-1', name: '打开设置' });
    assert.deepEqual(controller.getState().menuCommands, [{ id: 'menu-1', name: '打开设置' }]);
    assert.equal((await controller.command('menu-command', 'menu-1')).success, true);
    assert.ok(wc.sent.some(item => item.channel === 'douyin-menu-command' && item.payload === 'menu-1'));
    wc.emit('did-start-navigation', {}, 'https://www.douyin.com/jingxuan', true, true);
    assert.equal(controller.getState().ready, true);
    assert.equal(controller.getState().loading, false);
    assert.deepEqual(controller.getState().menuCommands, [{ id: 'menu-1', name: '打开设置' }]);
    assert.equal((await controller.command('show-script-menu')).success, true);
    const scriptMenu = harness.getLastMenuTemplate();
    assert.ok(Array.isArray(scriptMenu) && scriptMenu.some(item => item.label === '打开设置'));
    const beforeClicks = wc.sent.filter(item => item.channel === 'douyin-menu-command' && item.payload === 'menu-1').length;
    scriptMenu.find(item => item.label === '打开设置').click();
    assert.equal(wc.sent.filter(item => item.channel === 'douyin-menu-command' && item.payload === 'menu-1').length, beforeClicks + 1);
    wc.emit('context-menu', {}, { x: 10, y: 10 });
    const template = harness.getLastMenuTemplate();
    assert.ok(Array.isArray(template) && template.some(item => item.label === '打开设置'));
    assert.ok(template.some(item => item.label === '检查脚本更新'));
    harness.rawIpcMain.emit('douyin-gm-menu-unregister', senderEvent(wc), { id: 'menu-1' });
    assert.deepEqual(controller.getState().menuCommands, []);
    assert.equal((await controller.command('menu-command', 'menu-1')).success, false);

    assert.equal((await controller.command('set-script-enabled', false)).scriptEnabled, false);
    const reloadsBefore = wc.reloadCalls;
    assert.equal(wc.reloadCalls, reloadsBefore);
    const disabledBootstrap = { ...senderEvent(wc), returnValue: null };
    harness.rawIpcMain.emit('douyin-userscript-bootstrap', disabledBootstrap);
    assert.equal(disabledBootstrap.returnValue.enabled, false);
    assert.equal((await controller.command('set-script-enabled', true)).scriptEnabled, true);

    controller.dispose();
    const stored = JSON.parse(fs.readFileSync(path.join(harness.userData, 'douyin-web.json'), 'utf8'));
    assert.equal(stored.userscriptEnabled, true);
    assert.deepEqual(stored.gmValues, { filter: { ads: true, words: ['a'] } });
    const listenersAfterDispose = harness.rawIpcMain.listenerCount('douyin-gm-set');
    assert.equal(listenersAfterDispose, 0);
    assert.equal(harness.createdViews[0].webContents.destroyed, true);
    assert.equal(harness.window.contentView.children.length, 0);

    controller = harness.create();
    controller.setVisible(true);
    const second = harness.createdViews.at(-1);
    const bootstrapAgain = { ...senderEvent(second.webContents), returnValue: null };
    harness.rawIpcMain.emit('douyin-userscript-bootstrap', bootstrapAgain);
    assert.equal(bootstrapAgain.returnValue.enabled, true);
    assert.deepEqual(bootstrapAgain.returnValue.values, { filter: { ads: true, words: ['a'] } });
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('GM_xmlhttpRequest proxies through session cookies, streams progress and supports abort/timeout', async () => {
  const harness = createHarness();
  const controller = harness.create();
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    harness.rawIpcMain.emit('douyin-gm-xhr', senderEvent(wc), {
      id: 'x1',
      options: {
        url: 'https://www.douyin.com/aweme/v1/web/test?x=1',
        method: 'post',
        headers: { 'X-Test': '1' },
        data: 'hello',
        timeout: 0,
        responseType: 'text',
        redirect: 'follow',
        omitCookies: false,
      },
    });
    const request = harness.requests.at(-1);
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.useSessionCookies, true);
    assert.equal(request.options.session, harness.session);
    assert.equal(request.options.headers['X-Test'], '1');
    assert.equal(request.options.headers['Content-Length'], '5');
    assert.deepEqual(request.written, ['hello']);
    assert.equal(request.ended, true);
    assert.ok(wc.sent.some(item => item.payload?.kind === 'xhr' && item.payload.id === 'x1' && item.payload.event === 'loadstart'));

    const response = fakeResponse(200, { 'Content-Type': 'application/json', 'Content-Length': '7' });
    request.emit('response', response);
    response.emit('data', Buffer.from('{"a":1}'));
    response.emit('end');
    const events = wc.sent.filter(item => item.payload?.kind === 'xhr' && item.payload.id === 'x1').map(item => item.payload);
    assert.ok(events.some(item => item.event === 'progress' && item.data.loaded === 7));
    const loaded = events.find(item => item.event === 'load');
    assert.equal(loaded.data.status, 200);
    assert.equal(loaded.data.responseText, '{"a":1}');
    assert.equal(loaded.data.responseBase64, Buffer.from('{"a":1}').toString('base64'));
    assert.match(loaded.data.responseHeaders, /Content-Type: application\/json/);
    assert.equal(loaded.data.responseHeaders.includes('\r\n'), true);

    harness.rawIpcMain.emit('douyin-gm-xhr', senderEvent(wc), {
      id: 'x2', options: { url: 'https://www.douyin.com/aweme/v1/cancel', timeout: 0 },
    });
    const second = harness.requests.at(-1);
    harness.rawIpcMain.emit('douyin-gm-xhr-abort', senderEvent(wc), { id: 'x2' });
    assert.equal(second.aborted, true);
    assert.equal(wc.sent.filter(item => item.payload?.kind === 'xhr' && item.payload.id === 'x2' && item.payload.event === 'abort').length, 1);
    second.emit('abort');
    assert.equal(wc.sent.filter(item => item.payload?.kind === 'xhr' && item.payload.id === 'x2' && item.payload.event === 'abort').length, 1);

    harness.rawIpcMain.emit('douyin-gm-xhr', senderEvent(wc), {
      id: 'x3', options: { url: 'https://www.douyin.com/aweme/v1/slow', timeout: 10 },
    });
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'xhr' && item.payload.id === 'x3' && item.payload.event === 'timeout'));
    assert.equal(harness.requests.at(-1).aborted, true);

    harness.rawIpcMain.emit('douyin-gm-xhr', senderEvent(wc), {
      id: 'x4', options: { url: 'https://www.douyin.com/aweme/v1/error' },
    });
    harness.requests.at(-1).emit('error', new Error('network down'));
    const errorEvent = wc.sent.find(item => item.payload?.kind === 'xhr' && item.payload.id === 'x4' && item.payload.event === 'error');
    assert.equal(errorEvent.payload.data.error, 'network down');

    harness.rawIpcMain.emit('douyin-gm-xhr', senderEvent(wc), {
      id: 'x5', options: { url: 'javascript:alert(1)' },
    });
    assert.ok(wc.sent.some(item => item.payload?.kind === 'xhr' && item.payload.id === 'x5' && item.payload.event === 'error'));
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('GM_download writes files to downloads, reports progress and cleans partial files on abort/error', async () => {
  const harness = createHarness();
  const controller = harness.create();
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'd1', options: { url: 'https://www.douyin.com/media/video.mp4', name: '视频.mp4', headers: { Referer: START_URL } },
    });
    const first = harness.requests.at(-1);
    assert.equal(first.options.useSessionCookies, true);
    assert.equal(first.options.headers.Referer, START_URL);
    const response = fakeResponse(200, { 'Content-Length': '5' });
    first.emit('response', response);
    response.emit('data', Buffer.from('hello'));
    response.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'd1' && item.payload.event === 'load'));
    const saved = path.join(harness.douyinDownloads, '视频.mp4');
    assert.equal(fs.readFileSync(saved, 'utf8'), 'hello');
    assert.equal(fs.existsSync(path.join(harness.downloads, '视频.mp4')), false);
    assert.ok(wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'd1' && item.payload.event === 'progress' && item.payload.data.loaded === 5));
    let state = controller.getState();
    assert.equal(state.downloadDirectory, harness.douyinDownloads);
    assert.equal(state.downloads.length, 1);
    assert.equal(state.downloads[0].name, '视频.mp4');
    assert.equal(state.downloads[0].path, saved);
    assert.equal(state.downloads[0].size, 5);
    assert.equal((await controller.command('open-download-folder')).success, true);
    assert.equal(harness.openedPaths.at(-1), harness.douyinDownloads);
    assert.equal((await controller.command('open-download-file', { path: saved })).success, true);
    assert.equal(harness.shownInFolder.at(-1), saved);
    assert.equal((await controller.command('open-download-file', { path: path.join(harness.root, 'outside.mp4') })).success, false);
    assert.equal((await controller.command('open-download-file', { path: '../outside.mp4' })).success, false);

    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'd2', options: { url: 'https://www.douyin.com/media/video.mp4', name: '视频.mp4' },
    });
    const second = harness.requests.at(-1);
    const secondResponse = fakeResponse(200, { 'Content-Length': '3' });
    second.emit('response', secondResponse);
    secondResponse.emit('data', Buffer.from('abc'));
    secondResponse.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'd2' && item.payload.event === 'load'));
    assert.equal(fs.existsSync(path.join(harness.douyinDownloads, '视频 (1).mp4')), true);
    state = controller.getState();
    assert.equal(state.downloads.length, 2);
    assert.equal(state.downloads[0].name, '视频 (1).mp4');
    const persistedDownloads = JSON.parse(fs.readFileSync(path.join(harness.userData, 'douyin-web.json'), 'utf8')).douyinDownloads;
    assert.equal(persistedDownloads.length, 2);
    assert.equal(persistedDownloads[0].path, path.join(harness.douyinDownloads, '视频 (1).mp4'));

    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'd3', options: { url: 'https://www.douyin.com/media/abort.mp4', name: 'abort.mp4' },
    });
    const third = harness.requests.at(-1);
    const thirdResponse = fakeResponse(200, { 'Content-Length': '10' });
    third.emit('response', thirdResponse);
    thirdResponse.emit('data', Buffer.from('123'));
    harness.rawIpcMain.emit('douyin-gm-download-abort', senderEvent(wc), { id: 'd3' });
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'd3' && item.payload.event === 'abort'));
    assert.equal(third.aborted, true);
    assert.equal(fs.existsSync(path.join(harness.douyinDownloads, 'abort.mp4')), false);

    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'd4', options: { url: 'https://www.douyin.com/media/forbidden.mp4', name: 'forbidden.mp4' },
    });
    harness.requests.at(-1).emit('response', fakeResponse(403, { 'Content-Length': '0' }));
    const failed = wc.sent.find(item => item.payload?.kind === 'download' && item.payload.id === 'd4' && item.payload.event === 'error');
    assert.equal(failed.payload.data.status, 403);
    assert.equal(fs.existsSync(path.join(harness.douyinDownloads, 'forbidden.mp4')), false);

    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'd5', options: { url: 'https://www.douyin.com/media/slow.mp4', name: 'slow.mp4', timeout: 10 },
    });
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'd5' && item.payload.event === 'timeout'));
    assert.equal(harness.requests.at(-1).aborted, true);
    assert.equal(fs.existsSync(path.join(harness.douyinDownloads, 'slow.mp4')), false);
    assert.equal(controller.getState().downloads.length, 2);
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('cross-origin GM_download downgrades Referer to avoid ERR_BLOCKED_BY_CLIENT', async () => {
  assert.deepEqual(
    sanitizeNetRequestHeaders({ Referer: 'https://www.douyin.com/video/123', 'X-Test': 1 }, 'https://www.douyin.com/aweme/v1/play/'),
    { Referer: 'https://www.douyin.com/video/123', 'X-Test': '1' },
  );
  assert.deepEqual(
    sanitizeNetRequestHeaders({ referer: 'https://www.douyin.com/video/123' }, 'https://sf11-cdn-tos.douyinstatic.com/obj/ies-music/1.mp3'),
    { referer: 'https://www.douyin.com/' },
  );
  assert.deepEqual(sanitizeNetRequestHeaders({ Referer: 'not a url' }, 'https://sf11-cdn-tos.douyinstatic.com/x.mp3'), {});
  const harness = createHarness();
  const controller = harness.create();
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'music-1',
      options: {
        url: 'https://sf11-cdn-tos.douyinstatic.com/obj/ies-music/1.mp3',
        name: 'music.mp3',
        headers: { Referer: 'https://www.douyin.com/video/123' },
      },
    });
    const request = harness.requests.at(-1);
    assert.equal(request.options.headers.Referer, 'https://www.douyin.com/');
    const response = fakeResponse(200, { 'Content-Length': '3', 'Content-Type': 'audio/mpeg' });
    request.emit('response', response);
    response.emit('data', Buffer.from('mp3'));
    response.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'music-1' && item.payload.event === 'load'));
    assert.equal(fs.readFileSync(path.join(harness.douyinDownloads, 'music.mp3'), 'utf8'), 'mp3');
    assert.equal(controller.getState().downloads[0].name, 'music.mp3');
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('downloads support a custom save directory, open old records and delete checked files', async () => {
  const harness = createHarness();
  const controller = harness.create();
  const download = async (wc, id, name, content) => {
    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id, options: { url: `https://www.douyin.com/media/${name}`, name },
    });
    const request = harness.requests.at(-1);
    const response = fakeResponse(200, { 'Content-Length': String(Buffer.byteLength(content)) });
    request.emit('response', response);
    response.emit('data', Buffer.from(content));
    response.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === id && item.payload.event === 'load'));
  };
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    await download(wc, 'first', 'first.mp4', 'one');
    const firstPath = path.join(harness.douyinDownloads, 'first.mp4');
    assert.equal(fs.existsSync(firstPath), true);
    const firstRecord = controller.getState().downloads[0];

    const customDir = path.join(harness.root, 'my-douyin-videos');
    harness.setDialogResult({ canceled: false, filePaths: [customDir] });
    const chosen = await controller.command('choose-download-dir');
    assert.equal(chosen.success, true);
    assert.equal(chosen.canceled, false);
    assert.equal(chosen.downloadDirectory, customDir);
    assert.equal(chosen.customDownloadDirectory, true);
    assert.equal(harness.getLastDialogOptions().defaultPath, harness.douyinDownloads);
    assert.equal(controller.getState().downloadDirectory, customDir);
    assert.equal(controller.getState().customDownloadDirectory, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(harness.userData, 'douyin-web.json'), 'utf8')).douyinDownloadDir, customDir);

    harness.setDialogResult({ canceled: true, filePaths: [] });
    const cancelled = await controller.command('choose-download-dir');
    assert.equal(cancelled.success, true);
    assert.equal(cancelled.canceled, true);
    assert.equal(cancelled.downloadDirectory, customDir);

    await download(wc, 'second', 'second.mp4', 'two');
    const secondPath = path.join(customDir, 'second.mp4');
    assert.equal(fs.existsSync(secondPath), true);
    assert.equal(controller.getState().downloads.length, 2);
    const secondRecord = controller.getState().downloads[0];

    assert.equal((await controller.command('open-download-file', { id: firstRecord.id })).success, true);
    assert.equal(harness.shownInFolder.at(-1), firstPath);
    assert.equal((await controller.command('open-download-file', { id: secondRecord.id })).success, true);
    assert.equal(harness.shownInFolder.at(-1), secondPath);

    const deleted = await controller.command('delete-downloads', { ids: [firstRecord.id] });
    assert.equal(deleted.success, true);
    assert.equal(deleted.deleted, 1);
    assert.equal(fs.existsSync(firstPath), false);
    assert.equal(fs.existsSync(secondPath), true);
    assert.deepEqual(controller.getState().downloads.map(item => item.name), ['second.mp4']);
    assert.equal((await controller.command('delete-downloads', { ids: [] })).success, false);

    const reset = await controller.command('reset-download-dir');
    assert.equal(reset.success, true);
    assert.equal(reset.downloadDirectory, harness.douyinDownloads);
    assert.equal(controller.getState().customDownloadDirectory, false);
    assert.equal((await controller.command('open-download-file', { id: secondRecord.id })).success, true);
    assert.equal(harness.shownInFolder.at(-1), secondPath);

    const deletedSecond = await controller.command('delete-downloads', { ids: [secondRecord.id] });
    assert.equal(deletedSecond.success, true);
    assert.equal(fs.existsSync(secondPath), false);
    assert.equal(controller.getState().downloads.length, 0);
    const stored = JSON.parse(fs.readFileSync(path.join(harness.userData, 'douyin-web.json'), 'utf8'));
    assert.deepEqual(stored.douyinDownloads, []);
    assert.equal(stored.douyinDownloadDir, '');
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('download records persist across controller restarts and missing files are reported', async () => {
  const harness = createHarness();
  let controller = harness.create();
  try {
    controller.setVisible(true);
    let wc = harness.createdViews[0].webContents;
    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'persist-1', options: { url: 'https://www.douyin.com/media/persist.mp4', name: 'persist.mp4' },
    });
    const request = harness.requests.at(-1);
    const response = fakeResponse(200, { 'Content-Length': '4' });
    request.emit('response', response);
    response.emit('data', Buffer.from('data'));
    response.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'persist-1' && item.payload.event === 'load'));
    const saved = path.join(harness.douyinDownloads, 'persist.mp4');
    controller.dispose();

    controller = harness.create();
    controller.setVisible(true);
    wc = harness.createdViews.at(-1).webContents;
    const state = controller.getState();
    assert.equal(state.downloads.length, 1);
    assert.equal(state.downloads[0].name, 'persist.mp4');
    assert.equal(state.downloads[0].path, saved);
    assert.equal(state.downloads[0].size, 4);
    assert.equal(state.downloadDirectory, harness.douyinDownloads);
    fs.unlinkSync(saved);
    const missing = await controller.command('open-download-file', { path: saved });
    assert.equal(missing.success, false);
    assert.match(missing.error, /不存在/);
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('check-script downloads a newer userscript, persists it and reloads the view', async () => {
  const harness = createHarness();
  const controller = harness.create({ updateUrls: ['https://example.invalid/userscript.user.js'] });
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    assert.equal(controller.getState().scriptVersion, '2026.12.23');
    const newerScript = '// ==UserScript==\n// @name 抖音优化\n// @namespace https://github.com/WhiteSevs/TamperMonkeyScript\n// @version 2026.12.30\n// @grant GM_getValue\n// ==/UserScript==\nconsole.log("updated");\n';
    const before = harness.requests.length;
    const pending = controller.command('check-script');
    await waitFor(() => harness.requests.length > before);
    const request = harness.requests.at(-1);
    assert.equal(request.options.useSessionCookies, false);
    assert.equal(request.options.redirect, 'follow');
    const response = fakeResponse(200, { 'Content-Type': 'text/plain' });
    request.emit('response', response);
    response.emit('data', Buffer.from(newerScript));
    response.emit('end');
    const result = await pending;
    assert.equal(result.success, true);
    assert.equal(result.updated, true);
    assert.equal(result.currentVersion, '2026.12.23');
    assert.equal(result.latestVersion, '2026.12.30');
    assert.equal(wc.reloadCalls, 1);
    const overrideFile = path.join(harness.userData, 'userscripts', 'douyin-optimize', 'douyin-optimize.user.txt');
    assert.equal(fs.readFileSync(overrideFile, 'utf8'), newerScript);
    assert.equal(controller.getState().scriptVersion, '2026.12.30');
    const event = { ...senderEvent(wc), returnValue: null };
    harness.rawIpcMain.emit('douyin-userscript-bootstrap', event);
    assert.equal(event.returnValue.gmInfo.script.version, '2026.12.30');
    assert.match(event.returnValue.script, /updated/);

    const again = controller.command('check-script');
    await waitFor(() => harness.requests.length > before + 1);
    const requestAgain = harness.requests.at(-1);
    const responseAgain = fakeResponse(200, { 'Content-Type': 'text/plain' });
    requestAgain.emit('response', responseAgain);
    responseAgain.emit('data', Buffer.from(newerScript));
    responseAgain.emit('end');
    const secondResult = await again;
    assert.equal(secondResult.success, true);
    assert.equal(secondResult.updated, false);
    assert.equal(secondResult.currentVersion, '2026.12.30');
    assert.equal(wc.reloadCalls, 1);

    const failing = controller.command('check-script');
    await waitFor(() => harness.requests.length > before + 2);
    const failingRequest = harness.requests.at(-1);
    failingRequest.emit('error', new Error('network down'));
    const failedResult = await failing;
    assert.equal(failedResult.success, false);
    assert.match(failedResult.error, /network down/);
    assert.equal(fs.readFileSync(overrideFile, 'utf8'), newerScript);
  } finally {
    clearUserscriptBundleCache();
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('check-script falls back across mirror sources when a source fails', async () => {
  const harness = createHarness();
  const controller = harness.create();
  try {
    controller.setVisible(true);
    const newerScript = '// ==UserScript==\n// @name 抖音优化\n// @namespace https://github.com/WhiteSevs/TamperMonkeyScript\n// @version 2027.1.1\n// ==/UserScript==\n';
    assert.ok(SCRIPT_UPDATE_URLS.some(url => url.includes('raw.githubusercontent.com')));
    assert.ok(SCRIPT_UPDATE_URLS.some(url => url.includes('jsdelivr.net')));
    assert.ok(SCRIPT_UPDATE_URLS.some(url => url.includes('gitmirror.com')));
    const pending = controller.command('check-script');
    await waitFor(() => harness.requests.length >= 1);
    harness.requests[0].emit('error', new Error('mirror down'));
    await waitFor(() => harness.requests.length >= 2);
    const request = harness.requests[1];
    const response = fakeResponse(200, { 'Content-Type': 'text/plain' });
    request.emit('response', response);
    response.emit('data', Buffer.from(newerScript));
    response.emit('end');
    const result = await pending;
    assert.equal(result.success, true);
    assert.equal(result.updated, true);
    assert.equal(result.latestVersion, '2027.1.1');
    assert.equal(result.sourceUrl, SCRIPT_UPDATE_URLS[1]);
    assert.equal(harness.requests.length, 2);
  } finally {
    clearUserscriptBundleCache();
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('GM_download task center tracks progress, pause/resume, cancel, failure retry and notifications', async () => {
  const harness = createHarness();
  const notifications = [];
  class FakeNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) {
      super();
      this.options = options;
      this.shown = false;
      notifications.push(this);
    }
    show() { this.shown = true; }
  }
  let controller = harness.create({ Notification: FakeNotification });
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'task-1', options: { url: 'https://www.douyin.com/media/task.mp4', name: 'task.mp4' },
    });
    const request = harness.requests.at(-1);
    assert.equal(controller.getState().downloadTasks.length, 1);
    assert.equal(controller.getState().downloadTasks[0].status, 'waiting');
    const response = fakeResponse(200, { 'Content-Length': '10' });
    request.emit('response', response);
    response.emit('data', Buffer.from('1234'));
    let task = controller.getState().downloadTasks[0];
    assert.equal(task.status, 'downloading');
    assert.equal(task.loaded, 4);
    assert.equal(task.total, 10);
    assert.equal(task.percent, 40);

    const paused = await controller.command('pause-download', { id: 'task-1' });
    assert.equal(paused.success, true);
    assert.equal(controller.getState().downloadTasks[0].status, 'paused');
    response.emit('data', Buffer.from('56'));
    assert.equal(controller.getState().downloadTasks[0].loaded, 4);
    const resumed = await controller.command('resume-download', { id: 'task-1' });
    assert.equal(resumed.success, true);
    assert.equal(controller.getState().downloadTasks[0].status, 'downloading');
    assert.equal(controller.getState().downloadTasks[0].loaded, 6);
    response.emit('data', Buffer.from('7890'));
    response.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'task-1' && item.payload.event === 'load'));
    assert.equal(controller.getState().downloadTasks.length, 0);
    assert.equal(controller.getState().downloads[0].name, 'task.mp4');
    assert.equal(fs.readFileSync(path.join(harness.douyinDownloads, 'task.mp4'), 'utf8'), '1234567890');
    await waitFor(() => notifications.some(item => item.shown));
    assert.equal(notifications.at(-1).options.body, 'task.mp4');

    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'task-2', options: { url: 'https://www.douyin.com/media/cancel.mp4', name: 'cancel.mp4' },
    });
    const cancelRequest = harness.requests.at(-1);
    const cancelResponse = fakeResponse(200, { 'Content-Length': '5' });
    cancelRequest.emit('response', cancelResponse);
    cancelResponse.emit('data', Buffer.from('12'));
    const cancelled = await controller.command('cancel-download', { id: 'task-2' });
    assert.equal(cancelled.success, true);
    assert.equal(cancelRequest.aborted, true);
    assert.equal(controller.getState().downloadTasks.length, 0);
    assert.equal(fs.existsSync(path.join(harness.douyinDownloads, 'cancel.mp4')), false);

    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'task-3', options: { url: 'https://www.douyin.com/media/fail.mp4', name: 'fail.mp4' },
    });
    harness.requests.at(-1).emit('response', fakeResponse(500, { 'Content-Length': '0' }));
    let failedTask = controller.getState().failedDownloads[0];
    assert.equal(failedTask.name, 'fail.mp4');
    assert.equal(failedTask.httpStatus, 500);
    assert.equal(failedTask.error, 'HTTP 500');

    controller.dispose();
    controller = harness.create({ Notification: FakeNotification });
    controller.setVisible(true);
    assert.equal(controller.getState().failedDownloads.length, 1);
    assert.equal(controller.getState().failedDownloads[0].id, failedTask.id);

    const retry = await controller.command('retry-download', { id: failedTask.id });
    assert.equal(retry.success, true);
    assert.equal(controller.getState().failedDownloads.length, 0);
    assert.equal(controller.getState().downloadTasks.length, 1);
    const retryRequest = harness.requests.at(-1);
    const retryResponse = fakeResponse(200, { 'Content-Length': '2' });
    retryRequest.emit('response', retryResponse);
    retryResponse.emit('data', Buffer.from('ok'));
    retryResponse.emit('end');
    const secondWc = harness.createdViews.at(-1).webContents;
    await waitFor(() => secondWc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === retry.id && item.payload.event === 'load'));
    assert.equal(fs.readFileSync(path.join(harness.douyinDownloads, 'fail.mp4'), 'utf8'), 'ok');
    assert.equal(controller.getState().downloads.some(item => item.name === 'fail.mp4'), true);
    assert.equal((await controller.command('retry-download', { id: 'missing' })).success, false);
    assert.equal((await controller.command('dismiss-failed-download', { id: 'missing' })).success, false);
    assert.equal((await controller.command('pause-download', { id: 'missing' })).success, false);
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('download records support rename, directory rescan, invalid cleanup and redownload', async () => {
  const harness = createHarness();
  const controller = harness.create();
  try {
    controller.setVisible(true);
    const wc = harness.createdViews[0].webContents;
    harness.rawIpcMain.emit('douyin-gm-download', senderEvent(wc), {
      id: 'record-1', options: { url: 'https://www.douyin.com/media/old.mp4', name: 'old.mp4' },
    });
    const request = harness.requests.at(-1);
    const response = fakeResponse(200, { 'Content-Length': '3' });
    request.emit('response', response);
    response.emit('data', Buffer.from('abc'));
    response.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === 'record-1' && item.payload.event === 'load'));
    const record = controller.getState().downloads[0];
    const oldPath = path.join(harness.douyinDownloads, 'old.mp4');
    const newPath = path.join(harness.douyinDownloads, 'new.mp4');

    const renamed = await controller.command('rename-download', { id: record.id, name: 'new.mp4' });
    assert.equal(renamed.success, true);
    assert.equal(renamed.name, 'new.mp4');
    assert.equal(fs.existsSync(oldPath), false);
    assert.equal(fs.readFileSync(newPath, 'utf8'), 'abc');
    assert.equal(controller.getState().downloads[0].name, 'new.mp4');
    assert.equal(controller.getState().downloads[0].path, newPath);
    assert.equal(fs.existsSync(path.join(harness.douyinDownloads, 'new.mp4')), true);
    const storedAfterRename = JSON.parse(fs.readFileSync(path.join(harness.userData, 'douyin-web.json'), 'utf8'));
    assert.equal(storedAfterRename.douyinDownloads[0].path, newPath);
    assert.equal((await controller.command('rename-download', { id: record.id, name: 'new.mp4' })).success, true);
    assert.equal((await controller.command('rename-download', { id: record.id, name: '  ' })).success, false);
    assert.equal((await controller.command('rename-download', { id: 'missing', name: 'x.mp4' })).success, false);
    fs.writeFileSync(path.join(harness.douyinDownloads, 'duplicate.mp4'), 'dup');
    assert.equal((await controller.command('rename-download', { id: record.id, name: 'duplicate.mp4' })).success, false);
    fs.unlinkSync(path.join(harness.douyinDownloads, 'duplicate.mp4'));

    fs.writeFileSync(path.join(harness.douyinDownloads, 'external.mp4'), 'extra');
    const scanned = await controller.command('scan-download-dir');
    assert.equal(scanned.success, true);
    assert.equal(scanned.added, 1);
    assert.equal(scanned.total, 2);
    assert.equal(controller.getState().downloads.some(item => item.name === 'external.mp4' && item.url === ''), true);
    const scannedAgain = await controller.command('scan-download-dir');
    assert.equal(scannedAgain.added, 0);
    assert.equal(controller.getState().downloads.length, 2);

    const external = controller.getState().downloads.find(item => item.name === 'external.mp4');
    assert.equal((await controller.command('redownload-download', { id: external.id })).success, false);
    const externalPath = path.join(harness.douyinDownloads, 'external.mp4');
    fs.unlinkSync(externalPath);
    const cleaned = await controller.command('clean-invalid-downloads');
    assert.equal(cleaned.success, true);
    assert.equal(cleaned.removed, 1);
    assert.equal(controller.getState().downloads.length, 1);

    const again = await controller.command('redownload-download', { id: record.id });
    assert.equal(again.success, true);
    const againRequest = harness.requests.at(-1);
    assert.equal(againRequest.options.url, 'https://www.douyin.com/media/old.mp4');
    const againResponse = fakeResponse(200, { 'Content-Length': '3' });
    againRequest.emit('response', againResponse);
    againResponse.emit('data', Buffer.from('xyz'));
    againResponse.emit('end');
    await waitFor(() => wc.sent.some(item => item.payload?.kind === 'download' && item.payload.id === again.id && item.payload.event === 'load'));
    assert.equal(fs.readFileSync(newPath, 'utf8'), 'abc');
    const redownloadPath = path.join(harness.douyinDownloads, 'new (1).mp4');
    assert.equal(fs.readFileSync(redownloadPath, 'utf8'), 'xyz');
    assert.equal(controller.getState().downloads.some(item => item.name === 'new (1).mp4'), true);
    assert.equal((await controller.command('redownload-download', { id: 'missing' })).success, false);
    assert.equal((await controller.command('clean-invalid-downloads')).removed, 0);
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('embedded fullscreen expands the view, enters window fullscreen and restores normal bounds', async () => {
  const harness = createHarness();
  const controller = harness.create();
  try {
    controller.setVisible(true);
    const view = harness.createdViews[0];
    const wc = view.webContents;
    controller.setBounds({ x: 10, y: 20, width: 300, height: 200 });
    assert.deepEqual(view.bounds, { x: 13, y: 25, width: 375, height: 250 });
    assert.equal(controller.getState().fullscreen, false);

    harness.rawIpcMain.emit('douyin-embed-fullscreen', senderEvent(wc), { active: true });
    assert.equal(controller.getState().fullscreen, true);
    assert.equal(harness.window.fullscreen, true);
    assert.deepEqual(view.bounds, { x: 0, y: 0, width: 1400, height: 900 });
    assert.ok(wc.sent.some(item => item.payload?.kind === 'embed-fullscreen' && item.payload.active === true));

    controller.setBounds({ x: 10, y: 20, width: 300, height: 200 });
    assert.deepEqual(view.bounds, { x: 0, y: 0, width: 1400, height: 900 });
    harness.window.contentSize = { width: 1600, height: 1000 };
    harness.window.emit('resize');
    assert.deepEqual(view.bounds, { x: 0, y: 0, width: 1600, height: 1000 });

    harness.rawIpcMain.emit('douyin-embed-fullscreen', senderEvent(wc), { active: false });
    assert.equal(controller.getState().fullscreen, false);
    assert.equal(harness.window.fullscreen, false);
    assert.deepEqual(view.bounds, { x: 13, y: 25, width: 375, height: 250 });
    assert.ok(wc.sent.some(item => item.payload?.kind === 'embed-fullscreen' && item.payload.active === false));

    harness.rawIpcMain.emit('douyin-embed-fullscreen', { sender: new EventEmitter(), senderFrame: null }, { active: true });
    assert.equal(controller.getState().fullscreen, false);

    harness.window.fullscreen = true;
    harness.rawIpcMain.emit('douyin-embed-fullscreen', senderEvent(wc), { active: true });
    assert.deepEqual(view.bounds, { x: 0, y: 0, width: 1600, height: 1000 });
    harness.window.fullscreenCalls.length = 0;
    harness.rawIpcMain.emit('douyin-embed-fullscreen', senderEvent(wc), { active: false });
    assert.equal(harness.window.fullscreen, true);
    assert.deepEqual(harness.window.fullscreenCalls, []);

    harness.window.fullscreen = false;
    harness.rawIpcMain.emit('douyin-embed-fullscreen', senderEvent(wc), { active: true });
    assert.equal(controller.getState().fullscreen, true);
    let prevented = false;
    wc.emit('before-input-event', { preventDefault() { prevented = true; } }, { type: 'keyDown', key: 'Escape' });
    assert.equal(prevented, true);
    assert.equal(controller.getState().fullscreen, false);
    assert.equal(harness.window.fullscreen, false);

    wc.emit('enter-html-full-screen');
    assert.equal(controller.getState().fullscreen, true);
    wc.emit('leave-html-full-screen');
    assert.equal(controller.getState().fullscreen, false);

    harness.rawIpcMain.emit('douyin-embed-fullscreen', senderEvent(wc), { active: true });
    assert.equal(controller.getState().fullscreen, true);
    controller.setVisible(false);
    assert.equal(controller.getState().fullscreen, false);
    assert.equal(modelVisible(view), false);
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

function modelVisible(view) {
  return view.visible === true;
}

test('clear data, window close cleanup and view visibility toggles', async () => {
  const harness = createHarness();
  const controller = harness.create();
  try {
    controller.setVisible(true);
    const view = harness.createdViews[0];
    const wc = view.webContents;
    harness.rawIpcMain.emit('douyin-gm-menu-register', senderEvent(wc), { id: 'm1', name: '菜单' });
    assert.equal(controller.getState().menuCommands.length, 1);
    const cleared = await controller.command('clear-data');
    assert.equal(cleared.success, true);
    assert.deepEqual(harness.cleared, ['storage', 'cache', 'auth']);
    assert.equal(wc.reloadCalls, 1);
    assert.equal(controller.getState().menuCommands.length, 0);
    assert.equal(controller.setVisible(false).visible, false);
    assert.equal(view.visible, false);
    controller.setVisible(true);
    assert.equal(view.visible, true);
    assert.equal(harness.createdViews.length, 1);

    harness.window.emit('closed');
    assert.equal(wc.destroyed, true);
    assert.equal(harness.rawIpcMain.listenerCount('douyin-gm-xhr'), 0);
    assert.equal(controller.getState().visible, false);
  } finally {
    controller.dispose();
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});
