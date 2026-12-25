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
  setFullscreen(active) {
    ipcRenderer.send('douyin-embed-fullscreen', { active: active === true });
  },
});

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

// 嵌入视图辅助：接管网页全屏/清屏，并优化「抖音优化」设置面板的外观。
function installEmbeddedHelpers() {
  const bridge = globalThis.__hongguoUserscriptBridge;
  const PANEL_STYLE_ID = 'hongguo-douyin-panel-style';
  const PAGE_STYLE_ID = 'hongguo-douyin-embed-style';
  const ROOT_FULLSCREEN_CLASS = 'hongguo-douyin-embedded-fullscreen';
  const ROOT_CLEAR_CLASS = 'hongguo-douyin-clear-screen';
  const ROOT_FALLBACK_CLASS = 'hongguo-douyin-page-fallback';
  let embeddedFullscreen = false;
  let pageFullscreenBefore = false;
  let autoPageFullscreen = false;
  let clearScreenBefore = false;
  let clearSyncTimer = null;

  const PAGE_STYLE = `
html.${ROOT_FULLSCREEN_CLASS},
html.${ROOT_FULLSCREEN_CLASS} body {
  background: #000 !important;
  overflow: hidden !important;
}
html.${ROOT_FULLSCREEN_CLASS} #slidelist {
  width: 100vw !important;
  height: 100vh !important;
}
html.${ROOT_FULLSCREEN_CLASS}.${ROOT_FALLBACK_CLASS} #slidelist {
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483000 !important;
  background: #000 !important;
}
html.${ROOT_FULLSCREEN_CLASS}.${ROOT_FALLBACK_CLASS} [data-e2e="feed-active-video"] {
  position: absolute !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  transform: none !important;
}
html.${ROOT_FULLSCREEN_CLASS}.${ROOT_CLEAR_CLASS} #douyin-header,
html.${ROOT_FULLSCREEN_CLASS}.${ROOT_CLEAR_CLASS} #douyin-right-container > #douyin-header,
html.${ROOT_FULLSCREEN_CLASS}.${ROOT_CLEAR_CLASS} #douyin-sidebar,
html.${ROOT_FULLSCREEN_CLASS}.${ROOT_CLEAR_CLASS} .page-recommend-container,
html.${ROOT_FULLSCREEN_CLASS}.${ROOT_CLEAR_CLASS} [data-e2e="feed-active-video"] .basePlayerContainer > div:has([aria-label*="消息"]) {
  display: none !important;
}
`;

  const PANEL_STYLE = `
:host {
  color-scheme: dark;
}
.pops-anim {
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 24px !important;
  box-sizing: border-box !important;
}
.pops-mask {
  background: rgba(6, 6, 10, 0.56) !important;
  backdrop-filter: blur(8px) saturate(1.1) !important;
}
@keyframes hgPanelIn {
  from { opacity: 0; transform: translateY(10px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.pops:has(.pops-panel-content) {
  position: relative !important;
  inset: auto !important;
  top: auto !important;
  right: auto !important;
  bottom: auto !important;
  left: auto !important;
  display: flex !important;
  flex-direction: column !important;
  width: min(780px, calc(100vw - 48px)) !important;
  height: min(640px, calc(100vh - 64px)) !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border-radius: 20px !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  background: linear-gradient(180deg, rgba(34, 32, 37, 0.97), rgba(21, 20, 24, 0.99)) !important;
  box-shadow: 0 28px 90px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(0, 0, 0, 0.5) !important;
  color: #f5f1ef !important;
  overflow: hidden !important;
  backdrop-filter: blur(28px) saturate(1.25) !important;
  --pops-bg-color: transparent !important;
  --pops-color: #f5f1ef !important;
  --pops-primary-color: #d94b52 !important;
  animation: hgPanelIn 0.2s ease-out both;
}
.pops:has(.pops-panel-content) .pops-panel-title {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  flex: 0 0 auto !important;
  height: 58px !important;
  min-height: 58px !important;
  padding: 0 20px 0 24px !important;
  margin: 0 !important;
  background: linear-gradient(90deg, rgba(217, 75, 82, 0.16), rgba(255, 255, 255, 0.025) 46%, rgba(255, 255, 255, 0.01)) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
  box-sizing: border-box !important;
}
.pops-panel-title-text {
  margin: 0 !important;
  padding: 0 !important;
  font-size: 16px !important;
  font-weight: 650 !important;
  letter-spacing: 0.04em !important;
  color: #fff !important;
  line-height: 1.4 !important;
}
.pops-header-controls {
  display: flex !important;
  align-items: center !important;
  gap: 6px !important;
}
.pops-header-control {
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 34px !important;
  height: 34px !important;
  padding: 0 !important;
  border: 1px solid transparent !important;
  border-radius: 10px !important;
  background: transparent !important;
  color: rgba(255, 255, 255, 0.68) !important;
  cursor: pointer !important;
  transition: background 0.18s ease, color 0.18s ease, border-color 0.18s ease, transform 0.18s ease !important;
}
.pops-header-control:hover {
  background: rgba(255, 255, 255, 0.1) !important;
  border-color: rgba(255, 255, 255, 0.14) !important;
  color: #fff !important;
  transform: rotate(90deg);
}
.pops-panel-content {
  display: flex !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  background: transparent !important;
  color: #f5f1ef !important;
}
.pops-panel-aside {
  display: flex !important;
  flex-direction: column !important;
  flex: 0 0 172px !important;
  width: 172px !important;
  min-width: 172px !important;
  height: auto !important;
  padding: 14px 10px 12px !important;
  margin: 0 !important;
  background: rgba(255, 255, 255, 0.022) !important;
  border-right: 1px solid rgba(255, 255, 255, 0.07) !important;
  box-sizing: border-box !important;
  overflow: hidden !important;
}
.pops-panel-aside-top-container {
  display: flex !important;
  flex-direction: column !important;
  gap: 4px !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  margin: 0 !important;
  padding: 0 2px 0 0 !important;
  list-style: none !important;
  overflow-y: auto !important;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
}
.pops-panel-aside-bottom-container {
  flex: 0 0 auto !important;
  margin: 10px 0 0 !important;
  padding: 10px 0 0 !important;
  border-top: 1px solid rgba(255, 255, 255, 0.07) !important;
  list-style: none !important;
}
.pops-panel-aside-item {
  display: flex !important;
  align-items: center !important;
  width: 100% !important;
  height: auto !important;
  min-height: 34px !important;
  margin: 0 !important;
  padding: 8px 12px !important;
  border: 1px solid transparent !important;
  border-radius: 10px !important;
  background: transparent !important;
  color: rgba(245, 241, 239, 0.7) !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  line-height: 1.35 !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  box-sizing: border-box !important;
  cursor: pointer !important;
  transition: background 0.16s ease, color 0.16s ease, border-color 0.16s ease !important;
}
.pops-panel-aside-item:hover {
  background: rgba(255, 255, 255, 0.065) !important;
  color: #fff !important;
}
.pops-panel-aside-item.pops-is-visited {
  background: linear-gradient(135deg, rgba(217, 75, 82, 0.3), rgba(217, 75, 82, 0.12)) !important;
  border-color: rgba(237, 146, 149, 0.3) !important;
  color: #ffe0e1 !important;
  font-weight: 600 !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;
}
.pops-panel-aside-item#script-version {
  min-height: 28px !important;
  padding: 5px 12px !important;
  color: rgba(245, 241, 239, 0.42) !important;
  font-size: 11px !important;
  font-weight: 400 !important;
  border-color: transparent !important;
  background: transparent !important;
  box-shadow: none !important;
}
.pops-panel-section-wrapper {
  display: flex !important;
  flex: 1 1 auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  background: transparent !important;
}
.pops-panel-container {
  display: flex !important;
  flex-direction: column !important;
  flex: 1 1 auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  width: auto !important;
  height: auto !important;
  margin: 0 !important;
  padding: 0 !important;
  background: transparent !important;
}
.pops-panel-container-header-ul {
  display: flex !important;
  align-items: center !important;
  flex: 0 0 auto !important;
  height: 52px !important;
  min-height: 52px !important;
  margin: 0 !important;
  padding: 0 24px !important;
  list-style: none !important;
  background: rgba(255, 255, 255, 0.015) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
  box-sizing: border-box !important;
}
.pops-panel-container-header-title-text {
  display: flex !important;
  align-items: center !important;
  height: auto !important;
  margin: 0 !important;
  padding: 0 !important;
  background: transparent !important;
  color: #fff !important;
  font-size: 14px !important;
  font-weight: 600 !important;
  letter-spacing: 0.04em !important;
  line-height: 1.4 !important;
}
.pops-panel-container-main-ul {
  display: flex !important;
  flex-direction: column !important;
  gap: 10px !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  margin: 0 !important;
  padding: 14px 18px 20px !important;
  list-style: none !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}
.pops-panel-aside-top-container::-webkit-scrollbar,
.pops-panel-container-main-ul::-webkit-scrollbar,
.pops-panel-textarea::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
.pops-panel-aside-top-container::-webkit-scrollbar-thumb,
.pops-panel-container-main-ul::-webkit-scrollbar-thumb,
.pops-panel-textarea::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.2);
  background-clip: content-box;
}
.pops-panel-forms-container-item {
  flex: 0 0 auto !important;
  margin: 0 !important;
  padding: 6px !important;
  border: 1px solid rgba(255, 255, 255, 0.075) !important;
  border-radius: 14px !important;
  background: rgba(255, 255, 255, 0.032) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.035) !important;
  list-style: none !important;
  overflow: hidden !important;
  transition: background 0.16s ease, border-color 0.16s ease !important;
}
.pops-panel-forms-container-item:hover {
  background: rgba(255, 255, 255, 0.045) !important;
  border-color: rgba(255, 255, 255, 0.12) !important;
}
.pops-panel-forms-container-item-header-text {
  padding: 0 8px !important;
  margin: 0 !important;
  color: rgba(255, 255, 255, 0.5) !important;
  font-size: 11px !important;
}
.pops-panel-forms-container-item-formlist {
  display: flex !important;
  flex-direction: column !important;
  gap: 2px !important;
  margin: 0 !important;
  padding: 0 !important;
  background: transparent !important;
  list-style: none !important;
}
.pops-panel-forms-container-item-formlist > li {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 14px !important;
  min-height: 42px !important;
  margin: 0 !important;
  padding: 9px 12px !important;
  border: 0 !important;
  border-bottom: 0 !important;
  border-radius: 10px !important;
  background: transparent !important;
  box-shadow: none !important;
  box-sizing: border-box !important;
  transition: background 0.15s ease !important;
}
.pops-panel-forms-container-item-formlist > li:hover {
  background: rgba(255, 255, 255, 0.055) !important;
}
.pops-panel-deepMenu-nav-item {
  cursor: pointer !important;
}
.pops-panel-item-left-text {
  display: flex !important;
  flex-direction: column !important;
  gap: 3px !important;
  flex: 1 1 auto !important;
  min-width: 0 !important;
  height: auto !important;
}
.pops-panel-item-left-main-text {
  margin: 0 !important;
  padding: 0 !important;
  color: #f5f1ef !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  line-height: 1.45 !important;
  overflow-wrap: anywhere !important;
}
.pops-panel-item-left-desc-text {
  margin: 0 !important;
  padding: 0 !important;
  color: rgba(245, 241, 239, 0.48) !important;
  font-size: 11px !important;
  line-height: 1.45 !important;
  overflow-wrap: anywhere !important;
}
.pops-panel-item-right,
.pops-panel-item-right-text,
.pops-panel-item-right-main-text {
  flex: 0 0 auto !important;
  color: rgba(245, 241, 239, 0.72) !important;
  font-size: 12px !important;
}
.pops-panel-deepMenu {
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  flex: 0 0 auto !important;
  width: 26px !important;
  height: 26px !important;
  border-radius: 8px !important;
  color: rgba(255, 255, 255, 0.42) !important;
  transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease !important;
}
.pops-panel-deepMenu-nav-item:hover .pops-panel-deepMenu {
  background: rgba(255, 255, 255, 0.09) !important;
  color: #fff !important;
  transform: translateX(1px);
}
.pops-panel-deepMenu-arrowRight-icon {
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  color: inherit !important;
}
.pops-panel-button {
  flex: 0 0 auto !important;
  padding: 0 !important;
  margin: 0 !important;
  background: transparent !important;
  border: 0 !important;
}
.pops-panel-button_inner {
  height: 30px !important;
  min-height: 30px !important;
  padding: 0 14px !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 9px !important;
  background: linear-gradient(135deg, #dc5158, #b83640) !important;
  color: #fff !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  line-height: 1 !important;
  cursor: pointer !important;
  box-shadow: 0 4px 14px rgba(200, 56, 61, 0.32) !important;
  transition: filter 0.16s ease, transform 0.16s ease !important;
}
.pops-panel-button_inner:hover {
  filter: brightness(1.1) !important;
  transform: translateY(-1px);
}
.pops-panel-button_inner:active {
  transform: translateY(0);
}
.pops-panel-input,
.pops-panel-input_inner,
.pops-panel-select,
.pops-panel-textarea {
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 9px !important;
  background: rgba(255, 255, 255, 0.06) !important;
  color: #f5f1ef !important;
  box-shadow: none !important;
  outline: none !important;
}
.pops-panel-input_inner:focus,
.pops-panel-select:focus,
.pops-panel-textarea:focus {
  border-color: rgba(237, 146, 149, 0.55) !important;
  box-shadow: 0 0 0 3px rgba(217, 75, 82, 0.16) !important;
}
input,
select,
textarea {
  color: #f5f1ef !important;
  background-color: transparent !important;
  caret-color: #ed9295 !important;
}
select option {
  background: #2a282c !important;
  color: #f5f1ef !important;
}
.pops-panel-switch__core {
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  background: rgba(255, 255, 255, 0.16) !important;
  box-shadow: none !important;
  transition: background 0.18s ease, border-color 0.18s ease !important;
}
.pops-panel-switch__action {
  background: #fff !important;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.38) !important;
}
.pops-panel-switch-is-checked .pops-panel-switch__core {
  border-color: rgba(237, 146, 149, 0.55) !important;
  background: linear-gradient(135deg, #dc5158, #b83640) !important;
  box-shadow: 0 2px 10px rgba(200, 56, 61, 0.32) !important;
}
.pops-panel-forms-fold {
  margin: 0 !important;
  border-radius: 12px !important;
  border: 1px solid rgba(255, 255, 255, 0.07) !important;
  background: rgba(255, 255, 255, 0.025) !important;
  overflow: hidden !important;
}
.pops-panel-forms-fold-container {
  padding: 10px 12px !important;
  border-radius: 10px !important;
  color: #f5f1ef !important;
  transition: background 0.15s ease !important;
}
.pops-panel-forms-fold-container:hover {
  background: rgba(255, 255, 255, 0.055) !important;
}
.pops-panel-deepMenu-nav-item,
.pops-panel-forms-fold-container,
.pops-panel-button_inner,
.pops-header-control,
.pops-panel-switch {
  -webkit-tap-highlight-color: transparent;
}
@media (max-width: 640px) {
  .pops-anim {
    padding: 8px !important;
  }
  .pops:has(.pops-panel-content) {
    width: calc(100vw - 16px) !important;
    height: calc(100vh - 16px) !important;
    border-radius: 16px !important;
  }
  .pops-panel-aside {
    flex-basis: 128px !important;
    width: 128px !important;
    min-width: 128px !important;
    padding: 10px 8px !important;
  }
  .pops-panel-aside-item {
    padding: 7px 9px !important;
    font-size: 12px !important;
  }
  .pops-panel-container-header-ul {
    padding: 0 16px !important;
  }
  .pops-panel-container-main-ul {
    padding: 10px 12px 14px !important;
  }
  .pops-panel-forms-container-item-formlist > li {
    padding: 8px 9px !important;
  }
}
`;

  function ensurePageStyle() {
    if (document.getElementById(PAGE_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PAGE_STYLE_ID;
    style.textContent = PAGE_STYLE;
    (document.head || document.documentElement).appendChild(style);
  }

  function ensurePanelStyle(shadowRoot) {
    if (!shadowRoot) return;
    if (shadowRoot.querySelector?.('#' + PANEL_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PANEL_STYLE_ID;
    style.textContent = PANEL_STYLE;
    shadowRoot.appendChild(style);
  }

  function scanPopsHosts(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.classList?.contains('pops-shadow-container') && node.shadowRoot) ensurePanelStyle(node.shadowRoot);
    if (node.shadowRoot) {
      if (node.shadowRoot.querySelector?.('.pops')) ensurePanelStyle(node.shadowRoot);
      scanPopsHosts(node.shadowRoot);
    }
    for (const host of node.querySelectorAll?.('.pops-shadow-container') || []) {
      if (host.shadowRoot) ensurePanelStyle(host.shadowRoot);
    }
  }

  function installPanelStyleObserver() {
    try {
      const originalAttachShadow = Element.prototype.attachShadow;
      if (typeof originalAttachShadow === 'function' && !originalAttachShadow.__hongguoPatched) {
        const patched = function attachShadow(init) {
          const root = originalAttachShadow.call(this, init);
          try {
            const host = this;
            if (host.classList?.contains('pops-shadow-container') || root.querySelector?.('.pops')) {
              ensurePanelStyle(root);
            }
            setTimeout(() => {
              try {
                if (host.classList?.contains('pops-shadow-container') || root.querySelector?.('.pops')) ensurePanelStyle(root);
              } catch (_) {}
            }, 0);
          } catch (_) {}
          return root;
        };
        patched.__hongguoPatched = true;
        try { Element.prototype.attachShadow = patched; } catch (_) {}
      }
    } catch (_) {}
    try {
      const observer = new MutationObserver(mutations => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes || []) {
            if (node.nodeType === 1) scanPopsHosts(node);
          }
        }
      });
      observer.observe(document.documentElement || document, { childList: true, subtree: true });
      scanPopsHosts(document.documentElement || document);
    } catch (_) {}
    setTimeout(() => scanPopsHosts(document.documentElement || document), 500);
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect?.();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  }

  function isPanelOpen() {
    for (const host of document.querySelectorAll('.pops-shadow-container')) {
      if (host.shadowRoot?.querySelector('.pops-anim')) return true;
    }
    return false;
  }

  function isEditableTarget(target) {
    const active = target || document.activeElement;
    const candidates = [
      active,
      document.activeElement,
      document.activeElement?.shadowRoot?.activeElement,
      active?.shadowRoot?.activeElement,
    ];
    for (const el of candidates) {
      if (!el || el === document.body || el === document.documentElement) continue;
      if (el.closest?.('.pops, .pops-shadow-container')) return true;
      const tag = String(el.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      if (el.isContentEditable || el.closest?.('[contenteditable="true"], [contenteditable=""]')) return true;
    }
    return false;
  }

  function findClearSwitch() {
    const switches = [...document.querySelectorAll('.xgplayer-immersive-switch-setting')];
    return switches.find(isVisible)
      || document.querySelector('[data-e2e="feed-active-video"] .xgplayer-immersive-switch-setting')
      || switches[0]
      || null;
  }

  function clearScreenActive() {
    const scope = document.querySelector('[data-e2e="feed-active-video"]') || document;
    const positionBox = [...scope.querySelectorAll('.positionBox')].find(isVisible)
      || scope.querySelector('.positionBox')
      || null;
    const info = scope.querySelector('#video-info-wrap') || document.querySelector('#video-info-wrap');
    const isHidden = el => {
      if (!el) return false;
      try {
        const style = getComputedStyle(el);
        return style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0;
      } catch (_) {
        return false;
      }
    };
    return isHidden(positionBox) || isHidden(info);
  }

  function syncClearClass() {
    try {
      document.documentElement.classList.toggle(ROOT_CLEAR_CLASS, embeddedFullscreen && clearScreenActive());
    } catch (_) {}
  }

  function setClearScreen(targetOn) {
    const current = clearScreenActive();
    if (current === targetOn) return true;
    const switchEl = findClearSwitch();
    const clickable = switchEl?.querySelector('button.xg-switch, .xg-switch, .xgplayer-icon') || switchEl;
    if (clickable && typeof clickable.click === 'function') {
      clickable.click();
      setTimeout(syncClearClass, 80);
      setTimeout(syncClearClass, 260);
      return true;
    }
    dispatchSyntheticKey('KeyJ', 'J');
    setTimeout(syncClearClass, 80);
    setTimeout(syncClearClass, 260);
    return true;
  }

  function dispatchSyntheticKey(code, key) {
    try {
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        code,
        key,
      });
      (document.body || document.documentElement).dispatchEvent(event);
    } catch (_) {}
  }

  function hasPageFullscreen() {
    return !!document.querySelector('#slidelist[class*="isCssFullScreen"], [class*="isCssFullScreen"]');
  }

  function clickPageFullscreenControl() {
    const selectors = [
      'xg-icon[data-e2e="xgplayer-page-full-screen"]',
      'dy-icon.douyin-player-page-full-screen',
      '.xgplayer-page-full-screen',
      '.douyin-player-page-full-screen',
    ];
    for (const selector of selectors) {
      const target = [...document.querySelectorAll(selector)].find(isVisible);
      if (!target) continue;
      const clickable = target.querySelector('.xgplayer-icon, .douyin-player-icon, button') || target;
      if (typeof clickable.click === 'function') {
        clickable.click();
        return true;
      }
    }
    return false;
  }

  function ensurePageFullscreen() {
    if (hasPageFullscreen()) return;
    if (!clickPageFullscreenControl()) dispatchSyntheticKey('KeyY', 'Y');
    setTimeout(() => {
      if (!embeddedFullscreen) return;
      if (!hasPageFullscreen()) {
        if (!clickPageFullscreenControl()) dispatchSyntheticKey('KeyY', 'Y');
      }
      setTimeout(() => {
        if (!embeddedFullscreen) return;
        document.documentElement.classList.toggle(ROOT_FALLBACK_CLASS, !hasPageFullscreen());
      }, 240);
    }, 180);
  }

  function exitAutoPageFullscreen() {
    if (!autoPageFullscreen) return;
    autoPageFullscreen = false;
    if (!hasPageFullscreen()) return;
    if (!clickPageFullscreenControl()) dispatchSyntheticKey('KeyY', 'Y');
  }

  function findFullscreenControl(target) {
    if (!(target instanceof Element)) return null;
    const direct = target.closest('.xgplayer-fullscreen, dy-icon.douyin-player-fullscreen, .douyin-player-fullscreen');
    if (direct) return direct;
    const liveArea = target.closest('[id^="living_player_container"] .douyin-player-controls-right');
    if (liveArea) {
      const svg = target.closest('svg');
      const path = svg?.querySelector('path[d]');
      const d = path?.getAttribute('d') || '';
      if (d.startsWith('M9.5 8a2 2 0 0 0-2 2v12') || d.startsWith('M7.5 10a2 2 0 0 1 2-2h13')) return svg;
    }
    return null;
  }

  function startClearSync() {
    if (clearSyncTimer) return;
    syncClearClass();
    clearSyncTimer = setInterval(() => {
      if (!embeddedFullscreen) { stopClearSync(); return; }
      syncClearClass();
    }, 350);
  }

  function stopClearSync() {
    if (clearSyncTimer) clearInterval(clearSyncTimer);
    clearSyncTimer = null;
  }

  function enterFromPage() {
    if (embeddedFullscreen) return;
    embeddedFullscreen = true;
    try { document.documentElement.classList.add(ROOT_FULLSCREEN_CLASS); } catch (_) {}
    pageFullscreenBefore = hasPageFullscreen();
    autoPageFullscreen = !pageFullscreenBefore;
    ensurePageFullscreen();
    clearScreenBefore = clearScreenActive();
    if (!clearScreenBefore) setClearScreen(true);
    startClearSync();
    setTimeout(syncClearClass, 120);
    setTimeout(syncClearClass, 320);
    try { bridge?.setFullscreen?.(true); } catch (_) {}
  }

  function cleanupFromController() {
    if (!embeddedFullscreen) return;
    embeddedFullscreen = false;
    stopClearSync();
    clearFallback();
    try { document.documentElement.classList.remove(ROOT_FULLSCREEN_CLASS, ROOT_CLEAR_CLASS); } catch (_) {}
    exitAutoPageFullscreen();
    if (clearScreenBefore !== clearScreenActive()) setClearScreen(clearScreenBefore);
  }

  function clearFallback() {
    try { document.documentElement.classList.remove(ROOT_FALLBACK_CLASS); } catch (_) {}
  }

  function leaveFromPage() {
    if (!embeddedFullscreen) return;
    const restoreClear = clearScreenBefore;
    embeddedFullscreen = false;
    stopClearSync();
    clearFallback();
    try { document.documentElement.classList.remove(ROOT_FULLSCREEN_CLASS, ROOT_CLEAR_CLASS); } catch (_) {}
    exitAutoPageFullscreen();
    if (restoreClear !== clearScreenActive()) setClearScreen(restoreClear);
    try { bridge?.setFullscreen?.(false); } catch (_) {}
  }

  function toggleClearScreenFromPage() {
    const switchEl = findClearSwitch();
    const clickable = switchEl?.querySelector('button.xg-switch, .xg-switch, .xgplayer-icon') || switchEl;
    if (clickable && typeof clickable.click === 'function') clickable.click();
    else dispatchSyntheticKey('KeyJ', 'J');
    setTimeout(syncClearClass, 80);
    setTimeout(syncClearClass, 260);
  }

  function installEvents() {
    ensurePageStyle();
    try {
      bridge?.onEvent?.(message => {
        if (!message || message.kind !== 'embed-fullscreen') return;
        if (message.active === true) {
          if (!embeddedFullscreen) enterFromPage();
        } else {
          cleanupFromController();
        }
      });
    } catch (_) {}
    window.addEventListener('click', event => {
      if (event.defaultPrevented) return;
      const control = findFullscreenControl(event.target);
      if (!control) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (embeddedFullscreen) leaveFromPage();
      else enterFromPage();
    }, true);
    window.addEventListener('keydown', event => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.code === 'KeyH' && !event.shiftKey) {
        if (isEditableTarget(event.target) || isPanelOpen()) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (embeddedFullscreen) leaveFromPage();
        else enterFromPage();
        return;
      }
      if (event.code === 'KeyJ' && !event.shiftKey) {
        if (isEditableTarget(event.target) || isPanelOpen()) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        toggleClearScreenFromPage();
        return;
      }
      if (event.code === 'Escape' && embeddedFullscreen) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        leaveFromPage();
      }
    }, true);
  }

  installEvents();
  installPanelStyleObserver();
}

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

  const helperCode = '(' + installEmbeddedHelpers.toString() + ')();';
  const shimCode = '(' + installUserscriptShim.toString() + ')(' + JSON.stringify(info) + ');';
  const sources = [helperCode, shimCode, ...bootstrap.libs, bootstrap.script];

  (async () => {
    // Electron 的 preload 早于 <html> 根节点创建；DOMUtils.addStyle 在 head 缺失时
    // 会访问 document.documentElement，因此需等根节点出现后再注入。
    await waitForDocumentRoot();
    for (let index = 0; index < sources.length; index++) {
      const source = sources[index];
      if (typeof source !== 'string' || !source) continue;
      try {
        await webFrame.executeJavaScript(source, false);
      } catch (error) {
        console.error('[douyin-userscript] injection failed:', error?.message || error);
      }
    }
  })().catch(error => {
    console.error('[douyin-userscript] injection aborted:', error?.message || error);
  });
} else {
  const helperCode = '(' + installEmbeddedHelpers.toString() + ')();';
  (async () => {
    await waitForDocumentRoot();
    try {
      await webFrame.executeJavaScript(helperCode, false);
    } catch (error) {
      console.error('[douyin-embed] helper injection failed:', error?.message || error);
    }
  })().catch(error => {
    console.error('[douyin-embed] helper injection aborted:', error?.message || error);
  });
}
