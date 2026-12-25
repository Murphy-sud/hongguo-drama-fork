// SPDX-License-Identifier: GPL-3.0-only
// 更新中心：GitHub 最新发行版、镜像源测速与多镜像下载（可选本地代理、自定义保存位置）。
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');

const RELEASE_REPO = 'Murphy-sud/hongguo-drama-fork';
const [RELEASE_OWNER, RELEASE_NAME] = RELEASE_REPO.split('/');
const RELEASE_API_LATEST = `https://api.github.com/repos/${RELEASE_REPO}/releases/latest`;
const RELEASE_API_TAGS = `https://api.github.com/repos/${RELEASE_REPO}/releases/tags`;
const RELEASE_PAGE_URL = `https://github.com/${RELEASE_REPO}/releases`;
const RELEASE_LATEST_PAGE = `${RELEASE_PAGE_URL}/latest`;
const REPO_PROBE_URL = `https://github.com/${RELEASE_REPO}/archive/refs/heads/main.zip`;
const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const UPDATE_MIRRORS = Object.freeze([
  Object.freeze({ id: 'github', name: 'GitHub 直连', description: 'GitHub 官方源', prefix: '' }),
  Object.freeze({
    id: 'huaweicloud',
    name: '华为云镜像',
    description: '华为云开源镜像站 GitHub Release',
    templates: [
      'https://mirrors.huaweicloud.com/github-release/${owner}/${repo}/${tag}/${asset}',
      'https://mirrors.huaweicloud.com/github-release/${owner}/${repo}/LatestRelease/${asset}',
    ],
  }),
  Object.freeze({
    id: 'tuna',
    name: '清华大学 TUNA 镜像',
    description: '清华大学开源软件镜像站 GitHub Release',
    templates: [
      'https://mirrors.tuna.tsinghua.edu.cn/github-release/${owner}/${repo}/LatestRelease/${asset}',
    ],
  }),
  Object.freeze({
    id: 'ustc',
    name: '中科大 USTC 镜像',
    description: '中国科学技术大学开源镜像站 GitHub Release',
    templates: [
      'https://mirrors.ustc.edu.cn/github-release/${owner}/${repo}/LatestRelease/${asset}',
    ],
  }),
  Object.freeze({
    id: 'aliyun',
    name: '阿里云镜像',
    description: '阿里云开源镜像站 GitHub Release',
    templates: [
      'https://mirrors.aliyun.com/github-release/${owner}/${repo}/LatestRelease/${asset}',
    ],
  }),
  Object.freeze({ id: 'ghproxy', name: 'ghproxy.net', description: '公共 GitHub 加速镜像', prefix: 'https://ghproxy.net/' }),
  Object.freeze({ id: 'gh-proxy', name: 'gh-proxy.com', description: '公共 GitHub 加速镜像', prefix: 'https://gh-proxy.com/' }),
  Object.freeze({ id: 'ghfast', name: 'ghfast.top', description: '公共 GitHub 加速镜像', prefix: 'https://ghfast.top/' }),
  Object.freeze({ id: 'moeyy', name: 'github.moeyy.xyz', description: '公共 GitHub 加速镜像', prefix: 'https://github.moeyy.xyz/' }),
  Object.freeze({ id: 'ghproxy-cn', name: 'ghproxy.cn', description: '公共 GitHub 加速镜像', prefix: 'https://ghproxy.cn/' }),
]);
const MIRROR_MAP = new Map(UPDATE_MIRRORS.map(item => [item.id, item]));
const SPEED_TEST_BYTES = 256 * 1024;
const SPEED_TEST_TIMEOUT_MS = 9000;
const DOWNLOAD_IDLE_TIMEOUT_MS = 60000;
const MAX_CHECKSUM_BYTES = 256 * 1024;
const MAX_RELEASE_BYTES = 1024 * 1024;
const USER_AGENT = 'Murphy-Drama-Update-Center';

function safeError(message) {
  const error = new Error(String(message || '操作失败'));
  error.userMessage = String(message || '操作失败');
  return error;
}

function isPublicHttpsUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost')) return false;
    if (host === '0.0.0.0' || host === '::1' || host === '[::1]') return false;
    if (/^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function isAllowedGitHubAssetUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    return ALLOWED_GITHUB_HOSTS.has(url.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
}

function getMirror(mirrorId) {
  return MIRROR_MAP.get(String(mirrorId || '').trim()) || null;
}

function buildMirrorUrls(originalUrl, mirrorId, context = {}) {
  const mirror = getMirror(mirrorId);
  if (!mirror) throw safeError('未知的镜像源');
  if (!isAllowedGitHubAssetUrl(originalUrl)) throw safeError('更新文件地址不受信任');
  if (mirror.prefix !== undefined) {
    const target = mirror.prefix ? `${mirror.prefix}${originalUrl}` : originalUrl;
    if (!isPublicHttpsUrl(target)) throw safeError('镜像地址无效');
    return [target];
  }
  const values = {
    owner: RELEASE_OWNER,
    repo: RELEASE_NAME,
    tag: String(context.tag || ''),
    asset: String(context.asset || path.basename(new URL(originalUrl).pathname) || ''),
  };
  const urls = [];
  for (const template of Array.isArray(mirror.templates) ? mirror.templates : []) {
    const target = String(template).replace(/\$\{(\w+)\}/g, (_, key) => encodeURIComponent(String(values[key] || '')));
    if (!isPublicHttpsUrl(target)) continue;
    if (!urls.includes(target)) urls.push(target);
  }
  if (!urls.length) throw safeError('镜像地址无效');
  return urls;
}

function buildMirrorUrl(originalUrl, mirrorId, context = {}) {
  return buildMirrorUrls(originalUrl, mirrorId, context)[0];
}

function assertFileResponse(stream) {
  const contentType = String(stream?.headers?.get?.('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    try { stream?.cancel?.(); } catch (_) {}
    throw safeError('镜像返回了网页而不是更新文件');
  }
}

function sanitizeAssetFileName(value) {
  const base = path.basename(String(value || '').replace(/[\\/]+/g, '/')).replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim();
  if (!base || base === '.' || base === '..') return 'update.exe';
  return base.slice(0, 180);
}

function classifyAsset(name) {
  const value = String(name || '');
  if (!/^(?:SHA256SUMS|WINDOWS-SHA256SUMS)\.txt$/i.test(value)) {
    if (/source|mac|darwin|linux|blockmap|\.ya?ml$/i.test(value)) return '';
  }
  if (/^SHA256SUMS\.txt$/i.test(value) || /^WINDOWS-SHA256SUMS\.txt$/i.test(value)) return 'checksum';
  if (/\.zip$/i.test(value)) {
    if (/-win-x64\.zip$/i.test(value) || /(?:便携版|portable).*\.zip$/i.test(value)) return 'zip';
    return '';
  }
  if (!/\.exe$/i.test(value)) return '';
  if (/(?:setup|installer)/i.test(value)) return 'setup';
  if (/(?:便携版|portable)/i.test(value) || /-win-x64\.exe$/i.test(value)) return 'portable';
  return '';
}

function extractReleaseAssets(assets = []) {
  const usable = [];
  let checksumUrl = '';
  if (!Array.isArray(assets)) return { usable, checksumUrl };
  for (const asset of assets) {
    const name = String(asset?.name || '');
    if (!name || !isAllowedGitHubAssetUrl(asset?.browser_download_url)) continue;
    const kind = classifyAsset(name);
    if (!kind) continue;
    if (kind === 'checksum') {
      if (!checksumUrl) checksumUrl = String(asset.browser_download_url);
      continue;
    }
    if (!['setup', 'portable', 'zip'].includes(kind)) continue;
    if (usable.some(item => item.name === name)) continue;
    const digestMatch = /^sha256:([a-f0-9]{64})$/i.exec(String(asset?.digest || '').trim());
    usable.push({
      name,
      size: Math.max(0, Number(asset.size) || 0),
      kind,
      url: String(asset.browser_download_url),
      checksumUrl: '',
      digest: digestMatch ? digestMatch[1].toLowerCase() : '',
    });
  }
  for (const item of usable) item.checksumUrl = checksumUrl;
  return { usable, checksumUrl };
}

function publicAssetList(assets = []) {
  return assets.map(item => ({ name: item.name, size: item.size, kind: item.kind }));
}

function selectDefaultAsset(assets = [], preferredKind = 'setup') {
  if (!Array.isArray(assets) || !assets.length) return null;
  const order = preferredKind === 'zip'
    ? ['zip', 'portable', 'setup']
    : preferredKind === 'portable'
      ? ['portable', 'setup', 'zip']
      : ['setup', 'portable', 'zip'];
  for (const kind of order) {
    const found = assets.find(item => item.kind === kind);
    if (found) return found;
  }
  return assets[0];
}

function parseSha256ForAsset(text, assetName) {
  const target = path.basename(String(assetName || '')).toLowerCase();
  if (!target) return '';
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line);
    if (!match) continue;
    const candidate = path.basename(match[2].trim().replace(/\\/g, '/')).toLowerCase();
    if (candidate === target) return match[1].toLowerCase();
  }
  return '';
}

function sanitizeReleaseNotes(value) {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, 4000);
}

function normalizeReleaseData(data, currentVersion, { preferredKind = 'setup' } = {}) {
  if (!data || typeof data !== 'object' || !data.tag_name) throw safeError('GitHub 最新发行版信息格式异常');
  const tag = String(data.tag_name);
  const version = tag.replace(/^v/i, '');
  const { usable } = extractReleaseAssets(data.assets);
  if (!usable.length) throw safeError('最新发行版中没有可下载的 Windows x64 文件');
  const defaultAsset = selectDefaultAsset(usable, preferredKind);
  const newer = (() => {
    try {
      const { availableRelease } = require('./app-update');
      return Boolean(availableRelease({ ...data, draft: false, prerelease: false }, currentVersion));
    } catch (_) {
      return false;
    }
  })();
  const pageUrl = `${RELEASE_PAGE_URL}/tag/${encodeURIComponent(tag)}`;
  return {
    tag,
    version,
    isNewer: newer,
    publishedAt: String(data.published_at || ''),
    notes: sanitizeReleaseNotes(data.body),
    pageUrl,
    assets: usable,
    defaultAssetName: defaultAsset?.name || '',
  };
}

function uniqueFilePath(directory, fileName, fsImpl = fs) {
  const safeName = sanitizeAssetFileName(fileName);
  const first = path.join(directory, safeName);
  if (!fsImpl.existsSync(first)) return first;
  const ext = path.extname(safeName);
  const base = ext ? safeName.slice(0, -ext.length) : safeName;
  for (let index = 1; index < 1000; index += 1) {
    const candidate = path.join(directory, `${base} (${index})${ext}`);
    if (!fsImpl.existsSync(candidate)) return candidate;
  }
  throw safeError('下载目录中同名文件过多');
}

function classifyNetworkError(error) {
  const message = String(error?.message || error || '');
  if (typeof error?.userMessage === 'string' && error.userMessage) return error.userMessage;
  if (error?.status) return `HTTP ${error.status}`;
  if (/abort|timeout|timed out/i.test(message)) return '请求超时';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ERR_NAME_NOT_RESOLVED|fetch failed/i.test(message)) return '网络连接失败';
  return message.slice(0, 180) || '操作失败';
}

function publicMirrorList() {
  return UPDATE_MIRRORS.map(item => ({ id: item.id, name: item.name, description: item.description }));
}

function createUpdateCenterService({
  axios,
  app,
  shell,
  dialog,
  getMainWindow,
  getSessionFetch,
  syncDefaultSessionProxy,
  getCurrentSettings,
  saveUpdateDownloadDir,
  sendState,
  currentVersion,
  preferredAssetKind = () => 'setup',
  isPreview = false,
  releaseApiLatest = RELEASE_API_LATEST,
  releaseApiTags = RELEASE_API_TAGS,
  releaseLatestPage = RELEASE_LATEST_PAGE,
  fsImpl = fs,
  testMirrors = UPDATE_MIRRORS,
} = {}) {
  let releaseCache = null;
  let releaseCacheAt = 0;
  let releaseCacheUseProxy = null;
  let downloadState = { status: 'idle', version: null, assetName: '', fileName: '', filePath: '', directory: '', percent: 0, loaded: 0, total: 0, speed: 0, eta: 0, mirrorId: '', mirrorName: '', error: '', sha256Verified: false, startedAt: 0, completedAt: 0 };
  let downloadJob = null;
  let downloadAbort = null;
  let downloadGeneration = 0;

  function defaultDownloadDirectory() {
    try {
      const dir = app?.getPath?.('downloads');
      if (typeof dir === 'string' && dir.trim()) return path.resolve(dir);
    } catch (_) {}
    return path.resolve(os.tmpdir());
  }

  function currentDownloadDirectory() {
    let saved = '';
    try { saved = String(getCurrentSettings?.()?.update_download_dir || '').trim(); } catch (_) { saved = ''; }
    if (saved && !saved.includes('\0') && !/[\r\n]/.test(saved)) {
      try { return path.isAbsolute(saved) ? path.resolve(saved) : path.resolve(saved); } catch (_) {}
    }
    return defaultDownloadDirectory();
  }

  function emitState() {
    try { sendState?.(getDownloadState()); } catch (_) {}
  }

  function getDownloadState() {
    return { ...downloadState };
  }

  function setDownloadState(patch) {
    downloadState = { ...downloadState, ...patch };
    emitState();
  }

  async function sessionFetchFor(useProxy) {
    if (!useProxy) return null;
    const fetchImpl = typeof getSessionFetch === 'function' ? getSessionFetch() : null;
    if (!fetchImpl) return null;
    try { await syncDefaultSessionProxy?.(); } catch (_) {}
    return fetchImpl;
  }

  async function fetchText(url, { useProxy = true, headers = {}, timeoutMs = 15000, maxBytes = MAX_RELEASE_BYTES } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const sessionFetch = await sessionFetchFor(useProxy);
      if (sessionFetch) {
        const res = await sessionFetch(url, { method: 'GET', headers, redirect: 'follow', signal: controller.signal });
        const status = Number(res?.status) || 0;
        if (!res?.ok) {
          try { await res?.body?.cancel?.(); } catch (_) {}
          const error = new Error(`HTTP ${status}`);
          error.status = status;
          throw error;
        }
        const length = Number(res.headers?.get?.('content-length')) || 0;
        if (length > maxBytes) throw safeError('响应内容过大');
        const text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > maxBytes) throw safeError('响应内容过大');
        return { status, text, finalUrl: String(res.url || url) };
      }
      const res = await axios.get(url, {
        timeout: timeoutMs,
        maxRedirects: 5,
        headers,
        proxy: false,
        responseType: 'text',
        transformResponse: [data => data],
        maxContentLength: maxBytes,
        validateStatus: status => status >= 200 && status < 300,
        signal: controller.signal,
      });
      return { status: Number(res.status) || 200, text: typeof res.data === 'string' ? res.data : String(res.data || ''), finalUrl: url };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchTagFromReleasePage(useProxy) {
    const headers = { Accept: 'application/json', 'User-Agent': USER_AGENT };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    timer.unref?.();
    try {
      const sessionFetch = await sessionFetchFor(useProxy);
      if (sessionFetch) {
        const res = await sessionFetch(releaseLatestPage, { method: 'GET', headers, redirect: 'follow', signal: controller.signal });
        if (!res?.ok) {
          try { await res?.body?.cancel?.(); } catch (_) {}
          const error = new Error(`HTTP ${res?.status || 0}`);
          error.status = Number(res?.status) || 0;
          throw error;
        }
        const finalUrl = String(res.url || '');
        try { await res.body?.cancel?.(); } catch (_) {}
        const match = /\/releases\/tag\/(v?\d+\.\d+(?:\.\d+)?)(?:$|[?#])/.exec(finalUrl);
        if (!match) throw Object.assign(safeError('暂无已发布的正式版本'), { code: 'NO_RELEASE' });
        return match[1];
      }
      const res = await axios.get(releaseLatestPage, {
        timeout: 12000,
        maxRedirects: 0,
        headers,
        proxy: false,
        validateStatus: status => status === 200 || status === 302,
        signal: controller.signal,
      });
      if (res.status === 302) {
        const match = /\/releases\/tag\/(v?\d+\.\d+(?:\.\d+)?)(?:$|[?#])/.exec(String(res.headers?.location || ''));
        if (!match) throw Object.assign(safeError('暂无已发布的正式版本'), { code: 'NO_RELEASE' });
        return match[1];
      }
      throw Object.assign(safeError('暂无已发布的正式版本'), { code: 'NO_RELEASE' });
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchLatestReleaseData(useProxy) {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT };
    let apiError = null;
    try {
      const res = await fetchText(releaseApiLatest, { useProxy, headers, timeoutMs: 12000, maxBytes: MAX_RELEASE_BYTES });
      const data = JSON.parse(res.text);
      if (data && typeof data === 'object' && data.tag_name && Array.isArray(data.assets)) return data;
    } catch (error) {
      apiError = error;
    }
    let tag;
    try {
      tag = await fetchTagFromReleasePage(useProxy);
    } catch (fallbackError) {
      if (apiError?.status === 404 || fallbackError?.code === 'NO_RELEASE' || fallbackError?.status === 404) {
        throw Object.assign(safeError('暂无已发布的正式版本'), { code: 'NO_RELEASE' });
      }
      throw fallbackError;
    }
    const tagUrl = `${releaseApiTags}/${encodeURIComponent(tag)}`;
    const res = await fetchText(tagUrl, { useProxy, headers, timeoutMs: 12000, maxBytes: MAX_RELEASE_BYTES });
    const data = JSON.parse(res.text);
    if (!data || typeof data !== 'object' || !data.tag_name || !Array.isArray(data.assets)) {
      throw safeError('GitHub 最新发行版信息格式异常');
    }
    return data;
  }

  async function loadRelease({ useProxy = true, force = false } = {}) {
    if (!force && releaseCache && releaseCacheUseProxy === useProxy && Date.now() - releaseCacheAt < 60000) {
      return releaseCache;
    }
    const data = await fetchLatestReleaseData(useProxy);
    const release = normalizeReleaseData(data, currentVersion, { preferredKind: preferredAssetKind?.() || 'setup' });
    releaseCache = release;
    releaseCacheAt = Date.now();
    releaseCacheUseProxy = useProxy;
    return release;
  }

  function publicRelease(release) {
    if (!release) return null;
    return {
      tag: release.tag,
      version: release.version,
      isNewer: release.isNewer,
      publishedAt: release.publishedAt,
      notes: release.notes,
      pageUrl: release.pageUrl,
      assets: publicAssetList(release.assets),
      defaultAssetName: release.defaultAssetName,
    };
  }

  async function getState({ useProxy = true } = {}) {
    let release = null;
    let error = '';
    let noRelease = false;
    try {
      release = await loadRelease({ useProxy: useProxy !== false, force: true });
    } catch (err) {
      if (err?.code === 'NO_RELEASE') {
        noRelease = true;
        error = '暂无已发布的正式版本';
      } else {
        error = `检查更新失败：${classifyNetworkError(err)}`;
      }
    }
    return {
      success: true,
      currentVersion: String(currentVersion || ''),
      preferredAssetKind: preferredAssetKind?.() || 'setup',
      release: publicRelease(release),
      error,
      noRelease,
      mirrors: publicMirrorList(),
      downloadDirectory: currentDownloadDirectory(),
      defaultDownloadDirectory: defaultDownloadDirectory(),
      downloadState: getDownloadState(),
      preview: Boolean(isPreview),
    };
  }

  async function openStream(url, { headers = {}, useProxy = true, signal, timeoutMs = 30000 } = {}) {
    if (!isPublicHttpsUrl(url)) throw safeError('下载地址不受信任');
    const sessionFetch = await sessionFetchFor(useProxy);
    if (sessionFetch) {
      const connectController = new AbortController();
      const onAbort = () => connectController.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => connectController.abort(), timeoutMs);
      timer.unref?.();
      let res;
      try {
        res = await sessionFetch(url, { method: 'GET', headers, redirect: 'follow', signal: connectController.signal });
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
      if (!res?.ok) {
        try { await res?.body?.cancel?.(); } catch (_) {}
        const error = new Error(`HTTP ${Number(res?.status) || 0}`);
        error.status = Number(res?.status) || 0;
        throw error;
      }
      if (res.url && !isPublicHttpsUrl(res.url)) {
        try { await res.body?.cancel?.(); } catch (_) {}
        throw safeError('下载地址跳转到不受信任域名');
      }
      const reader = res.body?.getReader?.();
      if (!reader) throw safeError('下载响应没有内容');
      const cancelReader = () => {
        try { Promise.resolve(reader.cancel()).catch(() => {}); } catch (_) {}
      };
      if (signal?.aborted) {
        cancelReader();
        throw Object.assign(new Error('下载已取消'), { code: 'ERR_CANCELED' });
      }
      signal?.addEventListener('abort', cancelReader, { once: true });
      async function* iterate() {
        try {
          while (true) {
            if (signal?.aborted) throw Object.assign(new Error('下载已取消'), { code: 'ERR_CANCELED' });
            const { done, value } = await reader.read();
            if (done) break;
            yield Buffer.isBuffer(value) ? value : Buffer.from(value);
          }
        } finally {
          signal?.removeEventListener('abort', cancelReader);
          try { await reader.cancel(); } catch (_) {}
        }
      }
      return {
        status: Number(res.status) || 200,
        headers: { get: name => String(res.headers?.get?.(name) || '') },
        chunks: iterate(),
        cancel: cancelReader,
      };
    }
    const res = await axios.get(url, {
      timeout: timeoutMs,
      maxRedirects: 5,
      headers,
      proxy: false,
      responseType: 'stream',
      signal,
      validateStatus: status => status >= 200 && status < 300,
    });
    const stream = res.data;
    const destroyStream = () => { try { stream.destroy?.(); } catch (_) {} };
    if (signal?.aborted) {
      destroyStream();
      throw Object.assign(new Error('下载已取消'), { code: 'ERR_CANCELED' });
    }
    signal?.addEventListener('abort', destroyStream, { once: true });
    async function* iterate() {
      try {
        for await (const chunk of stream) {
          if (signal?.aborted) throw Object.assign(new Error('下载已取消'), { code: 'ERR_CANCELED' });
          yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        }
      } finally {
        signal?.removeEventListener('abort', destroyStream);
      }
    }
    return {
      status: Number(res.status) || 200,
      headers: {
        get: name => {
          const key = String(name || '').toLowerCase();
          const headersObj = res.headers || {};
          const value = headersObj[key] ?? headersObj[name];
          return String(Array.isArray(value) ? value[0] : (value ?? ''));
        },
      },
      chunks: iterate(),
      cancel: destroyStream,
    };
  }

  async function testMirror(mirror, originalUrl, useProxy, context = {}) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SPEED_TEST_TIMEOUT_MS);
    timer.unref?.();
    let stream = null;
    let lastError = null;
    try {
      const urls = buildMirrorUrls(originalUrl, mirror.id, context);
      for (const url of urls) {
        try {
          stream = await openStream(url, {
            headers: { 'User-Agent': USER_AGENT, Range: `bytes=0-${SPEED_TEST_BYTES - 1}` },
            useProxy,
            signal: controller.signal,
            timeoutMs: SPEED_TEST_TIMEOUT_MS,
          });
          assertFileResponse(stream);
          let bytes = 0;
          for await (const chunk of stream.chunks) {
            bytes += chunk.length;
            if (bytes >= SPEED_TEST_BYTES) break;
          }
          if (!bytes) throw safeError('镜像未返回数据');
          const elapsedMs = Math.max(1, Date.now() - startedAt);
          const speedKbps = Math.max(0, Math.round(bytes / (elapsedMs / 1000) / 1024));
          return { id: mirror.id, name: mirror.name, ok: true, elapsedMs, bytes, speedKbps, status: stream.status, error: '' };
        } catch (error) {
          lastError = error;
          try { stream?.cancel?.(); } catch (_) {}
          stream = null;
        }
      }
      throw lastError || safeError('镜像未返回数据');
    } catch (error) {
      const message = controller.signal.aborted ? '测速超时' : classifyNetworkError(error);
      return { id: mirror.id, name: mirror.name, ok: false, elapsedMs: Math.max(1, Date.now() - startedAt), bytes: 0, speedKbps: 0, status: Number(error?.status) || 0, error: message };
    } finally {
      clearTimeout(timer);
      try { stream?.cancel?.(); } catch (_) {}
    }
  }

  async function speedTest({ assetName = '', useProxy = true } = {}) {
    const proxy = useProxy !== false;
    let release = null;
    let asset = null;
    let probeOnly = false;
    try {
      release = await loadRelease({ useProxy: proxy, force: false });
    } catch (error) {
      if (error?.code === 'NO_RELEASE') {
        probeOnly = true;
      } else {
        return { success: false, error: `检查更新失败：${classifyNetworkError(error)}`, results: [] };
      }
    }
    if (probeOnly) {
      asset = { name: 'repository-probe.zip', url: REPO_PROBE_URL, size: 0 };
    } else {
      asset = release.assets.find(item => item.name === String(assetName || ''))
        || selectDefaultAsset(release.assets, preferredAssetKind?.() || 'setup');
    }
    if (!asset) return { success: false, error: '未找到可下载的 Windows 更新文件', results: [] };
    const context = { tag: release?.tag || '', asset: asset.name };
    const results = await Promise.all((testMirrors || UPDATE_MIRRORS).map(mirror => testMirror(mirror, asset.url, proxy, context)));
    return { success: true, assetName: asset.name, results, probeOnly };
  }

  function downloadFromMirror({ mirror, asset, release, useProxy, partPath, controller, generation, onProgress }) {
    return (async () => {
      const urls = buildMirrorUrls(asset.url, mirror.id, { tag: release?.tag || '', asset: asset.name });
      let stream = null;
      let lastError = null;
      for (const url of urls) {
        try {
          stream = await openStream(url, {
            headers: { 'User-Agent': USER_AGENT },
            useProxy,
            signal: controller.signal,
            timeoutMs: 30000,
          });
          assertFileResponse(stream);
          break;
        } catch (error) {
          lastError = error;
          try { stream?.cancel?.(); } catch (_) {}
          stream = null;
        }
      }
      if (!stream) throw lastError || safeError('镜像未返回更新文件');
      const total = Number(stream.headers.get('content-length')) || Number(asset.size) || 0;
      const writer = fsImpl.createWriteStream(partPath);
      const writerDone = new Promise((resolve, reject) => {
        writer.on('error', reject);
        writer.on('finish', resolve);
      });
      const hash = crypto.createHash('sha256');
      let loaded = 0;
      let sampleTime = Date.now();
      let sampleLoaded = 0;
      let speed = 0;
      let eta = 0;
      let lastEmit = 0;
      let idleTimer = null;
      let idleTimedOut = false;
      const resetIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          idleTimedOut = true;
          controller.abort();
        }, DOWNLOAD_IDLE_TIMEOUT_MS);
        idleTimer.unref?.();
      };
      try {
        resetIdle();
        for await (const chunk of stream.chunks) {
          if (controller.signal.aborted || generation !== downloadGeneration) {
            throw Object.assign(new Error(idleTimedOut ? '下载超时' : '下载已取消'), { code: idleTimedOut ? 'ETIMEDOUT' : 'ERR_CANCELED' });
          }
          resetIdle();
          hash.update(chunk);
          loaded += chunk.length;
          if (!writer.write(chunk)) await once(writer, 'drain');
          const now = Date.now();
          const elapsed = (now - sampleTime) / 1000;
          if (elapsed >= 0.3) {
            speed = Math.max(0, Math.round((loaded - sampleLoaded) / elapsed));
            eta = speed > 0 && total > loaded ? Math.ceil((total - loaded) / speed) : 0;
            sampleTime = now;
            sampleLoaded = loaded;
          }
          if (now - lastEmit >= 120) {
            lastEmit = now;
            onProgress?.({ loaded, total, speed, eta });
          }
        }
        writer.end();
        await writerDone;
        return { bytes: loaded, total: total || loaded, sha256: hash.digest('hex').toLowerCase(), status: stream.status };
      } catch (error) {
        try { writer.destroy(); } catch (_) {}
        writerDone.catch(() => {});
        try { stream?.cancel?.(); } catch (_) {}
        if (idleTimedOut) throw Object.assign(new Error('下载超时'), { code: 'ETIMEDOUT' });
        throw error;
      } finally {
        clearTimeout(idleTimer);
      }
    })();
  }

  async function verifyChecksum(asset, hash, useProxy) {
    let expected = '';
    let checksumWarning = '';
    if (asset.checksumUrl) {
      let checksumText = '';
      try {
        const res = await fetchText(asset.checksumUrl, {
          useProxy,
          headers: { 'User-Agent': USER_AGENT },
          timeoutMs: 12000,
          maxBytes: MAX_CHECKSUM_BYTES,
        });
        checksumText = res.text;
      } catch (_) {
        checksumWarning = '未能获取 SHA-256 校验清单，已跳过校验';
      }
      if (checksumText) expected = parseSha256ForAsset(checksumText, asset.name);
    }
    if (!expected) {
      const digest = String(asset.digest || '').toLowerCase();
      if (/^[a-f0-9]{64}$/.test(digest)) expected = digest;
    }
    if (!expected) {
      return { verified: false, warning: checksumWarning || '发布页未提供 SHA-256 摘要，已跳过校验' };
    }
    if (expected !== hash) throw safeError('更新文件校验失败（SHA-256 不一致），已删除下载文件');
    return { verified: true, warning: '' };
  }

  async function startDownload({ version = '', assetName = '', mirrorIds = [], useProxy = true } = {}) {
    if (downloadJob) return { success: false, error: '已有更新下载任务进行中', state: getDownloadState() };
    const proxy = useProxy !== false;
    const orderedMirrorIds = [];
    for (const id of Array.isArray(mirrorIds) ? mirrorIds : []) {
      const mirror = getMirror(id);
      if (mirror && !orderedMirrorIds.includes(mirror.id)) orderedMirrorIds.push(mirror.id);
    }
    if (!orderedMirrorIds.length) return { success: false, error: '请至少勾选一个镜像源', state: getDownloadState() };
    let release;
    try {
      release = await loadRelease({ useProxy: proxy, force: false });
      if (version && String(version) !== release.version) {
        release = await loadRelease({ useProxy: proxy, force: true });
        if (String(version) !== release.version) return { success: false, error: '最新版本信息已变化，请重新检查更新', state: getDownloadState() };
      }
    } catch (error) {
      return { success: false, error: `检查更新失败：${classifyNetworkError(error)}`, state: getDownloadState() };
    }
    const asset = release.assets.find(item => item.name === String(assetName || ''))
      || selectDefaultAsset(release.assets, preferredAssetKind?.() || 'setup');
    if (!asset) return { success: false, error: '未找到可下载的 Windows 更新文件', state: getDownloadState() };
    const directory = currentDownloadDirectory();
    try {
      fsImpl.mkdirSync(directory, { recursive: true });
      fsImpl.accessSync(directory, fsImpl.constants?.W_OK ?? fs.constants.W_OK);
    } catch (_) {
      return { success: false, error: '下载目录不可写，请重新选择下载位置', state: getDownloadState() };
    }
    let filePath;
    try {
      filePath = uniqueFilePath(directory, asset.name, fsImpl);
    } catch (error) {
      return { success: false, error: classifyNetworkError(error), state: getDownloadState() };
    }
    const controller = new AbortController();
    downloadAbort = controller;
    const requestGeneration = ++downloadGeneration;
    const partPath = `${filePath}.download`;
    try { fsImpl.rmSync(partPath, { force: true }); } catch (_) {}
    setDownloadState({
      status: 'downloading',
      version: release.version,
      assetName: asset.name,
      fileName: path.basename(filePath),
      filePath: '',
      directory,
      percent: 0,
      loaded: 0,
      total: Number(asset.size) || 0,
      speed: 0,
      eta: 0,
      mirrorId: orderedMirrorIds[0],
      mirrorName: getMirror(orderedMirrorIds[0])?.name || '',
      error: '',
      warning: '',
      sha256Verified: false,
      startedAt: Date.now(),
      completedAt: 0,
    });
    downloadJob = (async () => {
      const fallbackErrors = [];
      let succeeded = false;
      try {
        for (const mirrorId of orderedMirrorIds) {
          if (controller.signal.aborted || requestGeneration !== downloadGeneration) break;
          const mirror = getMirror(mirrorId);
          if (!mirror) continue;
          try { fsImpl.rmSync(partPath, { force: true }); } catch (_) {}
          setDownloadState({
            mirrorId: mirror.id,
            mirrorName: mirror.name,
            loaded: 0,
            total: Number(asset.size) || 0,
            percent: 0,
            speed: 0,
            eta: 0,
            error: '',
          });
          try {
            const result = await downloadFromMirror({
              mirror,
              asset,
              release,
              useProxy: proxy,
              partPath,
              controller,
              generation: requestGeneration,
              onProgress: ({ loaded, total, speed, eta }) => {
                if (requestGeneration !== downloadGeneration) return;
                const percent = total > 0 ? Math.max(0, Math.min(99, Math.floor((loaded / total) * 100))) : 0;
                setDownloadState({ loaded, total, percent, speed, eta });
              },
            });
            if (controller.signal.aborted || requestGeneration !== downloadGeneration) {
              throw Object.assign(new Error('下载已取消'), { code: 'ERR_CANCELED' });
            }
            let verification = { verified: false, warning: '' };
            try {
              verification = await verifyChecksum(asset, result.sha256, proxy);
            } catch (error) {
              try { fsImpl.rmSync(partPath, { force: true }); } catch (_) {}
              throw error;
            }
            try { fsImpl.rmSync(filePath, { force: true }); } catch (_) {}
            fsImpl.renameSync(partPath, filePath);
            succeeded = true;
            setDownloadState({
              status: 'completed',
              loaded: result.bytes,
              total: result.total,
              percent: 100,
              speed: 0,
              eta: 0,
              filePath,
              sha256Verified: verification.verified,
              warning: verification.warning || '',
              error: '',
              completedAt: Date.now(),
            });
            return { success: true, state: getDownloadState() };
          } catch (error) {
            try { fsImpl.rmSync(partPath, { force: true }); } catch (_) {}
            if (controller.signal.aborted || requestGeneration !== downloadGeneration || error?.code === 'ERR_CANCELED') {
              setDownloadState({ status: 'cancelled', percent: 0, loaded: 0, speed: 0, eta: 0, error: '下载已取消', filePath: '' });
              return { success: false, error: '下载已取消', state: getDownloadState() };
            }
            fallbackErrors.push(`${mirror.name}：${classifyNetworkError(error)}`);
            continue;
          }
        }
        if (succeeded) return { success: true, state: getDownloadState() };
        if (controller.signal.aborted || requestGeneration !== downloadGeneration) {
          setDownloadState({ status: 'cancelled', percent: 0, loaded: 0, speed: 0, eta: 0, error: '下载已取消', filePath: '' });
          return { success: false, error: '下载已取消', state: getDownloadState() };
        }
        const message = fallbackErrors.length ? `所有已选镜像源均下载失败：${fallbackErrors[0]}` : '下载失败，请重试';
        setDownloadState({ status: 'error', error: message, percent: 0, loaded: 0, speed: 0, eta: 0 });
        return { success: false, error: message, state: getDownloadState() };
      } catch (error) {
        try { fsImpl.rmSync(partPath, { force: true }); } catch (_) {}
        const message = classifyNetworkError(error);
        setDownloadState({ status: 'error', error: message, speed: 0, eta: 0 });
        return { success: false, error: message, state: getDownloadState() };
      } finally {
        if (downloadAbort === controller) downloadAbort = null;
        downloadJob = null;
      }
    })();
    return { success: true, state: getDownloadState() };
  }

  function cancelDownload() {
    if (!downloadJob && downloadState.status !== 'downloading') {
      return { success: false, error: '当前没有正在下载的更新', state: getDownloadState() };
    }
    downloadGeneration++;
    try { downloadAbort?.abort(); } catch (_) {}
    downloadAbort = null;
    setDownloadState({ status: 'cancelled', percent: 0, loaded: 0, speed: 0, eta: 0, error: '下载已取消', filePath: '' });
    return { success: true, state: getDownloadState() };
  }

  async function chooseDirectory() {
    if (!dialog || typeof dialog.showOpenDialog !== 'function') return { success: false, error: '无法打开目录选择器' };
    const win = getMainWindow?.();
    const options = {
      title: '选择更新文件保存位置',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: currentDownloadDirectory(),
    };
    try {
      const result = win && !win.isDestroyed?.() ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (!result || result.canceled || !Array.isArray(result.filePaths) || !result.filePaths.length) {
        return { success: true, canceled: true, downloadDirectory: currentDownloadDirectory(), defaultDownloadDirectory: defaultDownloadDirectory() };
      }
      const selected = String(result.filePaths[0] || '').trim();
      if (!selected || selected.includes('\0') || /[\r\n]/.test(selected)) return { success: false, error: '下载目录无效' };
      const resolved = path.resolve(selected);
      saveUpdateDownloadDir?.(resolved);
      return { success: true, canceled: false, downloadDirectory: currentDownloadDirectory(), defaultDownloadDirectory: defaultDownloadDirectory() };
    } catch (error) {
      return { success: false, error: classifyNetworkError(error) };
    }
  }

  function resetDirectory() {
    saveUpdateDownloadDir?.('');
    return { success: true, downloadDirectory: currentDownloadDirectory(), defaultDownloadDirectory: defaultDownloadDirectory() };
  }

  async function openLocation() {
    const filePath = String(downloadState.filePath || '');
    if (filePath && fsImpl.existsSync(filePath)) {
      try {
        shell?.showItemInFolder?.(filePath);
        return { success: true, filePath };
      } catch (error) {
        return { success: false, error: classifyNetworkError(error) };
      }
    }
    const directory = currentDownloadDirectory();
    if (!fsImpl.existsSync(directory)) return { success: false, error: '下载目录不存在，请重新选择下载位置' };
    try {
      const result = await shell?.openPath?.(directory);
      if (result) return { success: false, error: String(result) };
      return { success: true, directory };
    } catch (error) {
      return { success: false, error: classifyNetworkError(error) };
    }
  }

  async function openFile() {
    const filePath = String(downloadState.filePath || '');
    if (!filePath || !fsImpl.existsSync(filePath)) return { success: false, error: '尚未下载更新文件' };
    try {
      const result = await shell?.openPath?.(filePath);
      if (result) return { success: false, error: String(result) };
      return { success: true, filePath };
    } catch (error) {
      return { success: false, error: classifyNetworkError(error) };
    }
  }

  return {
    getState,
    speedTest,
    startDownload,
    getDownloadState,
    cancelDownload,
    chooseDirectory,
    resetDirectory,
    openLocation,
    openFile,
    waitForDownload: () => downloadJob || Promise.resolve({ success: true, state: getDownloadState() }),
    _test: { defaultDownloadDirectory, currentDownloadDirectory },
  };
}

module.exports = {
  RELEASE_REPO,
  RELEASE_API_LATEST,
  RELEASE_API_TAGS,
  RELEASE_PAGE_URL,
  REPO_PROBE_URL,
  UPDATE_MIRRORS,
  SPEED_TEST_BYTES,
  classifyAsset,
  extractReleaseAssets,
  selectDefaultAsset,
  parseSha256ForAsset,
  normalizeReleaseData,
  buildMirrorUrl,
  buildMirrorUrls,
  uniqueFilePath,
  createUpdateCenterService,
};
