// SPDX-License-Identifier: GPL-3.0-only
// 内嵌抖音网页视图控制器：独立持久化会话、导航白名单、GM 桥接、GM_xmlhttpRequest / GM_download。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const DOUYIN_PARTITION = 'persist:douyin-web';
const DOUYIN_START_URL = 'https://www.douyin.com/';
const USERSCRIPT_DIR = path.join(__dirname, 'userscripts', 'douyin-optimize');
const USERSCRIPT_FILES = Object.freeze([
  { key: 'coverumd', file: '00-coverumd.lib.txt' },
  { key: 'utils', file: '01-utils.lib.txt' },
  { key: 'domutils', file: '02-domutils.lib.txt' },
  { key: 'pops', file: '03-pops.lib.txt' },
  { key: 'qmsg', file: '04-qmsg.lib.txt' },
  { key: 'userscript', file: 'douyin-optimize.user.txt' },
]);
const USERSCRIPT_OVERRIDE_PARTS = Object.freeze(['userscripts', 'douyin-optimize', 'douyin-optimize.user.txt']);
const SCRIPT_UPDATE_URLS = Object.freeze([
  'https://raw.githubusercontent.com/WhiteSevs/TamperMonkeyScript/master/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js',
  'https://fastly.jsdelivr.net/gh/WhiteSevs/TamperMonkeyScript@master/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js',
  'https://cdn.jsdelivr.net/gh/WhiteSevs/TamperMonkeyScript@master/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js',
  'https://raw.gitmirror.com/WhiteSevs/TamperMonkeyScript/master/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js',
]);
const MAX_SCRIPT_BYTES = 8 * 1024 * 1024;
const META_SINGLE_KEYS = Object.freeze({
  name: 'name', namespace: 'namespace', version: 'version', description: 'description',
  author: 'author', license: 'license', icon: 'icon', icon64: 'icon64', 'run-at': 'runAt',
  homepage: 'homepage', homepageURL: 'homepageURL', supportURL: 'supportURL', updateURL: 'updateURL',
  downloadURL: 'downloadURL',
});
const META_LIST_KEYS = Object.freeze({
  match: 'matches', include: 'includes', exclude: 'excludes', excludeMatch: 'excludeMatches',
  grant: 'grants', connect: 'connects', require: 'requires', resource: 'resources',
});
const MAX_XHR_BYTES = 64 * 1024 * 1024;
const MAX_URL_LENGTH = 8192;

let cachedBundleRoot = '';
let cachedBundle = null;

function isAllowedDouyinUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    return host === 'douyin.com' || host.endsWith('.douyin.com')
      || host === 'iesdouyin.com' || host.endsWith('.iesdouyin.com');
  } catch (_) {
    return false;
  }
}

function isHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(rawUrl);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch (_) {
    return false;
  }
}

function parseUserScriptMeta(source) {
  const text = typeof source === 'string' ? source : '';
  const start = text.indexOf('// ==UserScript==');
  const end = text.indexOf('// ==/UserScript==', start >= 0 ? start : 0);
  const block = start >= 0 && end > start ? text.slice(start, end + '// ==/UserScript=='.length) : '';
  const meta = {
    name: '', namespace: '', version: '', description: '', author: '', license: '',
    icon: '', icon64: '', runAt: 'document-idle', homepage: '', homepageURL: '', supportURL: '',
    updateURL: '', downloadURL: '', matches: [], includes: [], excludes: [], excludeMatches: [],
    grants: [], connects: [], requires: [], resources: [],
  };
  if (!block) return { block, meta };
  for (const line of block.split(/\r?\n/)) {
    const match = /^\s*\/\/\s*@([\w-]+)(?:\s+(.*?))?\s*$/.exec(line);
    if (!match) continue;
    const key = match[1];
    const value = (match[2] || '').trim();
    if (Object.hasOwn(META_SINGLE_KEYS, key)) {
      if (value) meta[META_SINGLE_KEYS[key]] = value;
    } else if (Object.hasOwn(META_LIST_KEYS, key)) {
      if (value) meta[META_LIST_KEYS[key]].push(value);
    }
  }
  return { block, meta };
}

function clearUserscriptBundleCache() {
  cachedBundleRoot = '';
  cachedBundle = null;
}

function readOverrideScript(overrideFile) {
  if (!overrideFile) return null;
  let stat;
  try {
    stat = fs.statSync(overrideFile);
  } catch (_) {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SCRIPT_BYTES) return null;
  try {
    const text = fs.readFileSync(overrideFile, 'utf8');
    const { block, meta } = parseUserScriptMeta(text);
    if (!block || !meta.version || !meta.name) return null;
    return { text, stamp: `${stat.mtimeMs}:${stat.size}` };
  } catch (_) {
    return null;
  }
}

function loadUserscriptBundle(directory = USERSCRIPT_DIR, options = {}) {
  const root = path.resolve(directory);
  const overrideFile = typeof options.overrideFile === 'string' && options.overrideFile
    ? path.resolve(options.overrideFile) : '';
  const override = readOverrideScript(overrideFile);
  const cacheKey = `${root}|${overrideFile}|${override ? override.stamp : ''}`;
  if (cachedBundle && cachedBundleRoot === cacheKey) return cachedBundle;
  const files = {};
  for (const item of USERSCRIPT_FILES) {
    files[item.key] = fs.readFileSync(path.join(root, item.file), 'utf8');
  }
  if (override) files.userscript = override.text;
  const { block, meta } = parseUserScriptMeta(files.userscript);
  const bundle = {
    libs: [files.coverumd, files.utils, files.domutils, files.pops, files.qmsg],
    script: files.userscript,
    source: override ? 'override' : 'bundled',
    meta: {
      name: meta.name,
      namespace: meta.namespace,
      version: meta.version,
      description: meta.description,
      author: meta.author,
      license: meta.license,
      icon: meta.icon,
      icon64: meta.icon64,
      runAt: meta.runAt,
      supportURL: meta.supportURL || meta.homepageURL || meta.namespace,
      homepageURL: meta.homepageURL,
      matches: meta.matches,
      excludes: meta.excludes,
      grants: meta.grants,
      connects: meta.connects,
      requires: meta.requires,
      resources: meta.resources,
      block,
    },
  };
  if (root === path.resolve(USERSCRIPT_DIR)) {
    cachedBundleRoot = cacheKey;
    cachedBundle = bundle;
  }
  return bundle;
}

function compareVersions(left, right) {
  const parse = value => String(value || '').trim().replace(/^v/i, '')
    .split(/[^0-9A-Za-z]+/).filter(Boolean)
    .map(part => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()));
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index];
    const y = b[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x > y ? 1 : -1;
      continue;
    }
    const xs = String(x);
    const ys = String(y);
    if (xs !== ys) return xs > ys ? 1 : -1;
  }
  return 0;
}

function buildGmInfo(meta) {
  if (!meta) return null;
  return {
    scriptHandler: 'Hongguo Userscript Host',
    version: '1.0.0',
    scriptWillUpdate: false,
    scriptMetaStr: meta.block || '',
    script: {
      name: meta.name || '',
      namespace: meta.namespace || '',
      version: meta.version || '',
      description: meta.description || '',
      author: meta.author || '',
      license: meta.license || '',
      icon: meta.icon || '',
      icon64: meta.icon64 || '',
      runAt: meta.runAt || 'document-idle',
      supportURL: meta.supportURL || meta.namespace || '',
      homepageURL: meta.homepageURL || '',
      grant: Array.isArray(meta.grants) ? [...meta.grants] : [],
      matches: Array.isArray(meta.matches) ? [...meta.matches] : [],
      excludes: Array.isArray(meta.excludes) ? [...meta.excludes] : [],
      connects: Array.isArray(meta.connects) ? [...meta.connects] : [],
      require: Array.isArray(meta.requires) ? [...meta.requires] : [],
      resource: Array.isArray(meta.resources) ? [...meta.resources] : [],
    },
  };
}

function sanitizeStoredValue(value) {
  if (value === undefined) return null;
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return null;
    return JSON.parse(text);
  } catch (_) {
    return String(value);
  }
}

function sanitizeDownloadName(rawName, rawUrl) {
  let name = String(rawName || '').replace(/\\/g, '/');
  name = path.posix.basename(name);
  let decoded = '';
  if (rawUrl) {
    try {
      const pathname = new URL(rawUrl).pathname;
      decoded = decodeURIComponent(path.posix.basename(pathname));
    } catch (_) {
      decoded = '';
    }
  }
  if (!name || name === '.' || name === '..') name = decoded || 'download';
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!name || name === '.' || name === '..') name = 'download';
  if (name.length > 180) {
    const ext = path.extname(name).slice(0, 20);
    name = name.slice(0, Math.max(1, 180 - ext.length)) + ext;
  }
  return name;
}

function normalizeBounds(input, zoom = 1) {
  const source = input && typeof input === 'object' ? input : {};
  const factor = Number.isFinite(Number(zoom)) ? Math.min(4, Math.max(0.5, Number(zoom))) : 1;
  const clean = value => {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return Math.min(100000, Math.max(0, Math.round(number * factor)));
  };
  return { x: clean(source.x), y: clean(source.y), width: clean(source.width), height: clean(source.height) };
}

function headersToString(headers) {
  if (!headers || typeof headers !== 'object') return '';
  const lines = [];
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const item of value) lines.push(`${key}: ${item}`);
    } else if (value !== undefined && value !== null) {
      lines.push(`${key}: ${value}`);
    }
  }
  return lines.length ? lines.join('\r\n') + '\r\n' : '';
}

function rawHeadersToString(rawHeaders, fallbackHeaders) {
  if (Array.isArray(rawHeaders) && rawHeaders.length) {
    const lines = [];
    for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
      lines.push(`${rawHeaders[i]}: ${rawHeaders[i + 1]}`);
    }
    return lines.join('\r\n') + '\r\n';
  }
  return headersToString(fallbackHeaders);
}

function headerFirst(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = String(name).toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue;
    if (Array.isArray(value)) return value.length ? String(value[0]) : '';
    return value === undefined || value === null ? '' : String(value);
  }
  return '';
}

// Electron/Chromium rejects cross-origin full-path Referer headers on net.request
// with ERR_BLOCKED_BY_CLIENT; downgrade them to the origin while keeping same-origin values.
function sanitizeNetRequestHeaders(headers, targetUrl) {
  const clean = {};
  if (!headers || typeof headers !== 'object') return clean;
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || value === null) continue;
    clean[String(key)] = String(value);
  }
  const refererKey = Object.keys(clean).find(key => key.toLowerCase() === 'referer');
  if (refererKey) {
    try {
      const target = new URL(String(targetUrl));
      const referer = new URL(clean[refererKey]);
      if (referer.origin !== target.origin) clean[refererKey] = `${referer.origin}/`;
    } catch (_) {
      delete clean[refererKey];
    }
  }
  return clean;
}

function createDouyinController(deps = {}) {
  const {
    WebContentsView,
    rawIpcMain,
    app,
    shell,
    net,
    Menu,
    dialog,
    Notification,
    getMainWindow,
    getDownloadRoot,
    fsImpl = fs,
    pathImpl = path,
    readBundle: injectedReadBundle,
    startUrl = DOUYIN_START_URL,
    partition = DOUYIN_PARTITION,
  } = deps;
  const mainWindowGetter = typeof getMainWindow === 'function' ? getMainWindow : () => deps.window || null;
  const stateFile = pathImpl.join(app.getPath('userData'), 'douyin-web.json');
  const overrideFile = pathImpl.join(app.getPath('userData'), ...USERSCRIPT_OVERRIDE_PARTS);
  const readBundle = typeof injectedReadBundle === 'function'
    ? injectedReadBundle
    : () => loadUserscriptBundle(USERSCRIPT_DIR, { overrideFile });
  const updateUrls = Array.isArray(deps.updateUrls) && deps.updateUrls.length
    ? deps.updateUrls : SCRIPT_UPDATE_URLS;

  function getScriptVersion() {
    try {
      return String(readBundle()?.meta?.version || '');
    } catch (_) {
      return '';
    }
  }

  function getDefaultDouyinDownloadDir() {
    let base = '';
    try {
      base = typeof getDownloadRoot === 'function' ? String(getDownloadRoot() || '').trim() : '';
    } catch (_) {
      base = '';
    }
    if (!base) base = app.getPath('downloads');
    const resolved = pathImpl.resolve(base);
    return pathImpl.join(pathImpl.dirname(resolved), 'douyinvideo');
  }

  function getDouyinDownloadDir() {
    return downloadDirectoryOverride || getDefaultDouyinDownloadDir();
  }

  function sanitizeDownloadRecord(record) {
    if (!record || typeof record !== 'object') return null;
    const filePath = String(record.path || '').trim();
    const name = String(record.name || '').trim() || (filePath ? pathImpl.basename(filePath) : '');
    if (!filePath || !name) return null;
    const size = Number(record.size);
    return {
      id: String(record.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      name,
      path: filePath,
      url: String(record.url || ''),
      size: Number.isFinite(size) && size >= 0 ? size : 0,
      completedAt: String(record.completedAt || record.createdAt || new Date().toISOString()),
    };
  }

  function sanitizeFailedTask(record) {
    if (!record || typeof record !== 'object') return null;
    const url = String(record.url || '').trim();
    if (!isHttpUrl(url)) return null;
    const rawHeaders = record.headers && typeof record.headers === 'object' && !Array.isArray(record.headers) ? record.headers : {};
    const headers = {};
    for (const [key, value] of Object.entries(rawHeaders).slice(0, 30)) {
      if (value === undefined || value === null) continue;
      headers[String(key)] = String(value);
    }
    const timeout = Number(record.timeout);
    return {
      id: String(record.id || `failed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      name: String(record.name || 'download').trim() || 'download',
      url,
      headers,
      timeout: Number.isFinite(timeout) && timeout > 0 ? timeout : 0,
      omitCookies: record.omitCookies === true,
      error: String(record.error || '下载失败'),
      httpStatus: Number(record.httpStatus) || 0,
      createdAt: Number.isFinite(Number(record.createdAt)) ? Number(record.createdAt) : Date.now(),
      failedAt: String(record.failedAt || new Date().toISOString()),
      loaded: Math.max(0, Number(record.loaded) || 0),
      total: Math.max(0, Number(record.total) || 0),
    };
  }

  function readPersisted() {
    try {
      const raw = fsImpl.readFileSync(stateFile, 'utf8');
      const parsed = JSON.parse(raw);
      const values = parsed && typeof parsed.gmValues === 'object' && parsed.gmValues && !Array.isArray(parsed.gmValues)
        ? parsed.gmValues : {};
      const cleanValues = {};
      for (const [key, value] of Object.entries(values)) cleanValues[String(key)] = sanitizeStoredValue(value);
      const records = Array.isArray(parsed?.douyinDownloads)
        ? parsed.douyinDownloads.map(sanitizeDownloadRecord).filter(Boolean).slice(0, 200)
        : [];
      const failedTasks = Array.isArray(parsed?.douyinFailedDownloads)
        ? parsed.douyinFailedDownloads.map(sanitizeFailedTask).filter(Boolean).slice(0, 50)
        : [];
      let downloadDirectory = '';
      const savedDirectory = typeof parsed?.douyinDownloadDir === 'string' ? parsed.douyinDownloadDir.trim() : '';
      if (savedDirectory) {
        try {
          if (pathImpl.isAbsolute(savedDirectory)) downloadDirectory = pathImpl.resolve(savedDirectory);
        } catch (_) {
          downloadDirectory = '';
        }
      }
      return { scriptEnabled: parsed?.userscriptEnabled !== false, gmValues: cleanValues, downloads: records, failedTasks, downloadDirectory };
    } catch (_) {
      return { scriptEnabled: true, gmValues: {}, downloads: [], failedTasks: [], downloadDirectory: '' };
    }
  }

  const persisted = readPersisted();
  let scriptEnabled = persisted.scriptEnabled;
  const gmValues = { ...persisted.gmValues };
  const douyinDownloads = [...persisted.downloads];
  const failedDownloads = [...persisted.failedTasks];
  let downloadDirectoryOverride = persisted.downloadDirectory || '';
  let downloadRecordSeq = 0;
  let failedTaskSeq = 0;
  let persistTimer = null;
  let downloadStateTimer = null;

  function persistNow() {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    try {
      fsImpl.mkdirSync(pathImpl.dirname(stateFile), { recursive: true });
      const payload = JSON.stringify({
        version: 1,
        userscriptEnabled: scriptEnabled,
        gmValues,
        douyinDownloads,
        douyinFailedDownloads: failedDownloads,
        douyinDownloadDir: downloadDirectoryOverride,
      }, null, 2);
      const temporary = stateFile + '.tmp';
      try {
        fsImpl.writeFileSync(temporary, payload, 'utf8');
        fsImpl.renameSync(temporary, stateFile);
      } catch (_) {
        try { fsImpl.unlinkSync(temporary); } catch (_error) {}
        fsImpl.writeFileSync(stateFile, payload, 'utf8');
      }
    } catch (error) {
      console.warn('[DouyinWeb] 保存状态失败:', error?.message || error);
    }
  }

  function schedulePersist() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistNow();
    }, 80);
    persistTimer.unref?.();
  }

  let view = null;
  let viewLoaded = false;
  let visible = false;
  let embeddedFullscreen = false;
  let windowFullscreenWasOn = false;
  let bounds = { x: 0, y: 0, width: 0, height: 0 };
  let loading = false;
  let ready = false;
  let lastError = '';
  let currentUrl = startUrl;
  let currentTitle = '';
  let disposed = false;
  let ipcInstalled = false;
  let attachedWindow = null;
  const ipcHandlers = [];
  const xhrRequests = new Map();
  const downloadJobs = new Map();
  const menuCommands = new Map();

  const onWindowClosed = () => dispose();
  const onWindowResize = () => {
    if (embeddedFullscreen) applyEmbeddedFullscreenBounds();
  };
  const onWindowLeaveFullScreen = () => {
    if (embeddedFullscreen) leaveEmbeddedFullscreen({ restoreWindow: false });
  };
  attachedWindow = mainWindowGetter();
  if (attachedWindow && typeof attachedWindow.once === 'function') {
    attachedWindow.once('closed', onWindowClosed);
  }
  if (attachedWindow && typeof attachedWindow.on === 'function') {
    attachedWindow.on('resize', onWindowResize);
    attachedWindow.on('leave-full-screen', onWindowLeaveFullScreen);
  }

  function getState() {
    const downloadTasks = [...downloadJobs.values()].filter(job => !job.settled).map(job => ({
      id: job.id,
      name: job.fileName,
      url: job.options.url,
      status: job.paused ? 'paused' : (job.response ? 'downloading' : 'waiting'),
      loaded: job.loaded || 0,
      total: job.total || 0,
      percent: job.total > 0 ? Math.min(100, Math.floor((job.loaded || 0) / job.total * 100)) : 0,
      speed: Math.max(0, Math.round(job.speed || 0)),
      eta: Math.max(0, Math.round(job.eta || 0)),
      createdAt: job.createdAt,
    }));
    const downloadBytes = douyinDownloads.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
    return {
      available: !!WebContentsView,
      visible: !!visible && !!view,
      bounds: { ...bounds },
      url: currentUrl,
      title: currentTitle,
      loading,
      ready,
      error: lastError,
      scriptEnabled,
      scriptVersion: getScriptVersion(),
      canGoBack: canGo('back'),
      canGoForward: canGo('forward'),
      menuCommands: [...menuCommands.entries()].map(([id, name]) => ({ id, name })),
      downloadDirectory: getDouyinDownloadDir(),
      defaultDownloadDirectory: getDefaultDouyinDownloadDir(),
      customDownloadDirectory: Boolean(downloadDirectoryOverride),
      downloads: douyinDownloads.map(item => ({ ...item })),
      downloadTasks,
      failedDownloads: failedDownloads.map(item => ({ ...item })),
      downloadStats: { count: douyinDownloads.length, bytes: downloadBytes },
      fullscreen: embeddedFullscreen,
    };
  }

  function scheduleDownloadStateEmit() {
    if (downloadStateTimer) return;
    downloadStateTimer = setTimeout(() => {
      downloadStateTimer = null;
      emitState();
    }, 250);
    downloadStateTimer.unref?.();
  }

  function emitState() {
    const win = mainWindowGetter();
    if (!win || win.isDestroyed?.()) return;
    try {
      win.webContents?.send?.('douyin-state', getState());
    } catch (_) {}
  }

  function sendToView(channel, payload) {
    if (!view) return;
    try {
      if (view.webContents?.isDestroyed?.()) return;
      view.webContents.send(channel, payload);
    } catch (_) {}
  }

  function emitGmEvent(message) {
    sendToView('douyin-gm-event', message);
  }

  function currentSession() {
    return view?.webContents?.session || null;
  }

  function viewSenderMatches(event) {
    if (!view || !event || event.sender !== view.webContents) return false;
    const mainFrame = view.webContents.mainFrame;
    if (mainFrame && event.senderFrame !== mainFrame) return false;
    return true;
  }

  function buildBootstrap() {
    if (!scriptEnabled) {
      return { enabled: false, libs: [], script: '', gmInfo: null, values: {}, menuCommands: [] };
    }
    try {
      const bundle = readBundle();
      return {
        enabled: true,
        libs: Array.isArray(bundle.libs) ? bundle.libs : [],
        script: typeof bundle.script === 'string' ? bundle.script : '',
        gmInfo: buildGmInfo(bundle.meta),
        values: JSON.parse(JSON.stringify(gmValues)),
        menuCommands: [],
      };
    } catch (error) {
      console.warn('[DouyinWeb] 读取油猴脚本失败:', error?.message || error);
      return { enabled: false, libs: [], script: '', gmInfo: null, values: JSON.parse(JSON.stringify(gmValues)), menuCommands: [] };
    }
  }

  function abortTransientRequests() {
    for (const entry of [...xhrRequests.values()]) {
      entry.settled = true;
      if (entry.timer) clearTimeout(entry.timer);
      try { entry.request.abort(); } catch (_) {}
    }
    xhrRequests.clear();
    for (const job of [...downloadJobs.values()]) {
      job.aborted = true;
      if (job.timer) clearTimeout(job.timer);
      try { job.request.abort(); } catch (_) {}
      try { job.stream?.destroy?.(); } catch (_) {}
      try { if (job.filePath) fsImpl.unlinkSync(job.filePath); } catch (_) {}
    }
    downloadJobs.clear();
    if (downloadStateTimer) {
      clearTimeout(downloadStateTimer);
      downloadStateTimer = null;
    }
  }

  function resetPageTransient() {
    if (embeddedFullscreen) leaveEmbeddedFullscreen();
    abortTransientRequests();
    menuCommands.clear();
  }

  function getWindowContentSize() {
    const win = mainWindowGetter() || attachedWindow;
    let width = 0;
    let height = 0;
    try {
      const contentBounds = typeof win?.getContentBounds === 'function' ? win.getContentBounds() : null;
      if (contentBounds && Number(contentBounds.width) > 0 && Number(contentBounds.height) > 0) {
        width = Math.round(Number(contentBounds.width));
        height = Math.round(Number(contentBounds.height));
      } else if (typeof win?.getContentSize === 'function') {
        const size = win.getContentSize();
        if (Array.isArray(size) && Number(size[0]) > 0 && Number(size[1]) > 0) {
          width = Math.round(Number(size[0]));
          height = Math.round(Number(size[1]));
        }
      }
    } catch (_) {}
    return { width, height };
  }

  function applyEmbeddedFullscreenBounds() {
    if (!embeddedFullscreen || !view) return;
    const { width, height } = getWindowContentSize();
    if (width > 0 && height > 0) {
      try { view.setBounds?.({ x: 0, y: 0, width, height }); } catch (_) {}
    }
    try { view.setVisible?.(true); } catch (_) {}
  }

  function enterEmbeddedFullscreen() {
    if (disposed) return { success: false, fullscreen: false, error: '内嵌网页已关闭' };
    const win = mainWindowGetter() || attachedWindow;
    if (!win || win.isDestroyed?.()) return { success: false, fullscreen: false, error: '窗口不可用' };
    if (!view) {
      const created = ensureView();
      if (!created) return { success: false, fullscreen: false, error: '内嵌网页视图不可用' };
    }
    if (!embeddedFullscreen) {
      embeddedFullscreen = true;
      windowFullscreenWasOn = typeof win.isFullScreen === 'function' ? win.isFullScreen() === true : false;
      visible = true;
      try { view.setVisible?.(true); } catch (_) {}
      applyEmbeddedFullscreenBounds();
      if (!windowFullscreenWasOn && typeof win.setFullScreen === 'function') {
        try { win.setFullScreen(true); } catch (_) {}
      }
      setTimeout(() => { if (embeddedFullscreen) applyEmbeddedFullscreenBounds(); }, 120);
      setTimeout(() => { if (embeddedFullscreen) applyEmbeddedFullscreenBounds(); }, 360);
    } else {
      applyEmbeddedFullscreenBounds();
    }
    emitGmEvent({ kind: 'embed-fullscreen', active: true });
    emitState();
    return { success: true, fullscreen: true };
  }

  function leaveEmbeddedFullscreen(options = {}) {
    if (!embeddedFullscreen) return { success: true, fullscreen: false };
    embeddedFullscreen = false;
    const win = mainWindowGetter() || attachedWindow;
    if (view) {
      try {
        view.setBounds?.(bounds);
        view.setVisible?.(visible);
      } catch (_) {}
    }
    if (
      options.restoreWindow !== false
      && !windowFullscreenWasOn
      && typeof win?.isFullScreen === 'function'
      && win.isFullScreen()
      && typeof win.setFullScreen === 'function'
    ) {
      try { win.setFullScreen(false); } catch (_) {}
    }
    emitGmEvent({ kind: 'embed-fullscreen', active: false });
    emitState();
    return { success: true, fullscreen: false };
  }

  function handleXhrStart(payload) {
    const id = String(payload?.id || '');
    const options = payload?.options;
    if (!id || !options || typeof options !== 'object') return;
    if (!isHttpUrl(options.url)) {
      emitGmEvent({ kind: 'xhr', id, event: 'error', data: { error: 'unsupported url' } });
      return;
    }
    if (!net || !currentSession()) {
      emitGmEvent({ kind: 'xhr', id, event: 'error', data: { error: 'network unavailable' } });
      return;
    }
    const method = String(options.method || 'GET').toUpperCase();
    const headers = sanitizeNetRequestHeaders(options.headers, options.url);
    const data = typeof options.data === 'string' ? options.data : null;
    if (data && !Object.keys(headers).some(key => key.toLowerCase() === 'content-length')) {
      headers['Content-Length'] = String(Buffer.byteLength(data));
    }
    let request;
    try {
      request = net.request({
        method,
        url: String(options.url),
        headers,
        session: currentSession(),
        useSessionCookies: options.omitCookies !== true,
        redirect: options.redirect === 'manual' || options.redirect === 'error' ? options.redirect : 'follow',
      });
    } catch (error) {
      emitGmEvent({ kind: 'xhr', id, event: 'error', data: { error: String(error?.message || error) } });
      return;
    }
    const entry = { id, request, timer: null, settled: false, responseType: String(options.responseType || 'text') };
    xhrRequests.set(id, entry);
    emitGmEvent({ kind: 'xhr', id, event: 'loadstart', data: { finalUrl: String(options.url) } });

    const cleanup = () => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      xhrRequests.delete(id);
    };
    const finishFailure = (event, data) => {
      if (entry.settled) return;
      entry.settled = true;
      cleanup();
      try { request.abort(); } catch (_) {}
      emitGmEvent({ kind: 'xhr', id, event, data });
    };
    const timeoutMs = Math.max(0, Number(options.timeout) || 0);
    if (timeoutMs > 0) {
      entry.timer = setTimeout(() => {
        finishFailure('timeout', { error: 'timeout', finalUrl: String(options.url) });
      }, timeoutMs);
      entry.timer.unref?.();
    }
    request.on('error', error => {
      finishFailure('error', { error: String(error?.message || error || 'network error'), finalUrl: String(options.url) });
    });
    request.on('abort', () => {
      finishFailure('abort', { error: 'aborted', finalUrl: String(options.url) });
    });
    request.on('response', response => {
      const status = Number(response.statusCode) || 0;
      const statusText = String(response.statusMessage || '');
      const responseHeaders = rawHeadersToString(response.rawHeaders, response.headers);
      const contentType = headerFirst(response.headers, 'content-type');
      const declaredTotal = Number(headerFirst(response.headers, 'content-length')) || 0;
      const chunks = [];
      let loaded = 0;
      response.on('data', chunk => {
        if (entry.settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        loaded += buffer.length;
        if (loaded > MAX_XHR_BYTES) {
          finishFailure('error', { error: 'response too large', status, finalUrl: String(options.url) });
          return;
        }
        chunks.push(buffer);
        emitGmEvent({
          kind: 'xhr', id, event: 'progress',
          data: { loaded, total: declaredTotal, lengthComputable: declaredTotal > 0, status, finalUrl: String(options.url) },
        });
      });
      response.on('error', error => {
        finishFailure('error', { error: String(error?.message || error || 'response error'), status, finalUrl: String(options.url) });
      });
      response.on('end', () => {
        if (entry.settled) return;
        entry.settled = true;
        cleanup();
        const body = Buffer.concat(chunks);
        emitGmEvent({
          kind: 'xhr', id, event: 'load',
          data: {
            status,
            statusText,
            finalUrl: String(options.url),
            responseHeaders,
            contentType,
            responseText: body.toString('utf8'),
            responseBase64: body.toString('base64'),
            loaded: body.length,
            total: declaredTotal || body.length,
            lengthComputable: declaredTotal > 0,
          },
        });
      });
    });
    if (data) {
      try { request.write(data); } catch (error) {
        finishFailure('error', { error: String(error?.message || error), finalUrl: String(options.url) });
        return;
      }
    }
    try { request.end(); } catch (error) {
      finishFailure('error', { error: String(error?.message || error), finalUrl: String(options.url) });
    }
  }

  function handleXhrAbort(payload) {
    const id = String(payload?.id || '');
    const entry = xhrRequests.get(id);
    if (!entry || entry.settled) return;
    entry.settled = true;
    if (entry.timer) clearTimeout(entry.timer);
    xhrRequests.delete(id);
    emitGmEvent({ kind: 'xhr', id, event: 'abort', data: { error: 'aborted' } });
    try { entry.request.abort(); } catch (_) {}
  }

  function uniqueDownloadPath(directory, fileName) {
    let candidate = pathImpl.join(directory, fileName);
    if (!fsImpl.existsSync(candidate)) return candidate;
    const ext = pathImpl.extname(fileName);
    const base = ext ? fileName.slice(0, -ext.length) : fileName;
    for (let index = 1; index < 1000; index += 1) {
      candidate = pathImpl.join(directory, `${base} (${index})${ext}`);
      if (!fsImpl.existsSync(candidate)) return candidate;
    }
    return pathImpl.join(directory, `${base} (${Date.now()})${ext}`);
  }

  function handleDownloadStart(payload) {
    const id = String(payload?.id || '');
    const options = payload?.options;
    if (!id || !options || typeof options !== 'object') return false;
    return startDownload(id, options);
  }

  function startDownload(id, options) {
    if (!id || !options || typeof options !== 'object') return false;
    if (!isHttpUrl(options.url)) {
      emitGmEvent({ kind: 'download', id, event: 'error', data: { error: 'unsupported url' } });
      return false;
    }
    if (!net || !currentSession()) {
      emitGmEvent({ kind: 'download', id, event: 'error', data: { error: 'network unavailable' } });
      return false;
    }
    let directory;
    try {
      directory = getDouyinDownloadDir();
      fsImpl.mkdirSync(directory, { recursive: true });
    } catch (error) {
      emitGmEvent({ kind: 'download', id, event: 'error', data: { error: String(error?.message || error || 'downloads unavailable') } });
      return false;
    }
    const fileName = sanitizeDownloadName(options.name, options.url);
    const filePath = uniqueDownloadPath(directory, fileName);
    const headers = sanitizeNetRequestHeaders(options.headers, options.url);
    const timeoutMs = Math.max(0, Number(options.timeout) || 0);
    let request;
    try {
      request = net.request({
        method: 'GET',
        url: String(options.url),
        headers,
        session: currentSession(),
        useSessionCookies: options.omitCookies !== true,
        redirect: 'follow',
      });
    } catch (error) {
      emitGmEvent({ kind: 'download', id, event: 'error', data: { error: String(error?.message || error) } });
      return false;
    }
    const job = {
      id, request, stream: null, filePath, fileName: pathImpl.basename(filePath),
      timer: null, settled: false, aborted: false, paused: false, ended: false,
      status: 0, response: null, loaded: 0, total: 0, speed: 0, eta: 0,
      sampleTime: Date.now(), sampleLoaded: 0, pausedChunks: [], pausedBytes: 0,
      createdAt: Date.now(),
      options: {
        url: String(options.url),
        name: String(options.name || ''),
        headers,
        timeout: timeoutMs,
        omitCookies: options.omitCookies === true,
      },
    };
    downloadJobs.set(id, job);
    emitGmEvent({ kind: 'download', id, event: 'loadstart', data: { finalUrl: String(options.url) } });
    emitState();

    const cleanup = () => {
      if (job.timer) clearTimeout(job.timer);
      job.timer = null;
      downloadJobs.delete(id);
    };
    const discardFile = () => {
      try { job.stream?.destroy?.(); } catch (_) {}
      try { fsImpl.unlinkSync(filePath); } catch (_) {}
    };
    const finishFailure = (event, data) => {
      if (job.settled) return;
      job.settled = true;
      cleanup();
      try { job.request.abort(); } catch (_) {}
      discardFile();
      if (event !== 'abort') recordFailedDownload(job, event, data);
      emitGmEvent({ kind: 'download', id, event, data });
      emitState();
    };
    const scheduleTimeout = () => {
      if (!(timeoutMs > 0) || job.settled) return;
      if (job.timer) clearTimeout(job.timer);
      job.timer = setTimeout(() => {
        if (job.settled) return;
        if (job.paused) {
          scheduleTimeout();
          return;
        }
        finishFailure('timeout', { error: 'timeout', finalUrl: String(options.url) });
      }, timeoutMs);
      job.timer.unref?.();
    };
    const updateSpeed = () => {
      const now = Date.now();
      const elapsed = (now - job.sampleTime) / 1000;
      if (elapsed < 0.25) return;
      const delta = job.loaded - job.sampleLoaded;
      job.speed = elapsed > 0 ? Math.max(0, delta / elapsed) : 0;
      job.eta = job.speed > 0 && job.total > job.loaded ? Math.ceil((job.total - job.loaded) / job.speed) : 0;
      job.sampleTime = now;
      job.sampleLoaded = job.loaded;
    };
    const consumeChunk = buffer => {
      if (job.settled) return;
      job.loaded += buffer.length;
      try { job.stream?.write?.(buffer); } catch (_) {}
      updateSpeed();
      emitGmEvent({
        kind: 'download', id, event: 'progress',
        data: { loaded: job.loaded, total: job.total, lengthComputable: job.total > 0, status: job.status, finalUrl: String(options.url) },
      });
    };
    const finalizeDownload = () => {
      if (job.settled) return;
      const finish = () => {
        if (job.settled) return;
        job.settled = true;
        job.speed = 0;
        job.eta = 0;
        cleanup();
        recordCompletedDownload({
          filePath,
          url: String(options.url),
          size: job.loaded,
          completedAt: new Date().toISOString(),
        });
        notifyDownloadCompleted(job.fileName);
        emitGmEvent({
          kind: 'download', id, event: 'load',
          data: { status: job.status, statusText: job.statusText || '', finalUrl: String(options.url), fileName: job.fileName },
        });
        emitState();
      };
      if (typeof job.stream?.end === 'function') job.stream.end(finish);
      else finish();
    };
    job.resumePending = () => {
      const chunks = job.pausedChunks.splice(0);
      job.pausedBytes = 0;
      for (const chunk of chunks) consumeChunk(chunk);
      if (job.ended) finalizeDownload();
    };
    scheduleTimeout();
    request.on('error', error => {
      finishFailure('error', { error: String(error?.message || error || 'network error'), status: job.status, finalUrl: String(options.url) });
    });
    request.on('abort', () => {
      finishFailure('abort', { error: 'aborted', status: job.status, finalUrl: String(options.url) });
    });
    request.on('response', response => {
      job.response = response;
      job.status = Number(response.statusCode) || 0;
      job.statusText = String(response.statusMessage || '');
      const declaredTotal = Number(headerFirst(response.headers, 'content-length')) || 0;
      job.total = declaredTotal > 0 ? declaredTotal : 0;
      if (job.status < 200 || job.status >= 300) {
        finishFailure('error', { error: `HTTP ${job.status}`, status: job.status, statusText: job.statusText, finalUrl: String(options.url) });
        return;
      }
      try {
        job.stream = fsImpl.createWriteStream(filePath);
      } catch (error) {
        finishFailure('error', { error: String(error?.message || error), status: job.status, finalUrl: String(options.url) });
        return;
      }
      job.stream.on?.('error', error => {
        finishFailure('error', { error: String(error?.message || error), status: job.status, finalUrl: String(options.url) });
      });
      if (job.paused) {
        try { response.pause?.(); } catch (_) {}
        try { job.stream.pause?.(); } catch (_) {}
      }
      response.on('data', chunk => {
        if (job.settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (job.paused) {
          job.pausedChunks.push(buffer);
          job.pausedBytes += buffer.length;
          if (job.pausedBytes > 64 * 1024 * 1024) {
            finishFailure('error', { error: '暂停期间缓存过多，已停止下载', status: job.status, finalUrl: String(options.url) });
            return;
          }
          return;
        }
        consumeChunk(buffer);
        scheduleDownloadStateEmit();
      });
      response.on('error', error => {
        finishFailure('error', { error: String(error?.message || error || 'response error'), status: job.status, finalUrl: String(options.url) });
      });
      response.on('end', () => {
        if (job.settled) return;
        job.ended = true;
        if (job.paused) return;
        finalizeDownload();
      });
    });
    try { request.end(); } catch (error) {
      finishFailure('error', { error: String(error?.message || error), finalUrl: String(options.url) });
    }
    return true;
  }

  function notifyDownloadCompleted(fileName) {
    try {
      if (!Notification || typeof Notification !== 'function' || Notification.isSupported?.() === false) return;
      const notification = new Notification({ title: '抖音下载完成', body: fileName, silent: false });
      notification.on?.('click', () => {
        const win = mainWindowGetter();
        if (!win || win.isDestroyed?.()) return;
        try {
          if (win.isMinimized?.()) win.restore?.();
          win.show?.();
          win.focus?.();
        } catch (_) {}
      });
      notification.show?.();
    } catch (_) {}
  }

  function recordFailedDownload(job, event, data) {
    const record = {
      id: `failed-${Date.now()}-${++failedTaskSeq}`,
      name: job.fileName,
      url: job.options.url,
      headers: job.options.headers,
      timeout: job.options.timeout,
      omitCookies: job.options.omitCookies,
      error: String(data?.error || event || 'download failed'),
      httpStatus: Number(data?.status) || Number(job.status) || 0,
      createdAt: job.createdAt || Date.now(),
      failedAt: new Date().toISOString(),
      loaded: job.loaded || 0,
      total: job.total || 0,
    };
    failedDownloads.unshift(record);
    if (failedDownloads.length > 50) failedDownloads.length = 50;
    persistNow();
  }

  function pauseDownload(id) {
    const job = downloadJobs.get(String(id || ''));
    if (!job || job.settled) return { success: false, error: '下载任务不存在' };
    if (job.paused) return { success: true, status: 'paused' };
    job.paused = true;
    job.speed = 0;
    job.eta = 0;
    try { job.response?.pause?.(); } catch (_) {}
    try { job.stream?.pause?.(); } catch (_) {}
    emitState();
    return { success: true, status: 'paused' };
  }

  function resumeDownload(id) {
    const job = downloadJobs.get(String(id || ''));
    if (!job || job.settled) return { success: false, error: '下载任务不存在' };
    if (!job.paused) return { success: true, status: 'downloading' };
    job.paused = false;
    job.sampleTime = Date.now();
    job.sampleLoaded = job.loaded;
    try { job.response?.resume?.(); } catch (_) {}
    try { job.stream?.resume?.(); } catch (_) {}
    job.resumePending?.();
    emitState();
    return { success: true, status: 'downloading' };
  }

  function cancelDownload(id) {
    const key = String(id || '');
    const job = downloadJobs.get(key);
    if (!job || job.settled) return { success: false, error: '下载任务不存在' };
    job.aborted = true;
    job.settled = true;
    if (job.timer) clearTimeout(job.timer);
    cleanupDownloadJob(job);
    try { job.request.abort(); } catch (_) {}
    discardJobFile(job);
    emitGmEvent({ kind: 'download', id: key, event: 'abort', data: { error: 'aborted' } });
    emitState();
    return { success: true };
  }

  function retryFailedDownload(id) {
    const key = String(id || '');
    const index = failedDownloads.findIndex(item => item.id === key);
    if (index < 0) return { success: false, error: '失败任务不存在' };
    const record = failedDownloads[index];
    failedDownloads.splice(index, 1);
    persistNow();
    const newId = `retry-${Date.now()}-${++failedTaskSeq}`;
    const started = startDownload(newId, {
      url: record.url,
      name: record.name,
      headers: record.headers,
      timeout: record.timeout,
      omitCookies: record.omitCookies,
    });
    if (!started) {
      failedDownloads.splice(index, 0, record);
      persistNow();
      emitState();
      return { success: false, error: '重试启动失败' };
    }
    emitState();
    return { success: true, id: newId };
  }

  function dismissFailedDownload(id) {
    const key = String(id || '');
    const index = failedDownloads.findIndex(item => item.id === key);
    if (index < 0) return { success: false, error: '失败任务不存在' };
    failedDownloads.splice(index, 1);
    persistNow();
    emitState();
    return { success: true };
  }

  function cleanupDownloadJob(job) {
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    downloadJobs.delete(job.id);
  }

  function recordCompletedDownload({ filePath, url, size, completedAt }) {
    let actualSize = Number(size) || 0;
    try {
      const stat = fsImpl.statSync(filePath);
      if (stat && Number.isFinite(stat.size)) actualSize = stat.size;
    } catch (_) {}
    const record = {
      id: `douyin-${Date.now()}-${++downloadRecordSeq}`,
      name: pathImpl.basename(filePath),
      path: filePath,
      url: String(url || ''),
      size: actualSize,
      completedAt: String(completedAt || new Date().toISOString()),
    };
    douyinDownloads.unshift(record);
    if (douyinDownloads.length > 200) douyinDownloads.length = 200;
    persistNow();
    emitState();
  }

  function handleDownloadAbort(payload) {
    const id = String(payload?.id || '');
    const job = downloadJobs.get(id);
    if (!job || job.settled) return;
    job.aborted = true;
    job.settled = true;
    cleanupDownloadJob(job);
    try { job.request.abort(); } catch (_) {}
    discardJobFile(job);
    emitGmEvent({ kind: 'download', id, event: 'abort', data: { error: 'aborted' } });
    emitState();
  }

  function discardJobFile(job) {
    try { job.stream?.destroy?.(); } catch (_) {}
    try { fsImpl.unlinkSync(job.filePath); } catch (_) {}
  }

  function handleGmSet(payload) {
    const key = String(payload?.key ?? '');
    if (!key) return;
    const value = sanitizeStoredValue(payload?.value);
    gmValues[key] = value;
    schedulePersist();
    emitGmEvent({ kind: 'gm-change', key, value, remote: false });
  }

  function handleGmDelete(payload) {
    const key = String(payload?.key ?? '');
    if (!key) return;
    if (!Object.hasOwn(gmValues, key)) return;
    delete gmValues[key];
    schedulePersist();
    emitGmEvent({ kind: 'gm-change', key, deleted: true, remote: false });
  }

  function runMenuCommand(id) {
    const key = String(id ?? '');
    if (!menuCommands.has(key)) return false;
    sendToView('douyin-menu-command', key);
    return true;
  }

  function installIpc() {
    if (ipcInstalled) return;
    if (!rawIpcMain || typeof rawIpcMain.on !== 'function') return;
    ipcInstalled = true;
    const register = (channel, handler) => {
      rawIpcMain.on(channel, handler);
      ipcHandlers.push([channel, handler]);
    };
    register('douyin-userscript-bootstrap', event => {
      if (!viewSenderMatches(event)) {
        event.returnValue = { enabled: false, libs: [], script: '', gmInfo: null, values: {}, menuCommands: [] };
        return;
      }
      event.returnValue = buildBootstrap();
    });
    register('douyin-gm-set', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      handleGmSet(payload);
    });
    register('douyin-gm-delete', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      handleGmDelete(payload);
    });
    register('douyin-gm-xhr', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      handleXhrStart(payload);
    });
    register('douyin-gm-xhr-abort', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      handleXhrAbort(payload);
    });
    register('douyin-gm-download', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      handleDownloadStart(payload);
    });
    register('douyin-gm-download-abort', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      handleDownloadAbort(payload);
    });
    register('douyin-gm-menu-register', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      const id = String(payload?.id ?? '');
      const name = String(payload?.name ?? '').trim();
      if (!id) return;
      menuCommands.set(id, name || '脚本菜单');
      emitState();
    });
    register('douyin-gm-menu-unregister', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      const id = String(payload?.id ?? '');
      if (menuCommands.delete(id)) emitState();
    });
    register('douyin-embed-fullscreen', (event, payload) => {
      if (!viewSenderMatches(event)) return;
      const active = payload === true || payload?.active === true;
      if (active) enterEmbeddedFullscreen();
      else leaveEmbeddedFullscreen();
    });
  }

  function removeIpc() {
    if (!ipcInstalled) return;
    ipcInstalled = false;
    if (rawIpcMain && typeof rawIpcMain.removeListener === 'function') {
      for (const [channel, handler] of ipcHandlers.splice(0)) {
        try { rawIpcMain.removeListener(channel, handler); } catch (_) {}
      }
    } else {
      ipcHandlers.length = 0;
    }
  }

  function goBackOrForward(direction) {
    if (!view) return false;
    const wc = view.webContents;
    const history = wc.navigationHistory;
    const target = direction === 'back' ? 'goBack' : 'goForward';
    const can = direction === 'back' ? 'canGoBack' : 'canGoForward';
    if (history && typeof history[can] === 'function') {
      if (!history[can]()) return false;
      history[target]?.();
      return true;
    }
    if (typeof wc[can] === 'function') {
      if (!wc[can]()) return false;
      wc[target]?.();
      return true;
    }
    return false;
  }

  function canGo(direction) {
    if (!view) return false;
    const wc = view.webContents;
    const history = wc.navigationHistory;
    const can = direction === 'back' ? 'canGoBack' : 'canGoForward';
    if (history && typeof history[can] === 'function') return !!history[can]();
    if (typeof wc[can] === 'function') return !!wc[can]();
    return false;
  }

  function loadUrlInView(url) {
    if (!view) return;
    const wc = view.webContents;
    const target = isAllowedDouyinUrl(url) ? url : startUrl;
    currentUrl = target;
    lastError = '';
    loading = true;
    emitState();
    try {
      const result = wc.loadURL?.(target);
      if (result && typeof result.catch === 'function') {
        result.catch(error => {
          if (String(error?.message || '').includes('ERR_ABORTED')) return;
          loading = false;
          ready = false;
          lastError = String(error?.message || error || 'load failed');
          emitState();
        });
      }
    } catch (error) {
      loading = false;
      ready = false;
      lastError = String(error?.message || error || 'load failed');
      emitState();
    }
  }

  function ensureView() {
    if (disposed) return null;
    if (view && !view.webContents?.isDestroyed?.()) return view;
    if (typeof WebContentsView !== 'function') return null;
    const win = mainWindowGetter();
    if (!win || win.isDestroyed?.()) return null;
    const root = win.contentView;
    if (!root || typeof root.addChildView !== 'function') return null;
    installIpc();
    let created;
    try {
      created = new WebContentsView({
        webPreferences: {
          preload: pathImpl.join(__dirname, 'douyin-preload.js'),
          partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
          spellcheck: false,
        },
      });
    } catch (error) {
      console.warn('[DouyinWeb] 创建内嵌视图失败:', error?.message || error);
      return null;
    }
    view = created;
    viewLoaded = false;
    const wc = view.webContents;
    try {
      const ses = wc.session;
      ses?.setPermissionRequestHandler?.((_contents, _permission, callback) => callback(false));
      ses?.setPermissionCheckHandler?.(() => false);
      ses?.setDisplayMediaRequestHandler?.((_request, callback) => callback({}));
    } catch (_) {}
    try {
      wc.setWindowOpenHandler?.(details => {
        const url = String(details?.url || '');
        if (isAllowedDouyinUrl(url) && view && view.webContents === wc) {
          Promise.resolve().then(() => loadUrlInView(url)).catch(() => {});
        } else if (isHttpUrl(url)) {
          Promise.resolve(shell?.openExternal?.(url)).catch(() => {});
        }
        return { action: 'deny' };
      });
    } catch (_) {}
    for (const eventName of ['will-navigate', 'will-redirect']) {
      wc.on?.(eventName, (event, url) => {
        if (!isAllowedDouyinUrl(String(url || ''))) {
          try { event.preventDefault(); } catch (_) {}
        }
      });
    }
    wc.on?.('will-attach-webview', event => {
      try { event.preventDefault(); } catch (_) {}
    });
    wc.on?.('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
      if (isMainFrame === false || isInPlace) return;
      resetPageTransient();
      if (typeof url === 'string' && url) currentUrl = url;
      loading = true;
      ready = false;
      lastError = '';
      emitState();
    });
    wc.on?.('did-start-loading', () => {
      loading = true;
      emitState();
    });
    wc.on?.('did-stop-loading', () => {
      loading = false;
      emitState();
    });
    wc.on?.('did-finish-load', () => {
      loading = false;
      ready = true;
      lastError = '';
      try { currentUrl = wc.getURL?.() || currentUrl; } catch (_) {}
      try { currentTitle = wc.getTitle?.() || currentTitle; } catch (_) {}
      emitState();
    });
    wc.on?.('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame === false || errorCode === -3) return;
      loading = false;
      ready = false;
      lastError = String(errorDescription || validatedURL || 'load failed');
      emitState();
    });
    wc.on?.('did-navigate', (_event, url) => {
      if (typeof url === 'string' && url) currentUrl = url;
      emitState();
    });
    wc.on?.('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame === false) return;
      if (typeof url === 'string' && url) currentUrl = url;
      emitState();
    });
    wc.on?.('page-title-updated', (_event, title) => {
      currentTitle = String(title || '');
      emitState();
    });
    wc.on?.('context-menu', (_event, params) => showContextMenu(params));
    wc.on?.('enter-html-full-screen', () => enterEmbeddedFullscreen());
    wc.on?.('leave-html-full-screen', () => leaveEmbeddedFullscreen());
    wc.on?.('before-input-event', (event, input) => {
      if (!embeddedFullscreen || input?.type !== 'keyDown') return;
      if (input.key === 'Escape') {
        try { event.preventDefault?.(); } catch (_) {}
        leaveEmbeddedFullscreen();
      }
    });
    try {
      root.addChildView(view);
      view.setBounds?.(bounds);
      view.setVisible?.(visible);
    } catch (error) {
      console.warn('[DouyinWeb] 挂载内嵌视图失败:', error?.message || error);
    }
    if (!viewLoaded) {
      viewLoaded = true;
      loadUrlInView(currentUrl || startUrl);
    }
    emitState();
    return view;
  }

  function setBounds(next) {
    const win = mainWindowGetter();
    let zoom = 1;
    try { zoom = Number(win?.webContents?.getZoomFactor?.()) || 1; } catch (_) { zoom = 1; }
    bounds = normalizeBounds(next, zoom);
    if (view && !embeddedFullscreen) {
      try { view.setBounds?.(bounds); } catch (_) {}
    }
    return { success: true, bounds: { ...bounds }, fullscreen: embeddedFullscreen };
  }

  function setVisible(next) {
    const want = next === true;
    if (disposed) return { success: false, visible: false, error: '内嵌网页已关闭' };
    if (want) {
      const created = ensureView();
      if (!created) {
        visible = false;
        emitState();
        return { success: false, visible: false, error: '内嵌网页视图不可用' };
      }
      visible = true;
      if (embeddedFullscreen) applyEmbeddedFullscreenBounds();
      else {
        try { created.setVisible?.(true); } catch (_) {}
      }
    } else {
      if (embeddedFullscreen) leaveEmbeddedFullscreen();
      visible = false;
      if (view) {
        try { view.setVisible?.(false); } catch (_) {}
      }
    }
    emitState();
    return { success: true, visible };
  }

  async function clearData() {
    if (!view) return { success: true };
    const ses = view.webContents.session;
    try {
      await ses?.clearStorageData?.();
      await ses?.clearCache?.();
      await ses?.clearAuthCache?.();
    } catch (error) {
      return { success: false, error: String(error?.message || error || '清除数据失败') };
    }
    try { await deps.onLoginCleared?.(); } catch (_) {}
    resetPageTransient();
    currentUrl = startUrl;
    currentTitle = '';
    lastError = '';
    ready = false;
    if (view.webContents?.reload) {
      try { view.webContents.reload(); } catch (_) {}
    } else {
      loadUrlInView(startUrl);
    }
    emitState();
    return { success: true };
  }

  function fetchRemoteText(url) {
    return new Promise((resolve, reject) => {
      if (!net || typeof net.request !== 'function') {
        reject(new Error('网络不可用'));
        return;
      }
      let settled = false;
      let timer = null;
      let request = null;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        timer = null;
        fn(value);
      };
      try {
        const options = {
          method: 'GET',
          url: String(url),
          redirect: 'follow',
          useSessionCookies: false,
          headers: {
            Accept: 'text/plain, application/javascript, */*',
            'Cache-Control': 'no-cache',
          },
        };
        const session = currentSession();
        if (session) options.session = session;
        request = net.request(options);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error?.message || error)));
        return;
      }
      timer = setTimeout(() => {
        try { request?.abort?.(); } catch (_) {}
        finish(reject, new Error('检查更新超时'));
      }, 25000);
      timer.unref?.();
      request.on('error', error => {
        finish(reject, error instanceof Error ? error : new Error(String(error?.message || error || '网络错误')));
      });
      request.on('abort', () => finish(reject, new Error('请求已中止')));
      request.on('response', response => {
        const status = Number(response.statusCode) || 0;
        if (status < 200 || status >= 300) {
          try { response.resume?.(); } catch (_) {}
          try { request.abort(); } catch (_) {}
          finish(reject, new Error(`HTTP ${status}`));
          return;
        }
        const chunks = [];
        let size = 0;
        response.on('data', chunk => {
          if (settled) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += buffer.length;
          if (size > MAX_SCRIPT_BYTES) {
            try { request.abort(); } catch (_) {}
            finish(reject, new Error('脚本文件过大'));
            return;
          }
          chunks.push(buffer);
        });
        response.on('error', error => {
          finish(reject, error instanceof Error ? error : new Error(String(error?.message || error || '响应错误')));
        });
        response.on('end', () => {
          if (settled) return;
          finish(resolve, Buffer.concat(chunks).toString('utf8'));
        });
      });
      try { request.end(); } catch (error) {
        finish(reject, error instanceof Error ? error : new Error(String(error?.message || error)));
      }
    });
  }

  async function checkScriptUpdate() {
    const currentVersion = getScriptVersion();
    let remote = null;
    let lastError = null;
    let sourceUrl = '';
    for (const url of updateUrls) {
      try {
        const text = await fetchRemoteText(url);
        if (typeof text !== 'string' || text.length > MAX_SCRIPT_BYTES) throw new Error('脚本文件过大');
        const { block, meta } = parseUserScriptMeta(text);
        const name = String(meta.name || '');
        const namespace = String(meta.namespace || '');
        const trusted = name.includes('抖音优化') || namespace.includes('WhiteSevs/TamperMonkeyScript');
        if (!block || !meta.version || !trusted) throw new Error('脚本内容无效');
        remote = { text, meta };
        sourceUrl = url;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!remote) {
      return { success: false, error: String(lastError?.message || lastError || '检查脚本更新失败') };
    }
    const latestVersion = String(remote.meta.version || '');
    if (currentVersion && compareVersions(latestVersion, currentVersion) <= 0) {
      return { success: true, updated: false, currentVersion, latestVersion };
    }
    try {
      fsImpl.mkdirSync(pathImpl.dirname(overrideFile), { recursive: true });
      const temporary = `${overrideFile}.tmp`;
      try {
        fsImpl.writeFileSync(temporary, remote.text, 'utf8');
        fsImpl.renameSync(temporary, overrideFile);
      } catch (error) {
        try { fsImpl.unlinkSync(temporary); } catch (_) {}
        fsImpl.writeFileSync(overrideFile, remote.text, 'utf8');
      }
    } catch (error) {
      return { success: false, error: String(error?.message || error || '保存脚本更新失败') };
    }
    clearUserscriptBundleCache();
    resetPageTransient();
    if (view) {
      ready = false;
      loading = true;
      lastError = '';
      try {
        view.webContents?.reload?.();
      } catch (_) {
        loadUrlInView(currentUrl);
      }
    }
    emitState();
    const nextVersion = getScriptVersion() || latestVersion;
    return {
      success: true,
      updated: true,
      currentVersion,
      latestVersion: nextVersion,
      sourceUrl,
    };
  }

  function showScriptMenu() {
    if (!Menu || typeof Menu.buildFromTemplate !== 'function') {
      return { success: false, error: '脚本菜单不可用' };
    }
    const template = [];
    for (const [id, name] of menuCommands) {
      template.push({ label: name, click: () => { runMenuCommand(id); } });
    }
    if (!template.length) template.push({ label: '暂无脚本菜单', enabled: false });
    try {
      const menu = Menu.buildFromTemplate(template);
      const win = mainWindowGetter();
      const options = {};
      if (win && !win.isDestroyed?.()) options.window = win;
      menu.popup(options);
      return { success: true, count: menuCommands.size };
    } catch (error) {
      return { success: false, error: String(error?.message || error || '打开脚本菜单失败') };
    }
  }

  function resolveDownloadRecordPath(payload) {
    let raw = '';
    let record = null;
    if (typeof payload === 'object' && payload !== null) {
      if (payload.id != null) {
        record = douyinDownloads.find(item => item.id === String(payload.id)) || null;
        raw = record?.path || '';
      } else {
        raw = payload.path;
      }
    } else {
      raw = payload;
    }
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const directory = pathImpl.resolve(getDouyinDownloadDir());
      const resolved = pathImpl.resolve(raw);
      const insideCurrent = resolved === directory || resolved.startsWith(directory + pathImpl.sep);
      const storedMatch = !!record && pathImpl.resolve(record.path) === resolved;
      if (!insideCurrent && !storedMatch) return null;
      return resolved;
    } catch (_) {
      return null;
    }
  }

  function deleteDownloadRecords(ids) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean));
    if (!wanted.size) return { success: false, error: '请先勾选要删除的文件' };
    const removedIds = new Set();
    const failures = [];
    let deletedFiles = 0;
    for (const record of [...douyinDownloads]) {
      if (!wanted.has(record.id)) continue;
      try {
        const target = pathImpl.resolve(record.path);
        let stat = null;
        try {
          stat = fsImpl.lstatSync(target);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
        if (stat) {
          if (stat.isDirectory()) throw new Error('目标是目录，已跳过');
          fsImpl.unlinkSync(target);
          deletedFiles += 1;
        }
        removedIds.add(record.id);
      } catch (error) {
        failures.push({ id: record.id, name: record.name, error: String(error?.message || error || '删除失败') });
      }
    }
    if (removedIds.size) {
      for (let index = douyinDownloads.length - 1; index >= 0; index -= 1) {
        if (removedIds.has(douyinDownloads[index].id)) douyinDownloads.splice(index, 1);
      }
      persistNow();
      emitState();
    }
    if (failures.length) {
      return {
        success: false,
        error: `${failures.length} 个文件删除失败：${failures[0].error}`,
        deleted: removedIds.size,
        deletedFiles,
        failures,
      };
    }
    return { success: true, deleted: removedIds.size, deletedFiles };
  }

  async function chooseDownloadDirectory() {
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      return { success: false, error: '无法打开文件夹选择器' };
    }
    const win = mainWindowGetter();
    const options = {
      title: '选择抖音视频保存位置',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: getDouyinDownloadDir(),
    };
    let result;
    try {
      result = win && !win.isDestroyed?.() && typeof win === 'object'
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
    } catch (error) {
      return { success: false, error: String(error?.message || error || '选择文件夹失败') };
    }
    if (!result || result.canceled || !Array.isArray(result.filePaths) || !result.filePaths.length) {
      return {
        success: true,
        canceled: true,
        downloadDirectory: getDouyinDownloadDir(),
        customDownloadDirectory: Boolean(downloadDirectoryOverride),
      };
    }
    const selected = String(result.filePaths[0] || '').trim();
    if (!selected) {
      return {
        success: true,
        canceled: true,
        downloadDirectory: getDouyinDownloadDir(),
        customDownloadDirectory: Boolean(downloadDirectoryOverride),
      };
    }
    try {
      const resolved = pathImpl.resolve(selected);
      fsImpl.mkdirSync(resolved, { recursive: true });
      const defaultDir = pathImpl.resolve(getDefaultDouyinDownloadDir());
      downloadDirectoryOverride = resolved === defaultDir ? '' : resolved;
      persistNow();
      emitState();
      return {
        success: true,
        canceled: false,
        downloadDirectory: getDouyinDownloadDir(),
        customDownloadDirectory: Boolean(downloadDirectoryOverride),
      };
    } catch (error) {
      return { success: false, error: String(error?.message || error || '无法保存目录设置') };
    }
  }

  function findDownloadRecord(id) {
    return douyinDownloads.find(item => item.id === String(id ?? '')) || null;
  }

  function renameDownloadRecord(payload) {
    const id = typeof payload === 'object' && payload !== null ? String(payload.id ?? '') : '';
    const requested = typeof payload === 'object' && payload !== null ? String(payload.name ?? '').trim() : '';
    const record = findDownloadRecord(id);
    if (!record) return { success: false, error: '下载记录不存在' };
    if (!requested) return { success: false, error: '请输入新文件名' };
    let name = sanitizeDownloadName(requested.replace(/[\\/]/g, '_'), record.url || record.path);
    const oldPath = pathImpl.resolve(record.path);
    const extension = pathImpl.extname(oldPath);
    if (!pathImpl.extname(name) && extension) name += extension;
    if (name === pathImpl.basename(oldPath)) return { success: true, name: record.name, path: record.path };
    const directory = pathImpl.dirname(oldPath);
    const target = pathImpl.resolve(directory, name);
    if (pathImpl.dirname(target) !== directory) return { success: false, error: '文件名无效' };
    if (!fsImpl.existsSync(oldPath)) return { success: false, error: '文件不存在' };
    if (fsImpl.existsSync(target)) return { success: false, error: '同名文件已存在' };
    try {
      fsImpl.renameSync(oldPath, target);
    } catch (error) {
      return { success: false, error: String(error?.message || error || '重命名失败') };
    }
    record.name = name;
    record.path = target;
    persistNow();
    emitState();
    return { success: true, name, path: target };
  }

  function redownloadDownload(payload) {
    const id = typeof payload === 'object' && payload !== null ? payload.id : payload;
    const record = findDownloadRecord(id);
    if (!record) return { success: false, error: '下载记录不存在' };
    if (!isHttpUrl(record.url)) return { success: false, error: '该记录没有可用的下载地址' };
    const newId = `redownload-${Date.now()}-${++failedTaskSeq}`;
    const started = startDownload(newId, {
      url: record.url,
      name: record.name,
      headers: { Referer: 'https://www.douyin.com/' },
      timeout: 0,
      omitCookies: false,
    });
    if (!started) return { success: false, error: '重新下载启动失败' };
    return { success: true, id: newId };
  }

  function sameFsPath(left, right) {
    const a = pathImpl.resolve(left);
    const b = pathImpl.resolve(right);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  }

  function scanDownloadDirectory() {
    const directory = getDouyinDownloadDir();
    try {
      fsImpl.mkdirSync(directory, { recursive: true });
    } catch (error) {
      return { success: false, error: String(error?.message || error || '无法读取下载目录') };
    }
    let entries;
    try {
      entries = fsImpl.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      return { success: false, error: String(error?.message || error || '无法读取下载目录') };
    }
    let added = 0;
    let updated = 0;
    for (const entry of entries) {
      if (!entry?.isFile?.()) continue;
      if (String(entry.name || '').startsWith('.')) continue;
      const fullPath = pathImpl.join(directory, String(entry.name));
      let stat;
      try { stat = fsImpl.statSync(fullPath); } catch (_) { continue; }
      if (!stat?.isFile?.()) continue;
      const existing = douyinDownloads.find(item => sameFsPath(item.path, fullPath));
      if (existing) {
        const size = Number(stat.size) || 0;
        if (existing.size !== size) {
          existing.size = size;
          updated += 1;
        }
        continue;
      }
      const record = {
        id: `scan-${Date.now()}-${++downloadRecordSeq}`,
        name: String(entry.name),
        path: fullPath,
        url: '',
        size: Number(stat.size) || 0,
        completedAt: new Date(Number(stat.mtimeMs) || Date.now()).toISOString(),
      };
      douyinDownloads.push(record);
      added += 1;
    }
    if (added > 0) {
      douyinDownloads.sort((a, b) => Date.parse(b.completedAt || '') - Date.parse(a.completedAt || ''));
      if (douyinDownloads.length > 200) douyinDownloads.length = 200;
    }
    if (added > 0 || updated > 0) {
      persistNow();
      emitState();
    }
    return { success: true, added, updated, total: douyinDownloads.length };
  }

  function cleanInvalidDownloadRecords() {
    const removed = [];
    for (let index = douyinDownloads.length - 1; index >= 0; index -= 1) {
      const record = douyinDownloads[index];
      let valid = false;
      try {
        const stat = fsImpl.statSync(record.path);
        valid = !!stat?.isFile?.();
      } catch (_) {
        valid = false;
      }
      if (!valid) {
        removed.push(record);
        douyinDownloads.splice(index, 1);
      }
    }
    if (removed.length) {
      persistNow();
      emitState();
    }
    return { success: true, removed: removed.length, total: douyinDownloads.length };
  }

  async function command(action, payload) {
    const name = String(action || '');
    if (disposed) return { success: false, error: '内嵌网页已关闭' };
    if (name === 'choose-download-dir') {
      return chooseDownloadDirectory();
    }
    if (name === 'pause-download') {
      return pauseDownload(typeof payload === 'object' && payload !== null ? payload.id : payload);
    }
    if (name === 'resume-download') {
      return resumeDownload(typeof payload === 'object' && payload !== null ? payload.id : payload);
    }
    if (name === 'cancel-download') {
      return cancelDownload(typeof payload === 'object' && payload !== null ? payload.id : payload);
    }
    if (name === 'retry-download') {
      return retryFailedDownload(typeof payload === 'object' && payload !== null ? payload.id : payload);
    }
    if (name === 'dismiss-failed-download') {
      return dismissFailedDownload(typeof payload === 'object' && payload !== null ? payload.id : payload);
    }
    if (name === 'rename-download') {
      return renameDownloadRecord(payload);
    }
    if (name === 'redownload-download') {
      return redownloadDownload(payload);
    }
    if (name === 'scan-download-dir') {
      return scanDownloadDirectory();
    }
    if (name === 'clean-invalid-downloads') {
      return cleanInvalidDownloadRecords();
    }
    if (name === 'reset-download-dir') {
      downloadDirectoryOverride = '';
      persistNow();
      emitState();
      return {
        success: true,
        downloadDirectory: getDouyinDownloadDir(),
        customDownloadDirectory: false,
      };
    }
    if (name === 'delete-downloads') {
      const ids = typeof payload === 'object' && payload !== null ? payload.ids : payload;
      return deleteDownloadRecords(ids);
    }
    if (name === 'open-download-folder') {
      const directory = getDouyinDownloadDir();
      try {
        fsImpl.mkdirSync(directory, { recursive: true });
      } catch (error) {
        return { success: false, error: String(error?.message || error || '无法创建下载目录') };
      }
      try {
        const failure = typeof shell?.openPath === 'function' ? await shell.openPath(directory) : '';
        if (typeof failure === 'string' && failure) return { success: false, error: failure };
        return { success: true };
      } catch (error) {
        return { success: false, error: String(error?.message || error || '无法打开文件夹') };
      }
    }
    if (name === 'open-download-file') {
      const target = resolveDownloadRecordPath(payload);
      if (!target) return { success: false, error: '文件不在抖音下载目录中' };
      if (!fsImpl.existsSync(target)) return { success: false, error: '文件不存在' };
      try {
        if (typeof shell?.showItemInFolder === 'function') shell.showItemInFolder(target);
        else if (typeof shell?.openPath === 'function') await shell.openPath(target);
        return { success: true };
      } catch (error) {
        return { success: false, error: String(error?.message || error || '无法打开文件') };
      }
    }
    if (name === 'back') {
      return { success: goBackOrForward('back') };
    }
    if (name === 'forward') {
      return { success: goBackOrForward('forward') };
    }
    if (name === 'reload') {
      if (!view) return { success: false, error: '页面尚未打开' };
      try { view.webContents.reload?.(); } catch (error) { return { success: false, error: String(error?.message || error) }; }
      return { success: true };
    }
    if (name === 'home') {
      if (!view) {
        const created = ensureView();
        if (!created) return { success: false, error: '内嵌网页视图不可用' };
      }
      loadUrlInView(startUrl);
      return { success: true };
    }
    if (name === 'check-script') {
      return checkScriptUpdate();
    }
    if (name === 'show-script-menu') {
      return showScriptMenu();
    }
    if (name === 'clear-data') {
      return clearData();
    }
    if (name === 'set-script-enabled') {
      const enabled = payload === true;
      if (scriptEnabled !== enabled) {
        scriptEnabled = enabled;
        persistNow();
        resetPageTransient();
        if (view) {
          ready = false;
          loading = true;
          try { view.webContents.reload?.(); } catch (_) {}
        }
      }
      emitState();
      return { success: true, scriptEnabled };
    }
    if (name === 'menu-command') {
      const id = typeof payload === 'object' && payload !== null ? payload.id : payload;
      const ran = runMenuCommand(id);
      return ran ? { success: true } : { success: false, error: '脚本菜单不存在' };
    }
    if (name === 'clear-userscript-data') {
      for (const key of Object.keys(gmValues)) delete gmValues[key];
      persistNow();
      emitGmEvent({ kind: 'gm-reset', values: {} });
      emitState();
      return { success: true };
    }
    return { success: false, error: '未知操作' };
  }

  function showContextMenu(params) {
    if (!view || !Menu || typeof Menu.buildFromTemplate !== 'function') return;
    const template = [];
    for (const [id, name] of menuCommands) {
      template.push({ label: name, click: () => { runMenuCommand(id); } });
    }
    if (template.length) template.push({ type: 'separator' });
    template.push(
      { label: '后退', enabled: canGo('back'), click: () => { goBackOrForward('back'); } },
      { label: '前进', enabled: canGo('forward'), click: () => { goBackOrForward('forward'); } },
      { label: '刷新', click: () => { try { view?.webContents?.reload?.(); } catch (_) {} } },
      { label: '主页', click: () => { loadUrlInView(startUrl); } },
      { type: 'separator' },
      { label: '检查脚本更新', click: () => { void command('check-script'); } },
      { label: '清除网页数据', click: () => { void clearData(); } },
    );
    try {
      const menu = Menu.buildFromTemplate(template);
      const options = {};
      const win = mainWindowGetter();
      if (win) options.window = win;
      if (Number.isFinite(Number(params?.x))) options.x = Number(params.x);
      if (Number.isFinite(Number(params?.y))) options.y = Number(params.y);
      menu.popup(options);
    } catch (error) {
      console.warn('[DouyinWeb] 右键菜单失败:', error?.message || error);
    }
  }

  function dispose() {
    if (disposed) return;
    if (embeddedFullscreen) {
      embeddedFullscreen = false;
      const win = mainWindowGetter() || attachedWindow;
      if (
        !windowFullscreenWasOn
        && typeof win?.isFullScreen === 'function'
        && win.isFullScreen()
        && typeof win.setFullScreen === 'function'
      ) {
        try { win.setFullScreen(false); } catch (_) {}
      }
    }
    disposed = true;
    if (attachedWindow && typeof attachedWindow.removeListener === 'function') {
      try { attachedWindow.removeListener('closed', onWindowClosed); } catch (_) {}
      try { attachedWindow.removeListener('resize', onWindowResize); } catch (_) {}
      try { attachedWindow.removeListener('leave-full-screen', onWindowLeaveFullScreen); } catch (_) {}
    }
    persistNow();
    abortTransientRequests();
    menuCommands.clear();
    removeIpc();
    const win = mainWindowGetter() || attachedWindow;
    if (view) {
      const closing = view;
      view = null;
      try { win?.contentView?.removeChildView?.(closing); } catch (_) {}
      try { closing.webContents?.close?.(); } catch (_) {}
    }
    visible = false;
    loading = false;
    viewLoaded = false;
  }

  function getView() {
    return view;
  }

  return {
    getState,
    setBounds,
    setVisible,
    command,
    runMenuCommand,
    dispose,
    getView,
    // Internals exposed for offline regression tests only.
    _test: { handleXhrStart, handleXhrAbort, handleDownloadStart, handleDownloadAbort, handleGmSet, handleGmDelete, ensureView, installIpc, checkScriptUpdate, enterEmbeddedFullscreen, leaveEmbeddedFullscreen },
  };
}

module.exports = {
  DOUYIN_PARTITION,
  DOUYIN_START_URL,
  USERSCRIPT_DIR,
  SCRIPT_UPDATE_URLS,
  createDouyinController,
  isAllowedDouyinUrl,
  isHttpUrl,
  parseUserScriptMeta,
  loadUserscriptBundle,
  clearUserscriptBundleCache,
  compareVersions,
  buildGmInfo,
  sanitizeDownloadName,
  normalizeBounds,
  sanitizeNetRequestHeaders,
  headersToString,
  rawHeadersToString,
};
