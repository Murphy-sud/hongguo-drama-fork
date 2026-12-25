'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const {
  parseCookieInput,
  hasDouyinSession,
  sanitizeSessionCookies,
  createDouyinLoginService,
  DOUYIN_LOGIN_FILE,
} = require('./douyin-login');

function createSafeStorage(enabled = true) {
  return {
    isEncryptionAvailable: () => enabled,
    getSelectedStorageBackend: () => (enabled ? 'dpapi' : 'basic_text'),
    encryptString: value => Buffer.from(`enc:${Buffer.from(String(value), 'utf8').toString('base64')}`, 'utf8'),
    decryptString: buffer => Buffer.from(String(buffer).replace(/^enc:/, ''), 'base64').toString('utf8'),
  };
}

function createFakeSession() {
  const emitter = new EventEmitter();
  const jar = new Map();
  const session = {
    jar,
    setCalls: [],
    cleared: [],
    cookies: {
      on: (event, listener) => emitter.on(event, listener),
      removeListener: (event, listener) => emitter.removeListener(event, listener),
      emit: (event, ...args) => emitter.emit(event, ...args),
      get: async () => [...jar.values()].map(item => ({ ...item })),
      set: async details => {
        session.setCalls.push({ ...details });
        const domain = String(details.domain || new URL(details.url).hostname).toLowerCase();
        jar.set(details.name, {
          name: details.name,
          value: details.value,
          domain,
          path: details.path || '/',
          expirationDate: details.expirationDate,
          secure: details.secure === true,
        });
      },
    },
    clearStorageData: async options => {
      session.cleared.push(options);
      jar.clear();
    },
  };
  return session;
}

function waitFor(predicate, timeout = 2500) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeout) return reject(new Error('timed out waiting for condition'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

test('parseCookieInput accepts cookie headers, dedupes names and rejects invalid session cookies', () => {
  const cookies = parseCookieInput('Cookie: sessionid=abc123; ttwid=wid-1; sessionid=latest; bad name=1; empty=');
  assert.deepEqual(cookies, [
    { name: 'ttwid', value: 'wid-1' },
    { name: 'sessionid', value: 'latest' },
    { name: 'empty', value: '' },
  ]);
  assert.equal(hasDouyinSession(cookies), true);
  assert.equal(hasDouyinSession(parseCookieInput('ttwid=only-anonymous')), false);
  assert.throws(() => parseCookieInput(''), /请粘贴/);
  assert.throws(() => parseCookieInput('bad'), /未识别/);
  assert.throws(() => parseCookieInput('sessionid=bad\0value'), /字段/);
});

test('sanitizeSessionCookies filters unrelated domains and expired cookies', () => {
  const now = Date.UTC(2026, 0, 1);
  const list = sanitizeSessionCookies([
    { name: 'sessionid', value: 'ok', domain: '.douyin.com' },
    { name: 'ttwid', value: 'ok2', domain: 'www.douyin.com', expirationDate: now / 1000 + 100 },
    { name: 'expired', value: 'old', domain: '.douyin.com', expirationDate: now / 1000 - 10 },
    { name: 'other', value: 'no', domain: '.example.com' },
    { name: 'bad name', value: 'no', domain: '.douyin.com' },
    { name: 'ies', value: 'yes', domain: '.iesdouyin.com' },
  ], now);
  assert.deepEqual(list.map(item => item.name), ['ies', 'sessionid', 'ttwid']);
});

test('douyin login service imports cookie, saves encrypted file and applies to session', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-douyin-login-'));
  const filePath = path.join(root, DOUYIN_LOGIN_FILE);
  const session = createFakeSession();
  let reloads = 0;
  const service = createDouyinLoginService({
    filePath,
    safeStorage: createSafeStorage(true),
    getSession: () => session,
    reload: async () => { reloads += 1; },
  });
  try {
    const initial = await service.status();
    assert.equal(initial.signedIn, false);
    assert.equal(initial.saved, false);

    const result = await service.importCookie('cookie: sessionid=secret-session; ttwid=wid-1; passport_csrf_token=csrf-1');
    assert.equal(result.success, true);
    assert.equal(result.saved, true);
    assert.equal(result.signedIn, true);
    assert.equal(result.savedCookieCount, 3);
    assert.equal(reloads, 1);
    assert.ok(session.setCalls.every(call => call.domain === '.douyin.com' && call.secure === true));
    assert.ok(session.setCalls.every(call => call.expirationDate > Date.now() / 1000 + 100 * 86400));
    assert.equal(session.jar.get('sessionid').value, 'secret-session');

    const rawFile = fs.readFileSync(filePath);
    assert.equal(rawFile.toString('utf8').includes('secret-session'), false);
    assert.match(rawFile.toString('utf8'), /^enc:/);
    const restored = await service.applySaved({ reload: false });
    assert.equal(restored.success, true);
    assert.equal(restored.applied, 3);
    assert.equal(reloads, 1);
  } finally {
    service.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('douyin login service restores missing cookies on init and syncs from existing session', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-douyin-login-'));
  const filePath = path.join(root, DOUYIN_LOGIN_FILE);
  const firstSession = createFakeSession();
  const safeStorage = createSafeStorage(true);
  let service = createDouyinLoginService({
    filePath,
    safeStorage,
    getSession: () => firstSession,
  });
  try {
    await service.syncFromSession().catch(error => {
      assert.match(error.message, /当前未登录/);
    });
    firstSession.jar.set('sessionid', { name: 'sessionid', value: 'saved-login', domain: '.douyin.com', path: '/' });
    firstSession.jar.set('ttwid', { name: 'ttwid', value: 'saved-wid', domain: '.douyin.com', path: '/' });
    const synced = await service.syncFromSession();
    assert.equal(synced.saved, true);
    assert.equal(synced.savedCookieCount, 2);
    assert.equal(synced.signedIn, true);
    service.dispose();

    const secondSession = createFakeSession();
    secondSession.jar.set('ttwid', { name: 'ttwid', value: 'existing-wid', domain: '.douyin.com', path: '/' });
    service = createDouyinLoginService({
      filePath,
      safeStorage,
      getSession: () => secondSession,
    });
    const initialized = await service.init();
    assert.equal(initialized.signedIn, true);
    assert.equal(secondSession.jar.get('sessionid').value, 'saved-login');
    assert.equal(secondSession.jar.get('ttwid').value, 'existing-wid');
    assert.equal(secondSession.setCalls.some(call => call.name === 'ttwid'), false);
  } finally {
    service.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('douyin login service auto-saves cookie changes, skips when disabled, and clears on logout', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-douyin-login-'));
  const filePath = path.join(root, DOUYIN_LOGIN_FILE);
  const session = createFakeSession();
  let autoSave = true;
  const statusEvents = [];
  const service = createDouyinLoginService({
    filePath,
    safeStorage: createSafeStorage(true),
    getSession: () => session,
    isAutoSaveEnabled: () => autoSave,
    sendStatus: status => statusEvents.push(status),
  });
  try {
    await service.init({ restore: false });
    session.jar.set('sessionid', { name: 'sessionid', value: 'auto-login', domain: '.douyin.com', path: '/' });
    session.cookies.emit('changed', {}, { name: 'sessionid', domain: '.douyin.com' }, 'explicit', false);
    await waitFor(() => fs.existsSync(filePath));
    assert.ok(statusEvents.some(item => item.saved === true && item.signedIn === true));

    fs.unlinkSync(filePath);
    autoSave = false;
    session.jar.set('ttwid', { name: 'ttwid', value: 'wid-x', domain: '.douyin.com', path: '/' });
    session.cookies.emit('changed', {}, { name: 'ttwid', domain: '.douyin.com' }, 'explicit', false);
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal(fs.existsSync(filePath), false);

    autoSave = true;
    const cleared = await service.clearSaved({ logout: true });
    assert.equal(cleared.success, true);
    assert.equal(cleared.saved, false);
    assert.equal(session.jar.size, 0);
    assert.equal(session.cleared.length, 1);
  } finally {
    service.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('douyin login service applies cookies with a warning when encryption is unavailable', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-douyin-login-'));
  const filePath = path.join(root, DOUYIN_LOGIN_FILE);
  const session = createFakeSession();
  const service = createDouyinLoginService({
    filePath,
    safeStorage: createSafeStorage(false),
    getSession: () => session,
  });
  try {
    const result = await service.importCookie('sessionid=temp-only; ttwid=wid');
    assert.equal(result.success, true);
    assert.equal(result.saved, false);
    assert.equal(result.signedIn, true);
    assert.match(result.warning, /未能加密保存/);
    assert.equal(fs.existsSync(filePath), false);
    await assert.rejects(() => service.applySaved({ reload: false }), /尚未保存有效/);
  } finally {
    service.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
