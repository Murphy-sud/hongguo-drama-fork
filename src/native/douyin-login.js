// SPDX-License-Identifier: GPL-3.0-only
// 抖音内嵌网页 Cookie 登录、加密保存与状态检测（仅使用用户本人正常登录的 Cookie）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DOUYIN_LOGIN_FILE = 'douyin-login.bin';
const DOUYIN_COOKIE_URL = 'https://www.douyin.com/';
const DOUYIN_COOKIE_DOMAIN = '.douyin.com';
const DOUYIN_ALLOWED_SUFFIXES = Object.freeze(['douyin.com', 'iesdouyin.com']);
const SESSION_COOKIE_NAMES = new Set(['sessionid', 'sessionid_ss', 'sid_tt']);
const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const MAX_COOKIE_CHARS = 64 * 1024;
const MAX_COOKIES = 200;
const MAX_COOKIE_VALUE_CHARS = 8192;
const DEFAULT_REMEMBER_DAYS = 180;
const ENCRYPTION_UNAVAILABLE = '系统安全存储不可用，无法加密保存抖音登录信息；可使用“从内嵌网页同步”或重新登录。';

function isAllowedDouyinCookieDomain(domain) {
  const host = String(domain || '').replace(/^\./, '').trim().toLowerCase();
  if (!host) return false;
  return DOUYIN_ALLOWED_SUFFIXES.some(suffix => host === suffix || host.endsWith(`.${suffix}`));
}

function parseCookieInput(raw) {
  let text = String(raw == null ? '' : raw).trim();
  if (!text) throw new Error('请粘贴抖音 Cookie');
  if (text.length > MAX_COOKIE_CHARS) throw new Error('Cookie 内容过长');
  text = text.replace(/^cookie\s*:\s*/i, '');
  const map = new Map();
  for (const part of text.split(/[;\r\n]+/)) {
    const segment = part.trim();
    if (!segment) continue;
    const at = segment.indexOf('=');
    if (at <= 0) continue;
    const name = segment.slice(0, at).trim();
    const value = segment.slice(at + 1).trim();
    if (!name || !COOKIE_NAME_RE.test(name)) continue;
    if (value.length > MAX_COOKIE_VALUE_CHARS || /[\r\n\0]/.test(value)) {
      throw new Error(`Cookie 字段 ${name} 的值无效`);
    }
    if (map.has(name)) map.delete(name);
    map.set(name, value);
    if (map.size > MAX_COOKIES) throw new Error('Cookie 数量过多');
  }
  const cookies = [...map].map(([name, value]) => ({ name, value }));
  if (!cookies.length) throw new Error('未识别到有效的 Cookie 键值');
  return cookies;
}

function hasDouyinSession(cookies) {
  if (!Array.isArray(cookies)) return false;
  return cookies.some(cookie => (
    cookie
    && typeof cookie.name === 'string'
    && SESSION_COOKIE_NAMES.has(cookie.name)
    && typeof cookie.value === 'string'
    && cookie.value.trim()
  ));
}

function sanitizeSessionCookies(cookies, nowMs = Date.now()) {
  if (!Array.isArray(cookies)) return [];
  const nowSec = Math.floor(Number(nowMs || Date.now()) / 1000);
  const map = new Map();
  for (const cookie of cookies) {
    if (!cookie || typeof cookie !== 'object') continue;
    const domain = cookie.domain ? String(cookie.domain) : '';
    if (domain && !isAllowedDouyinCookieDomain(domain)) continue;
    const name = String(cookie.name || '').trim();
    if (!name || !COOKIE_NAME_RE.test(name)) continue;
    if (!('value' in cookie)) continue;
    const value = String(cookie.value == null ? '' : cookie.value);
    if (value.length > MAX_COOKIE_VALUE_CHARS || /[\r\n\0]/.test(value)) continue;
    if (cookie.expirationDate && Number(cookie.expirationDate) > 0 && Number(cookie.expirationDate) < nowSec) continue;
    if (map.has(name)) map.delete(name);
    map.set(name, { name, value });
    if (map.size >= MAX_COOKIES) break;
  }
  return [...map.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function encryptionAvailable(safeStorage) {
  try {
    return safeStorage?.isEncryptionAvailable?.() === true
      && safeStorage?.getSelectedStorageBackend?.() !== 'basic_text';
  } catch (_) {
    return false;
  }
}

function createEncryptedCookieStore({ filePath, safeStorage }) {
  const available = () => encryptionAvailable(safeStorage);
  return {
    filePath,
    isAvailable: available,
    exists() {
      try { return fs.existsSync(filePath); } catch (_) { return false; }
    },
    save(record) {
      if (!available()) throw new Error(ENCRYPTION_UNAVAILABLE);
      const encrypted = safeStorage.encryptString(JSON.stringify(record));
      const temporary = `${filePath}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const fd = fs.openSync(temporary, 'w', 0o600);
      try {
        fs.writeFileSync(fd, encrypted);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      try {
        fs.renameSync(temporary, filePath);
      } catch (error) {
        try { fs.unlinkSync(temporary); } catch (_) {}
        throw error;
      }
      try { fs.chmodSync(filePath, 0o600); } catch (_) {}
    },
    load() {
      if (!fs.existsSync(filePath)) return null;
      if (!available()) throw new Error(ENCRYPTION_UNAVAILABLE);
      const text = safeStorage.decryptString(fs.readFileSync(filePath));
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cookies)) {
        throw new Error('已保存的抖音登录信息无效，请重新导入');
      }
      return parsed;
    },
    clear() {
      try {
        fs.unlinkSync(filePath);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    },
  };
}

function createDouyinLoginService({
  filePath,
  safeStorage,
  getSession,
  isAutoSaveEnabled = () => true,
  reload = () => {},
  sendStatus = () => {},
  now = Date.now,
  rememberDays = DEFAULT_REMEMBER_DAYS,
}) {
  const store = createEncryptedCookieStore({ filePath, safeStorage });
  let listenerSession = null;
  let cookieChangeHandler = null;
  let applying = false;
  let suppressAutoSyncUntil = 0;
  let autoSyncTimer = null;
  let initialized = false;
  let lastWarning = '';

  function safeError(error, fallback) {
    const message = String(error?.message || error || fallback || '').trim();
    return message || fallback || '操作失败';
  }

  function markSuppress(ms = 1500) {
    suppressAutoSyncUntil = Math.max(suppressAutoSyncUntil, now() + ms);
  }

  async function sessionCookies() {
    const ses = getSession?.();
    if (!ses?.cookies?.get) return [];
    try {
      const all = await ses.cookies.get({});
      return sanitizeSessionCookies(all, now());
    } catch (_) {
      return [];
    }
  }

  async function readSavedSafely() {
    try {
      return store.load();
    } catch (error) {
      lastWarning = safeError(error, '读取已保存的抖音登录信息失败');
      return null;
    }
  }

  async function statusWithCookies(cookies) {
    const list = Array.isArray(cookies) ? cookies : await sessionCookies();
    const saved = await readSavedSafely();
    let warning = lastWarning;
    if (!store.isAvailable()) warning = warning || ENCRYPTION_UNAVAILABLE;
    return {
      success: true,
      saved: Boolean(saved),
      savedCookieCount: Array.isArray(saved?.cookies) ? saved.cookies.length : 0,
      savedAt: Number(saved?.savedAt) || 0,
      updatedAt: Number(saved?.updatedAt) || 0,
      signedIn: hasDouyinSession(list),
      hasSessionData: list.length > 0,
      sessionCookiePresent: hasDouyinSession(list),
      cookieCount: list.length,
      autoSave: isAutoSaveEnabled() !== false,
      encryptionAvailable: store.isAvailable(),
      warning,
    };
  }

  async function broadcast(cookies) {
    try {
      const status = await statusWithCookies(cookies);
      sendStatus?.(status);
      return status;
    } catch (error) {
      return { success: false, error: safeError(error, '读取抖音登录状态失败') };
    }
  }

  async function applyCookies(cookies, { onlyMissing = false } = {}) {
    const ses = getSession?.();
    if (!ses?.cookies?.set) throw new Error('抖音网页会话不可用');
    const existingNames = onlyMissing
      ? new Set((await sessionCookies()).map(cookie => cookie.name))
      : new Set();
    const expirationDate = Math.floor(now() / 1000) + Math.max(1, Number(rememberDays) || DEFAULT_REMEMBER_DAYS) * 86400;
    let applied = 0;
    for (const cookie of cookies) {
      if (!cookie?.name || typeof cookie.value !== 'string') continue;
      if (onlyMissing && existingNames.has(cookie.name)) continue;
      const base = {
        url: DOUYIN_COOKIE_URL,
        name: cookie.name,
        value: cookie.value,
        path: '/',
        secure: true,
        httpOnly: false,
        sameSite: 'no_restriction',
        expirationDate,
      };
      try {
        await ses.cookies.set({ ...base, domain: DOUYIN_COOKIE_DOMAIN });
        applied += 1;
      } catch (_) {
        try {
          await ses.cookies.set(base);
          applied += 1;
        } catch (_) {}
      }
    }
    return applied;
  }

  async function safeReload() {
    try {
      await reload?.();
    } catch (_) {}
  }

  async function status() {
    return statusWithCookies();
  }

  async function importCookie(raw, { reload: shouldReload = true } = {}) {
    const cookies = parseCookieInput(raw);
    if (!hasDouyinSession(cookies)) {
      throw new Error('Cookie 中缺少 sessionid / sessionid_ss / sid_tt，无法作为抖音登录信息');
    }
    let warning = '';
    const timestamp = now();
    const previous = await readSavedSafely();
    try {
      store.save({
        version: 1,
        cookies,
        savedAt: Number(previous?.savedAt) || timestamp,
        updatedAt: timestamp,
        source: 'cookie-import',
      });
    } catch (error) {
      warning = `登录已应用到当前会话，但未能加密保存：${safeError(error, '保存失败')}`;
    }
    lastWarning = warning;
    applying = true;
    markSuppress(2200);
    try {
      const applied = await applyCookies(cookies, { onlyMissing: false });
      if (!applied) throw new Error('未能把 Cookie 写入抖音会话');
    } finally {
      applying = false;
    }
    if (shouldReload) await safeReload();
    const next = await broadcast();
    return { ...next, success: true, warning: warning || next.warning || '' };
  }

  async function syncFromSession() {
    const cookies = await sessionCookies();
    if (!hasDouyinSession(cookies)) {
      throw new Error('内嵌抖音网页当前未登录，无法保存登录信息');
    }
    const previous = await readSavedSafely();
    const timestamp = now();
    store.save({
      version: 1,
      cookies,
      savedAt: Number(previous?.savedAt) || timestamp,
      updatedAt: timestamp,
      source: 'session-sync',
    });
    lastWarning = '';
    const next = await broadcast(cookies);
    return { ...next, success: true };
  }

  async function applySaved({ onlyMissing = false, reload: shouldReload = true } = {}) {
    const saved = store.load();
    if (!saved || !hasDouyinSession(saved.cookies)) {
      throw new Error('尚未保存有效的抖音登录信息，请先导入 Cookie 或登录内嵌网页');
    }
    lastWarning = '';
    applying = true;
    markSuppress(2200);
    let applied = 0;
    try {
      applied = await applyCookies(saved.cookies, { onlyMissing });
      if (!applied) {
        if (onlyMissing) return { ...(await broadcast()), success: true, applied: 0 };
        throw new Error('未能把已保存的登录信息写入抖音会话');
      }
    } finally {
      applying = false;
    }
    if (shouldReload) await safeReload();
    const next = await broadcast();
    return { ...next, success: true, applied };
  }

  async function clearSaved({ logout = false } = {}) {
    try {
      store.clear();
    } catch (error) {
      throw new Error(`清除已保存的抖音登录信息失败：${safeError(error)}`);
    }
    lastWarning = '';
    if (logout) {
      const ses = getSession?.();
      if (ses?.clearStorageData) {
        markSuppress(2200);
        try { await ses.clearStorageData({ storages: ['cookies'] }); } catch (_) {}
      }
      await safeReload();
    }
    const next = await broadcast();
    return { ...next, success: true };
  }

  async function handleSessionCleared() {
    try { store.clear(); } catch (_) {}
    lastWarning = '';
    await broadcast();
    return { success: true };
  }

  function scheduleAutoSync({ removedSession = false } = {}) {
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    const delay = removedSession ? 400 : 900;
    autoSyncTimer = setTimeout(async () => {
      autoSyncTimer = null;
      if (applying || now() < suppressAutoSyncUntil) return;
      try {
        const cookies = await sessionCookies();
        if (hasDouyinSession(cookies)) {
          if (isAutoSaveEnabled() === false) return;
          const previous = await readSavedSafely();
          const timestamp = now();
          store.save({
            version: 1,
            cookies,
            savedAt: Number(previous?.savedAt) || timestamp,
            updatedAt: timestamp,
            source: 'auto',
          });
          lastWarning = '';
          await broadcast(cookies);
        } else if (removedSession) {
          try { store.clear(); } catch (_) {}
          lastWarning = '';
          await broadcast(cookies);
        }
      } catch (error) {
        if (!/系统安全存储不可用/.test(String(error?.message || ''))) lastWarning = safeError(error, '自动保存抖音登录信息失败');
      }
    }, delay);
    autoSyncTimer.unref?.();
  }

  function attachCookieListener() {
    const ses = getSession?.();
    if (!ses?.cookies?.on || listenerSession === ses) return;
    listenerSession = ses;
    cookieChangeHandler = (_event, cookie, _cause, removed) => {
      if (!cookie || !isAllowedDouyinCookieDomain(cookie.domain)) return;
      if (applying || now() < suppressAutoSyncUntil) return;
      const name = String(cookie.name || '');
      const removedSession = removed === true && SESSION_COOKIE_NAMES.has(name);
      if (!removedSession && isAutoSaveEnabled() === false) return;
      scheduleAutoSync({ removedSession });
    };
    ses.cookies.on('changed', cookieChangeHandler);
  }

  async function init({ restore = true } = {}) {
    attachCookieListener();
    if (restore && isAutoSaveEnabled() !== false && store.exists() && store.isAvailable()) {
      try {
        await applySaved({ onlyMissing: true, reload: false });
      } catch (error) {
        lastWarning = safeError(error, '恢复已保存的抖音登录信息失败');
      }
    }
    initialized = true;
    return broadcast();
  }

  function dispose() {
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
    const ses = listenerSession;
    const handler = cookieChangeHandler;
    listenerSession = null;
    cookieChangeHandler = null;
    if (ses?.cookies?.removeListener && handler) {
      try { ses.cookies.removeListener('changed', handler); } catch (_) {}
    }
  }

  return {
    isInitialized: () => initialized,
    isAutoSaveEnabled: () => isAutoSaveEnabled() !== false,
    store,
    init,
    dispose,
    status,
    importCookie,
    syncFromSession,
    applySaved,
    clearSaved,
    handleSessionCleared,
    attachCookieListener,
    _test: { applyCookies, scheduleAutoSync },
  };
}

module.exports = {
  DOUYIN_LOGIN_FILE,
  DOUYIN_COOKIE_URL,
  DOUYIN_COOKIE_DOMAIN,
  SESSION_COOKIE_NAMES,
  MAX_COOKIE_CHARS,
  MAX_COOKIES,
  ENCRYPTION_UNAVAILABLE,
  isAllowedDouyinCookieDomain,
  parseCookieInput,
  hasDouyinSession,
  sanitizeSessionCookies,
  encryptionAvailable,
  createEncryptedCookieStore,
  createDouyinLoginService,
};
