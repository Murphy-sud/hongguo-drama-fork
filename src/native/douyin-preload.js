// SPDX-License-Identifier: GPL-3.0-only
// 抖音网页内嵌视图专用 preload（运行于隔离沙箱）。
// 通过 contextBridge 暴露 GM 桥接，并在主世界注入依赖库与「抖音优化」油猴脚本。
'use strict';

const { contextBridge, ipcRenderer, webFrame } = require('electron');

const pageListeners = new Set();

function emitToPage(message) {
  for (const listener of [...pageListeners]) {
    try {
      listener(message);
    } catch (error) {
      console.error('[douyin-userscript] event listener failed:', error?.message || error);
    }
  }
}

ipcRenderer.on('douyin-gm-event', (_event, message) => {
  if (message && typeof message === 'object') emitToPage(message);
});

ipcRenderer.on('douyin-menu-command', (_event, id) => {
  emitToPage({ kind: 'menu-command', id: String(id) });
});

contextBridge.exposeInMainWorld('__hongguoUserscriptBridge', {
  onEvent(callback) {
    if (typeof callback === 'function') pageListeners.add(callback);
  },
  setValue(key, value) {
    ipcRenderer.send('douyin-gm-set', { key: String(key), value });
  },
  deleteValue(key) {
    ipcRenderer.send('douyin-gm-delete', { key: String(key) });
  },
  xhrStart(id, options) {
    ipcRenderer.send('douyin-gm-xhr', { id: String(id), options });
  },
  xhrAbort(id) {
    ipcRenderer.send('douyin-gm-xhr-abort', { id: String(id) });
  },
  downloadStart(id, options) {
    ipcRenderer.send('douyin-gm-download', { id: String(id), options });
  },
  downloadAbort(id) {
    ipcRenderer.send('douyin-gm-download-abort', { id: String(id) });
  },
  menuRegister(id, name) {
    ipcRenderer.send('douyin-gm-menu-register', { id: String(id), name: String(name) });
  },
  menuUnregister(id) {
    ipcRenderer.send('douyin-gm-menu-unregister', { id: String(id) });
  },
});

let bootstrap = null;
try {
  bootstrap = ipcRenderer.sendSync('douyin-userscript-bootstrap');
} catch (error) {
  console.error('[douyin-userscript] bootstrap failed:', error?.message || error);
  bootstrap = null;
}

const scriptEnabled = !!bootstrap && bootstrap.enabled === true;
if (scriptEnabled && Array.isArray(bootstrap.libs) && typeof bootstrap.script === 'string') {
  const info = {
    gmInfo: bootstrap.gmInfo || null,
    values: bootstrap.values && typeof bootstrap.values === 'object' ? bootstrap.values : {},
    menuCommands: Array.isArray(bootstrap.menuCommands) ? bootstrap.menuCommands : [],
  };

  // 注入到页面主世界：提供 GM API、unsafeWindow，并把 GM 调用转发到隔离世界的桥接。
  function installUserscriptShim(config) {
    const bridge = globalThis.__hongguoUserscriptBridge;
    if (!bridge || typeof bridge.onEvent !== 'function') return;
    try { globalThis.unsafeWindow = globalThis; } catch (_) {}

    const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const values = Object.assign({}, config.values || {});
    const pendingLocal = new Map();
    const valueListeners = new Map();
    const menuCallbacks = new Map();
    const xhrEntries = new Map();
    const downloadEntries = new Map();
    let listenerSeq = 0;
    let menuSeq = 0;
    let xhrSeq = 0;
    let downloadSeq = 0;

    function cloneStringify(value) {
      if (value === undefined) return undefined;
      try { return JSON.parse(JSON.stringify(value)); } catch (_) { return value; }
    }
    function serializableValue(value) {
      if (value === undefined) return null;
      try {
        const text = JSON.stringify(value);
        return text === undefined ? null : JSON.parse(text);
      } catch (_) {
        return String(value);
      }
    }
    function reportCallbackError(error) {
      try { console.error('[douyin-userscript] callback failed:', error); } catch (_) {}
    }
    function callUserCallback(fn, context, args) {
      if (typeof fn !== 'function') return;
      try { fn.apply(context == null ? undefined : context, args); } catch (error) { reportCallbackError(error); }
    }
    function notifyValueChange(key, oldValue, newValue, remote) {
      for (const entry of [...valueListeners.values()]) {
        if (entry.key !== key) continue;
        callUserCallback(entry.fn, undefined, [key, cloneStringify(oldValue), cloneStringify(newValue), !!remote]);
      }
    }

    if (config.gmInfo) globalThis.GM_info = config.gmInfo;

    globalThis.GM_getValue = function GM_getValue(key, defaultValue) {
      const name = String(key);
      if (!hasOwn(values, name)) return defaultValue;
      return cloneStringify(values[name]);
    };
    globalThis.GM_listValues = function GM_listValues() {
      return Object.keys(values);
    };
    globalThis.GM_setValue = function GM_setValue(key, value) {
      const name = String(key);
      if (!pendingLocal.has(name)) {
        pendingLocal.set(name, { had: hasOwn(values, name), oldValue: hasOwn(values, name) ? values[name] : undefined });
      }
      values[name] = serializableValue(value);
      bridge.setValue(name, values[name]);
    };
    globalThis.GM_deleteValue = function GM_deleteValue(key) {
      const name = String(key);
      if (!hasOwn(values, name)) return;
      if (!pendingLocal.has(name)) {
        pendingLocal.set(name, { had: true, oldValue: values[name] });
      }
      delete values[name];
      bridge.deleteValue(name);
    };
    globalThis.GM_setValues = function GM_setValues(data) {
      if (!data || typeof data !== 'object') return;
      for (const key of Object.keys(data)) globalThis.GM_setValue(key, data[key]);
    };
    globalThis.GM_addValueChangeListener = function GM_addValueChangeListener(key, callback) {
      const id = ++listenerSeq;
      valueListeners.set(id, { key: String(key), fn: callback });
      return id;
    };
    globalThis.GM_removeValueChangeListener = function GM_removeValueChangeListener(id) {
      valueListeners.delete(Number(id));
    };
    globalThis.GM_registerMenuCommand = function GM_registerMenuCommand(name, callback, accessKey) {
      const id = 'hg-menu-' + (++menuSeq);
      menuCallbacks.set(id, callback);
      bridge.menuRegister(id, String(name));
      return id;
    };
    globalThis.GM_unregisterMenuCommand = function GM_unregisterMenuCommand(id) {
      const key = String(id);
      menuCallbacks.delete(key);
      bridge.menuUnregister(key);
    };
    globalThis.GM_getResourceText = function GM_getResourceText() {
      return '';
    };

    function normalizeHeaders(headers) {
      if (!headers || typeof headers !== 'object') return null;
      const result = {};
      for (const key of Object.keys(headers)) {
        if (headers[key] === undefined || headers[key] === null) continue;
        result[key] = String(headers[key]);
      }
      return result;
    }
    function basicAuthHeader(user, password) {
      if (!user && !password) return '';
      const text = String(user || '') + ':' + String(password || '');
      try {
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return 'Basic ' + btoa(binary);
      } catch (_) {
        return '';
      }
    }
    function base64ToBytes(base64) {
      const binary = atob(String(base64 || ''));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }

    globalThis.GM_xmlhttpRequest = function GM_xmlhttpRequest(details) {
      const options = details && typeof details === 'object' ? details : {};
      if (!options.url) throw new Error('GM_xmlhttpRequest requires a url');
      const id = 'xhr-' + (++xhrSeq) + '-' + Date.now();
      const headers = normalizeHeaders(options.headers) || {};
      const auth = basicAuthHeader(options.user, options.password);
      if (auth && !Object.keys(headers).some(key => key.toLowerCase() === 'authorization')) {
        headers.Authorization = auth;
      }
      const data = options.data == null
        ? null
        : (typeof options.data === 'string' ? options.data : String(options.data));
      const payload = {
        url: String(options.url),
        method: String(options.method || 'GET').toUpperCase(),
        headers,
        data,
        timeout: Math.max(0, Number(options.timeout) || 0),
        responseType: typeof options.responseType === 'string' ? options.responseType : 'text',
        redirect: typeof options.redirect === 'string' ? options.redirect : 'follow',
        omitCookies: options.anonymous === true || options.cookie === false,
      };
      xhrEntries.set(id, {
        options: payload,
        callbacks: {
          load: options.onload,
          error: options.onerror,
          abort: options.onabort,
          timeout: options.ontimeout,
          progress: options.onprogress,
          readystatechange: options.onreadystatechange,
          loadstart: options.onloadstart,
        },
        context: options.context,
        aborted: false,
      });
      bridge.xhrStart(id, payload);
      return {
        abort() {
          const entry = xhrEntries.get(id);
          if (!entry || entry.aborted) return;
          entry.aborted = true;
          bridge.xhrAbort(id);
        },
      };
    };

    function buildXhrResponse(entry, data, readyState) {
      const responseType = entry.options.responseType;
      const text = typeof data?.responseText === 'string' ? data.responseText : '';
      let response = text;
      if (readyState === 4 && typeof data?.status === 'number') {
        if (responseType === 'json') {
          try { response = text ? JSON.parse(text) : null; } catch (_) { response = undefined; }
        } else if (responseType === 'arraybuffer') {
          try {
            const bytes = base64ToBytes(data.responseBase64);
            response = bytes.buffer;
          } catch (_) { response = new ArrayBuffer(0); }
        } else if (responseType === 'blob') {
          try {
            const bytes = base64ToBytes(data.responseBase64);
            response = new Blob([bytes], { type: data.contentType || 'application/octet-stream' });
          } catch (_) { response = new Blob([]); }
        } else if (responseType === 'document') {
          try {
            const mode = /html/i.test(String(data.contentType || '')) ? 'text/html' : 'application/xml';
            response = new DOMParser().parseFromString(text, mode);
          } catch (_) { response = text; }
        }
      }
      const finalUrl = data?.finalUrl || entry.options.url;
      return {
        readyState,
        status: typeof data?.status === 'number' ? data.status : 0,
        statusText: typeof data?.statusText === 'string' ? data.statusText : '',
        finalUrl,
        responseURL: finalUrl,
        responseHeaders: typeof data?.responseHeaders === 'string' ? data.responseHeaders : '',
        responseText: text,
        response,
        loaded: typeof data?.loaded === 'number' ? data.loaded : text.length,
        total: typeof data?.total === 'number' ? data.total : text.length,
        lengthComputable: data?.lengthComputable === true,
        error: data?.error,
      };
    }

    function handleXhrEvent(message) {
      const entry = xhrEntries.get(String(message.id));
      if (!entry) return;
      const event = String(message.event || '');
      const data = message.data && typeof message.data === 'object' ? message.data : {};
      const callbacks = entry.callbacks;
      if (event === 'loadstart') {
        callUserCallback(callbacks.loadstart, entry.context, [buildXhrResponse(entry, data, 1)]);
        return;
      }
      if (event === 'progress') {
        callUserCallback(callbacks.progress, entry.context, [buildXhrResponse(entry, data, 3)]);
        return;
      }
      if (event === 'readystatechange') {
        callUserCallback(callbacks.readystatechange, entry.context, [buildXhrResponse(entry, data, Number(data.readyState) || 3)]);
        return;
      }
      if (event === 'load') {
        xhrEntries.delete(String(message.id));
        callUserCallback(callbacks.load, entry.context, [buildXhrResponse(entry, data, 4)]);
        return;
      }
      xhrEntries.delete(String(message.id));
      const response = buildXhrResponse(entry, Object.assign({ status: 0 }, data), 4);
      if (event === 'abort') {
        callUserCallback(callbacks.abort, entry.context, [response]);
      } else if (event === 'timeout') {
        callUserCallback(callbacks.timeout, entry.context, [response]);
      } else {
        callUserCallback(callbacks.error, entry.context, [response]);
      }
    }

    globalThis.GM_download = function GM_download(details, name) {
      const options = typeof details === 'string' ? { url: details, name } : (details && typeof details === 'object' ? details : {});
      if (!options.url) throw new Error('GM_download requires a url');
      const id = 'download-' + (++downloadSeq) + '-' + Date.now();
      const payload = {
        url: String(options.url),
        name: options.name != null ? String(options.name) : (name != null ? String(name) : ''),
        headers: normalizeHeaders(options.headers) || {},
        timeout: Math.max(0, Number(options.timeout) || 0),
        omitCookies: options.anonymous === true || options.cookie === false,
      };
      downloadEntries.set(id, {
        options: payload,
        callbacks: {
          load: options.onload,
          error: options.onerror,
          timeout: options.ontimeout,
          progress: options.onprogress,
          loadstart: options.onloadstart,
        },
        context: options.context,
        aborted: false,
      });
      bridge.downloadStart(id, payload);
      return {
        abort() {
          const entry = downloadEntries.get(id);
          if (!entry || entry.aborted) return;
          entry.aborted = true;
          bridge.downloadAbort(id);
        },
      };
    };

    function handleDownloadEvent(message) {
      const id = String(message.id);
      const entry = downloadEntries.get(id);
      if (!entry) return;
      const event = String(message.event || '');
      const data = message.data && typeof message.data === 'object' ? message.data : {};
      const callbacks = entry.callbacks;
      if (event === 'loadstart') {
        callUserCallback(callbacks.loadstart, entry.context, [{
          finalUrl: data.finalUrl || entry.options.url,
        }]);
        return;
      }
      if (event === 'progress') {
        callUserCallback(callbacks.progress, entry.context, [{
          loaded: Number(data.loaded) || 0,
          total: Number(data.total) || 0,
          lengthComputable: data.lengthComputable === true,
          status: Number(data.status) || 0,
          finalUrl: data.finalUrl || entry.options.url,
        }]);
        return;
      }
      downloadEntries.delete(id);
      if (event === 'load') {
        callUserCallback(callbacks.load, entry.context, [{
          status: Number(data.status) || 0,
          statusText: typeof data.statusText === 'string' ? data.statusText : '',
          finalUrl: data.finalUrl || entry.options.url,
          fileName: typeof data.fileName === 'string' ? data.fileName : '',
        }]);
        return;
      }
      const error = { error: data.error || event || 'download failed', status: Number(data.status) || 0, finalUrl: data.finalUrl || entry.options.url };
      if (event === 'timeout') callUserCallback(callbacks.timeout, entry.context, [error]);
      else callUserCallback(callbacks.error, entry.context, [error]);
    }

    bridge.onEvent(function handleBridgeEvent(message) {
      if (!message || typeof message !== 'object') return;
      if (message.kind === 'xhr') {
        handleXhrEvent(message);
      } else if (message.kind === 'download') {
        handleDownloadEvent(message);
      } else if (message.kind === 'gm-change') {
        const key = String(message.key);
        const pending = pendingLocal.get(key);
        pendingLocal.delete(key);
        const currentOld = hasOwn(values, key) ? values[key] : undefined;
        if (message.deleted) {
          delete values[key];
        } else {
          values[key] = message.value;
        }
        const nextValue = hasOwn(values, key) ? values[key] : undefined;
        const oldValue = pending ? (pending.had ? pending.oldValue : undefined) : currentOld;
        notifyValueChange(key, oldValue, nextValue, !pending && message.remote === true);
      } else if (message.kind === 'gm-reset') {
        const next = message.values && typeof message.values === 'object' ? message.values : {};
        const keys = new Set([...Object.keys(values), ...Object.keys(next)]);
        const previous = Object.assign({}, values);
        for (const key of Object.keys(values)) delete values[key];
        for (const key of Object.keys(next)) values[key] = next[key];
        pendingLocal.clear();
        for (const key of keys) {
          notifyValueChange(key, previous[key], hasOwn(next, key) ? next[key] : undefined, true);
        }
      } else if (message.kind === 'menu-command') {
        const callback = menuCallbacks.get(String(message.id));
        if (typeof callback === 'function') callUserCallback(callback, undefined, []);
      }
    });
  }

  // Electron 的 preload 早于 <html> 根节点创建；DOMUtils.addStyle 在 head 缺失时
  // 会访问 document.documentElement，因此用户脚本需等根节点出现后再注入。
  function waitForDocumentRoot() {
    if (typeof document === 'undefined' || !document) return Promise.resolve();
    if (document.documentElement) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      let observer = null;
      let poll = null;
      let timeout = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        try { observer?.disconnect(); } catch (_) {}
        if (poll) clearTimeout(poll);
        if (timeout) clearTimeout(timeout);
        resolve();
      };
      try {
        observer = new MutationObserver(() => {
          if (document.documentElement) finish();
        });
        observer.observe(document, { childList: true, subtree: true });
      } catch (_) {}
      const check = () => {
        if (document.documentElement) { finish(); return; }
        if (!settled) poll = setTimeout(check, 0);
      };
      check();
      timeout = setTimeout(finish, 5000);
    });
  }

  const shimCode = '(' + installUserscriptShim.toString() + ')(' + JSON.stringify(info) + ');';
  const sources = [shimCode, ...bootstrap.libs, bootstrap.script];

  (async () => {
    for (let index = 0; index < sources.length; index++) {
      const source = sources[index];
      if (typeof source !== 'string' || !source) continue;
      if (index === sources.length - 1) await waitForDocumentRoot();
      try {
        await webFrame.executeJavaScript(source, false);
      } catch (error) {
        console.error('[douyin-userscript] injection failed:', error?.message || error);
      }
    }
  })().catch(error => {
    console.error('[douyin-userscript] injection aborted:', error?.message || error);
  });
}
