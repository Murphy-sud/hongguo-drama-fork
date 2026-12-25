'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  classifyAsset,
  extractReleaseAssets,
  selectDefaultAsset,
  parseSha256ForAsset,
  buildMirrorUrl,
  normalizeReleaseData,
  createUpdateCenterService,
  UPDATE_MIRRORS,
} = require('./update-center');

const SETUP_NAME = 'hongguo-drama-fork-0.0.10-win-x64-setup.exe';
const SETUP_URL = `https://github.com/Murphy-sud/hongguo-drama-fork/releases/download/v0.0.10/${SETUP_NAME}`;
const CHECKSUM_URL = 'https://github.com/Murphy-sud/hongguo-drama-fork/releases/download/v0.0.10/SHA256SUMS.txt';
const FILE_CONTENT = Buffer.from('MZ-fake-installer-content-for-update-center-test');
const FILE_HASH = crypto.createHash('sha256').update(FILE_CONTENT).digest('hex');

function createRelease() {
  return {
    tag_name: 'v0.0.10',
    published_at: '2026-12-26T00:00:00Z',
    body: '修复若干问题',
    assets: [
      { name: SETUP_NAME, size: FILE_CONTENT.length, browser_download_url: SETUP_URL },
      { name: 'SHA256SUMS.txt', size: 120, browser_download_url: CHECKSUM_URL },
    ],
  };
}

function webHeaders(map) {
  const lower = {};
  for (const [key, value] of Object.entries(map || {})) lower[String(key).toLowerCase()] = String(value);
  return { get: name => lower[String(name).toLowerCase()] || '' };
}

function webText(text, { status = 200, url = '', headers = {} } = {}) {
  const buffer = Buffer.from(String(text), 'utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: webHeaders({ 'content-length': buffer.length, ...headers }),
    text: async () => buffer.toString('utf8'),
    body: { cancel: async () => {} },
  };
}

function webBuffer(buffer, { status = 200, url = '', headers = {} } = {}) {
  let sent = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: webHeaders({ 'content-length': buffer.length, ...headers }),
    body: {
      getReader() {
        return {
          async read() {
            if (sent) return { done: true };
            sent = true;
            return { done: false, value: new Uint8Array(buffer) };
          },
          async cancel() {},
        };
      },
    },
  };
}

function createHarness({ failMirrorPrefixes = [], slowDownload = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-update-center-'));
  const downloads = path.join(root, 'downloads');
  const customDir = path.join(root, 'updates');
  fs.mkdirSync(downloads, { recursive: true });
  fs.mkdirSync(customDir, { recursive: true });
  const settings = { update_download_dir: '' };
  const requests = [];
  const states = [];
  const opened = [];
  const shown = [];
  const dialogCalls = [];
  let syncCount = 0;
  const checksumText = `${FILE_HASH}  ${SETUP_NAME}\n`;
  let cancelSlowRead = null;
  async function sessionFetch(url, options = {}) {
    requests.push({ url, headers: options.headers || {} });
    if (url === 'https://api.github.com/repos/Murphy-sud/hongguo-drama-fork/releases/latest') {
      return webText(JSON.stringify(createRelease()), { url, headers: { 'content-type': 'application/json' } });
    }
    if (url === CHECKSUM_URL) return webText(checksumText, { url });
    if (failMirrorPrefixes.some(prefix => url.startsWith(prefix))) {
      return webText('bad gateway', { status: 502, url });
    }
    if (url === SETUP_URL || url.endsWith(SETUP_URL)) {
      if (slowDownload && !options.headers?.Range) {
        let first = true;
        return {
          ok: true,
          status: 200,
          url,
          headers: webHeaders({ 'content-length': FILE_CONTENT.length }),
          body: {
            getReader() {
              return {
                async read() {
                  if (first) {
                    first = false;
                    return { done: false, value: new Uint8Array(FILE_CONTENT.subarray(0, 4)) };
                  }
                  await new Promise(resolve => { cancelSlowRead = resolve; });
                  return { done: true };
                },
                async cancel() { cancelSlowRead?.(); },
              };
            },
          },
        };
      }
      return webBuffer(FILE_CONTENT, { url, status: options.headers?.Range ? 206 : 200 });
    }
    return webText('not found', { status: 404, url });
  }
  const axiosCalls = [];
  const axios = {
    async get(url, options = {}) {
      axiosCalls.push({ url, proxy: options.proxy, options });
      if (url === 'https://api.github.com/repos/Murphy-sud/hongguo-drama-fork/releases/latest') {
        return { status: 200, headers: {}, data: JSON.stringify(createRelease()) };
      }
      throw new Error(`unexpected axios url ${url}`);
    },
  };
  const app = { getPath: name => (name === 'downloads' ? downloads : root) };
  const shell = {
    showItemInFolder: target => { shown.push(target); },
    openPath: async target => { opened.push(target); return ''; },
  };
  const dialog = {
    async showOpenDialog(...args) {
      dialogCalls.push(args);
      return { canceled: false, filePaths: [customDir] };
    },
  };
  let service = null;
  function create(overrides = {}) {
    service = createUpdateCenterService({
      axios,
      app,
      shell,
      dialog,
      getMainWindow: () => ({}),
      getSessionFetch: () => sessionFetch,
      syncDefaultSessionProxy: async () => { syncCount += 1; },
      getCurrentSettings: () => settings,
      saveUpdateDownloadDir: dir => { settings.update_download_dir = dir; },
      sendState: state => states.push(state),
      currentVersion: '0.0.9',
      preferredAssetKind: () => 'setup',
      ...overrides,
    });
    return service;
  }
  return {
    root, downloads, customDir, settings, requests, states, opened, shown, dialogCalls, axiosCalls,
    getSyncCount: () => syncCount, sessionFetch, axios, app, shell, dialog, create,
    getService: () => service,
  };
}

test('update center asset classification, mirror URL and checksum helpers are strict', () => {
  assert.equal(classifyAsset('hongguo-drama-fork-0.0.10-win-x64-setup.exe'), 'setup');
  assert.equal(classifyAsset('Murphy短剧-0.0.10-便携版.exe'), 'portable');
  assert.equal(classifyAsset('hongguo-drama-fork-0.0.10-win-x64.zip'), 'zip');
  assert.equal(classifyAsset('SHA256SUMS.txt'), 'checksum');
  assert.equal(classifyAsset('hongguo-drama-fork-0.0.10-mac-arm64.dmg'), '');
  assert.equal(classifyAsset('source.zip'), '');

  const extracted = extractReleaseAssets(createRelease().assets);
  assert.equal(extracted.usable.length, 1);
  assert.equal(extracted.usable[0].kind, 'setup');
  assert.equal(extracted.checksumUrl, CHECKSUM_URL);
  assert.equal(selectDefaultAsset(extracted.usable, 'setup').name, SETUP_NAME);
  assert.equal(parseSha256ForAsset(`${FILE_HASH}  ${SETUP_NAME}\n`, SETUP_NAME), FILE_HASH);
  assert.equal(parseSha256ForAsset('bad', SETUP_NAME), '');

  assert.equal(buildMirrorUrl(SETUP_URL, 'github'), SETUP_URL);
  assert.equal(buildMirrorUrl(SETUP_URL, 'ghproxy'), `https://ghproxy.net/${SETUP_URL}`);
  assert.throws(() => buildMirrorUrl('https://evil.example/file.exe', 'github'), /不受信任/);
  assert.throws(() => buildMirrorUrl(SETUP_URL, 'unknown'), /未知的镜像源/);

  const normalized = normalizeReleaseData(createRelease(), '0.0.9', { preferredKind: 'setup' });
  assert.equal(normalized.version, '0.0.10');
  assert.equal(normalized.isNewer, true);
  assert.equal(normalized.defaultAssetName, SETUP_NAME);
  assert.equal(normalized.pageUrl.includes('/releases/tag/v0.0.10'), true);
});

test('update center gets latest release, speed tests mirrors and downloads through fallback mirrors with checksum', async () => {
  const harness = createHarness({ failMirrorPrefixes: ['https://ghproxy.net/'] });
  const service = harness.create();
  try {
    const state = await service.getState({ useProxy: true });
    assert.equal(state.success, true);
    assert.equal(state.release.version, '0.0.10');
    assert.equal(state.release.isNewer, true);
    assert.equal(state.release.assets[0].name, SETUP_NAME);
    assert.equal('url' in state.release.assets[0], false, 'renderer must not receive raw download URLs');
    assert.equal(state.downloadDirectory, harness.downloads);
    assert.ok(harness.getSyncCount() >= 1);

    const speed = await service.speedTest({ assetName: SETUP_NAME, useProxy: true });
    assert.equal(speed.success, true);
    assert.equal(speed.results.length, UPDATE_MIRRORS.length);
    assert.equal(speed.results.find(item => item.id === 'ghproxy').ok, false);
    assert.equal(speed.results.find(item => item.id === 'gh-proxy').ok, true);
    assert.ok(harness.requests.some(item => item.headers?.Range === 'bytes=0-262143'));

    const chosen = await service.chooseDirectory();
    assert.equal(chosen.success, true);
    assert.equal(chosen.downloadDirectory, harness.customDir);
    assert.equal(harness.settings.update_download_dir, harness.customDir);

    const started = await service.startDownload({
      version: '0.0.10',
      assetName: SETUP_NAME,
      mirrorIds: ['ghproxy', 'gh-proxy'],
      useProxy: true,
    });
    assert.equal(started.success, true);
    assert.equal(started.state.status, 'downloading');
    const finished = await service.waitForDownload();
    assert.equal(finished.success, true);
    assert.equal(finished.state.status, 'completed');
    assert.equal(finished.state.sha256Verified, true);
    assert.equal(finished.state.mirrorId, 'gh-proxy');
    assert.ok(finished.state.filePath.startsWith(harness.customDir));
    assert.equal(fs.readFileSync(finished.state.filePath, 'utf8'), FILE_CONTENT.toString('utf8'));
    assert.ok(harness.states.some(item => item.status === 'downloading'));
    assert.ok(harness.states.some(item => item.status === 'completed' && item.percent === 100));

    assert.equal((await service.openLocation()).success, true);
    assert.equal(harness.shown.at(-1), finished.state.filePath);
    assert.equal((await service.openFile()).success, true);
    assert.equal(harness.opened.at(-1), finished.state.filePath);

    const reset = service.resetDirectory();
    assert.equal(reset.success, true);
    assert.equal(reset.downloadDirectory, harness.downloads);
    assert.equal(harness.settings.update_download_dir, '');
  } finally {
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('update center can bypass local proxy and report network failure cleanly', async () => {
  const harness = createHarness();
  let sessionCalls = 0;
  const service = harness.create({
    getSessionFetch: () => async () => { sessionCalls += 1; throw new Error('session fetch should not be used'); },
    syncDefaultSessionProxy: async () => {},
  });
  try {
    const state = await service.getState({ useProxy: false });
    assert.equal(state.success, true);
    assert.equal(state.release.version, '0.0.10');
    assert.equal(sessionCalls, 0);
    assert.ok(harness.axiosCalls.length >= 1);
    assert.ok(harness.axiosCalls.every(item => item.proxy === false));

    const failing = harness.create({
      getSessionFetch: () => async () => webText('unauthorized', { status: 401 }),
      syncDefaultSessionProxy: async () => {},
    });
    const failedState = await failing.getState({ useProxy: true });
    assert.equal(failedState.release, null);
    assert.match(failedState.error, /检查更新失败/);
    const failedSpeed = await failing.speedTest({ assetName: SETUP_NAME, useProxy: true });
    assert.equal(failedSpeed.success, false);
  } finally {
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('update center rejects checksum mismatch, removes partial file and reports all mirrors failing', async () => {
  const harness = createHarness();
  const service = harness.create({
    getSessionFetch: () => async (url, options = {}) => {
      if (url === 'https://api.github.com/repos/Murphy-sud/hongguo-drama-fork/releases/latest') {
        return webText(JSON.stringify(createRelease()), { url, headers: { 'content-type': 'application/json' } });
      }
      if (url === CHECKSUM_URL) return webText(`${'0'.repeat(64)}  ${SETUP_NAME}\n`, { url });
      if (url.includes(SETUP_NAME)) return webBuffer(FILE_CONTENT, { url, status: options.headers?.Range ? 206 : 200 });
      return webText('not found', { status: 404, url });
    },
  });
  try {
    await service.getState({ useProxy: true });
    const started = await service.startDownload({
      version: '0.0.10',
      assetName: SETUP_NAME,
      mirrorIds: ['github', 'gh-proxy'],
      useProxy: true,
    });
    assert.equal(started.success, true);
    const finished = await service.waitForDownload();
    assert.equal(finished.success, false);
    assert.equal(finished.state.status, 'error');
    assert.match(finished.state.error, /校验失败/);
    assert.equal(fs.existsSync(path.join(harness.downloads, SETUP_NAME)), false);
    assert.equal(fs.existsSync(path.join(harness.downloads, `${SETUP_NAME}.download`)), false);
    assert.equal(service.cancelDownload().success, false);
  } finally {
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});

test('update center verifies downloads with the release asset digest when no checksum file is uploaded', async () => {
  const harness = createHarness();
  const name = 'hongguo-drama-fork-0.0.11-win-x64-setup.exe';
  const url = `https://github.com/Murphy-sud/hongguo-drama-fork/releases/download/v0.0.11/${name}`;
  const release = {
    tag_name: 'v0.0.11',
    published_at: '2026-12-26T00:00:00Z',
    body: '',
    assets: [{ name, size: FILE_CONTENT.length, browser_download_url: url, digest: `sha256:${FILE_HASH}` }],
  };
  const extracted = extractReleaseAssets(release.assets);
  assert.equal(extracted.checksumUrl, '');
  assert.equal(extracted.usable[0].digest, FILE_HASH);
  const service = harness.create({
    getSessionFetch: () => async (requestUrl, options = {}) => {
      if (requestUrl === 'https://api.github.com/repos/Murphy-sud/hongguo-drama-fork/releases/latest') {
        return webText(JSON.stringify(release), { url: requestUrl, headers: { 'content-type': 'application/json' } });
      }
      if (requestUrl === url) return webBuffer(FILE_CONTENT, { url: requestUrl, status: options.headers?.Range ? 206 : 200 });
      return webText('not found', { status: 404, url: requestUrl });
    },
  });
  try {
    const state = await service.getState({ useProxy: true });
    assert.equal(state.release.version, '0.0.11');
    const started = await service.startDownload({ version: '0.0.11', assetName: name, mirrorIds: ['github'], useProxy: true });
    assert.equal(started.success, true);
    const finished = await service.waitForDownload();
    assert.equal(finished.success, true);
    assert.equal(finished.state.sha256Verified, true);
    assert.equal(fs.existsSync(finished.state.filePath), true);
  } finally {
    fs.rmSync(harness.root, { recursive: true, force: true });
  }
});
