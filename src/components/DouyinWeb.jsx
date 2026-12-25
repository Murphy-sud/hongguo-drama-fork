import React, { useCallback, useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import { RefreshCw, Trash2, Home, Globe, Play, Settings, Shield, Download, Folder } from './icons';
import './DouyinWeb.css';

const DEFAULT_STATE = {
  available: true,
  visible: false,
  bounds: { x: 0, y: 0, width: 0, height: 0 },
  url: '',
  title: '',
  loading: false,
  ready: false,
  error: '',
  scriptEnabled: true,
  scriptVersion: '',
  menuCommands: [],
  canGoBack: false,
  canGoForward: false,
  downloadDirectory: '',
  downloads: [],
};

function formatDownloadSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDownloadTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return date.toLocaleString();
  } catch (_) {
    return date.toISOString();
  }
}

function BackIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}
function ForwardIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export default function DouyinWeb({ active = false }) {
  useLanguage();
  const viewportRef = useRef(null);
  const [state, setState] = useState(DEFAULT_STATE);
  const [tab, setTab] = useState('web');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const downloads = Array.isArray(state.downloads) ? state.downloads : [];

  useEffect(() => {
    const valid = new Set(downloads.map(item => String(item.id)));
    setSelectedIds(prev => {
      const next = new Set([...prev].filter(id => valid.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [state.downloads]);

  useEffect(() => {
    let cancelled = false;
    const api = window.electronAPI;
    if (!api) return undefined;
    try {
      Promise.resolve(api.douyinGetState?.()).then(next => {
        if (!cancelled && next && typeof next === 'object') {
          setState(prev => ({ ...prev, ...next }));
        }
      }).catch(() => {});
    } catch (_) {}
    let unsubscribe = null;
    try {
      unsubscribe = api.onDouyinState?.(next => {
        if (next && typeof next === 'object') setState(prev => ({ ...prev, ...next }));
      });
    } catch (_) {}
    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') {
        try { unsubscribe(); } catch (_) {}
      }
    };
  }, []);

  const syncBounds = useCallback(() => {
    const element = viewportRef.current;
    const api = window.electronAPI;
    if (!element || typeof api?.douyinSetBounds !== 'function') return;
    let rect;
    try { rect = element.getBoundingClientRect(); } catch (_) { return; }
    if (!rect) return;
    const width = Math.max(0, Math.round(rect.width));
    const height = Math.max(0, Math.round(rect.height));
    void api.douyinSetBounds({
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width,
      height,
    })?.catch?.(() => {});
  }, []);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return undefined;
    if (!active || tab !== 'web') {
      try { Promise.resolve(api.douyinSetVisible?.(false)).catch(() => {}); } catch (_) {}
      return undefined;
    }
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      syncBounds();
    };
    apply();
    try {
      Promise.resolve(api.douyinSetVisible?.(true)).then(() => apply()).catch(() => {});
    } catch (_) {}
    const element = viewportRef.current;
    let observer = null;
    if (element && typeof ResizeObserver === 'function') {
      try {
        observer = new ResizeObserver(apply);
        observer.observe(element);
      } catch (_) { observer = null; }
    }
    let scrollParent = null;
    try { scrollParent = element?.closest?.('.main-content') || null; } catch (_) {}
    window.addEventListener?.('resize', apply);
    window.addEventListener?.('scroll', apply, true);
    scrollParent?.addEventListener?.('scroll', apply, { passive: true });
    const raf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => { apply(); requestAnimationFrame(apply); })
      : null;
    return () => {
      cancelled = true;
      observer?.disconnect?.();
      window.removeEventListener?.('resize', apply);
      window.removeEventListener?.('scroll', apply, true);
      scrollParent?.removeEventListener?.('scroll', apply);
      if (raf != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      try { Promise.resolve(api.douyinSetVisible?.(false)).catch(() => {}); } catch (_) {}
    };
  }, [active, tab, syncBounds]);

  const run = useCallback(async (action, payload) => {
    const api = window.electronAPI;
    if (!api?.douyinCommand) return { success: false };
    try {
      setBusy(true);
      const result = await api.douyinCommand(action, payload);
      if (result && result.success === false && result.error) setActionError(String(result.error));
      else setActionError('');
      return result || { success: false };
    } catch (error) {
      setActionError(error?.message || t('操作失败，请重试'));
      return { success: false };
    } finally {
      setBusy(false);
    }
  }, []);

  const reload = () => { setNotice(''); void run('reload'); };
  const goBack = () => { if (state.canGoBack) void run('back'); };
  const goForward = () => { if (state.canGoForward) void run('forward'); };
  const goHome = () => { void run('home'); };
  const openScriptMenu = () => {
    setNotice('');
    void run('show-script-menu');
  };
  const toggleScript = event => {
    const enabled = !!event?.target?.checked;
    setNotice('');
    void run('set-script-enabled', enabled);
  };
  const switchTab = next => {
    if (next === tab) return;
    setActionError('');
    setNotice('');
    setTab(next);
  };
  const checkScript = async () => {
    setNotice('');
    const result = await run('check-script');
    if (!result?.success) return;
    if (result.updated) {
      setNotice(t('脚本已更新到版本 {0}，页面正在重新加载', [result.latestVersion || '']));
    } else {
      setNotice(t('脚本已是最新版本 {0}', [result.currentVersion || result.latestVersion || '']));
    }
  };
  const clearData = () => {
    const message = t('确定清除抖音网页的登录状态和本地缓存吗？');
    if (typeof window.confirm === 'function' && !window.confirm(message)) return;
    setNotice('');
    void run('clear-data');
  };
  const toggleSelected = id => {
    const key = String(id);
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const toggleSelectAll = () => {
    const ids = downloads.map(item => String(item.id));
    setSelectedIds(prev => (ids.length > 0 && prev.size === ids.length ? new Set() : new Set(ids)));
  };
  const removeSelected = async () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const message = t('确定删除选中的 {0} 个抖音下载文件吗？删除后无法恢复。', [ids.length]);
    if (typeof window.confirm === 'function' && !window.confirm(message)) return;
    setNotice('');
    const result = await run('delete-downloads', { ids });
    if (result?.success) {
      setSelectedIds(new Set());
      setNotice(t('已删除 {0} 个抖音下载文件', [result.deleted ?? ids.length]));
    }
  };
  const chooseDownloadDirectory = () => {
    setNotice('');
    setActionError('');
    void run('choose-download-dir');
  };
  const resetDownloadDirectory = () => {
    setNotice('');
    setActionError('');
    void run('reset-download-dir');
  };

  const allSelected = downloads.length > 0 && downloads.every(item => selectedIds.has(String(item.id)));

  return (
    <section className="douyin-web-page" aria-label={t('抖音网页')}>
      <div className="douyin-subnav" role="tablist" aria-label={t('抖音栏目')}>
        <button type="button" role="tab" aria-selected={tab === 'web'} className={`douyin-subtab${tab === 'web' ? ' active' : ''}`}
          onClick={() => switchTab('web')}>
          <Globe size={15} /><span>{t('抖音网页')}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'downloads'} className={`douyin-subtab${tab === 'downloads' ? ' active' : ''}`}
          onClick={() => switchTab('downloads')}>
          <Download size={15} /><span>{t('下载目录')}</span>
          {downloads.length > 0 && <em>{downloads.length}</em>}
        </button>
      </div>
      {tab === 'web' ? (
        <>
          <header className="douyin-toolbar">
            <div className="douyin-toolbar-nav" role="group" aria-label={t('网页导航')}>
              <button type="button" className="btn btn-outline btn-sm douyin-icon-btn" disabled={!state.canGoBack || busy}
                title={t('后退')} aria-label={t('后退')} onClick={goBack}><BackIcon /></button>
              <button type="button" className="btn btn-outline btn-sm douyin-icon-btn" disabled={!state.canGoForward || busy}
                title={t('前进')} aria-label={t('前进')} onClick={goForward}><ForwardIcon /></button>
              <button type="button" className="btn btn-outline btn-sm douyin-icon-btn" disabled={busy}
                title={t('刷新')} aria-label={t('刷新')} onClick={reload}><RefreshCw size={15} /></button>
              <button type="button" className="btn btn-outline btn-sm douyin-icon-btn" disabled={busy}
                title={t('主页')} aria-label={t('主页')} onClick={goHome}><Home size={15} /></button>
            </div>
            <div className="douyin-toolbar-actions">
              <label className="douyin-script-toggle" title={state.scriptEnabled ? t('脚本已启用') : t('脚本已停用')}>
                <input type="checkbox" checked={state.scriptEnabled !== false} disabled={busy} onChange={toggleScript} />
                <span>{state.scriptEnabled !== false ? t('脚本已启用') : t('脚本已停用')}</span>
              </label>
              <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                title={t('脚本菜单')} aria-label={t('脚本菜单')} onClick={openScriptMenu}>
                <Settings size={14} /><span>{t('脚本菜单')}</span>
              </button>
              <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                title={state.scriptVersion ? `${t('检查脚本')}（v${state.scriptVersion}）` : t('检查脚本')}
                aria-label={t('检查脚本')} onClick={checkScript}>
                <Shield size={14} /><span>{t('检查脚本')}</span>
              </button>
              <button type="button" className="btn btn-outline btn-sm douyin-clear-btn" disabled={busy}
                title={t('清除网页数据')} aria-label={t('清除网页数据')} onClick={clearData}>
                <Trash2 size={14} /><span>{t('清除网页数据')}</span>
              </button>
            </div>
          </header>
          {notice && !actionError && (
            <div className="douyin-notice-note" role="status" aria-live="polite">
              <span>{notice}</span>
            </div>
          )}
          {(actionError || state.error) && (
            <div className="douyin-error-note" role="alert">
              <span>{actionError || `${t('加载失败')}：${state.error}`}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setActionError(''); void run('reload'); }}>{t('重试')}</button>
            </div>
          )}
          <div className="douyin-web-viewport" ref={viewportRef}>
            <div className="douyin-web-placeholder">
              <Globe size={34} />
              <strong>{t('抖音网页')}</strong>
              <p>{t('内嵌网页由独立会话承载，登录状态仅保存在本机。')}</p>
              {!active && <Play size={20} />}
            </div>
          </div>
        </>
      ) : (
        <div className="douyin-downloads-panel">
          <div className="douyin-downloads-head">
            <div className="douyin-downloads-title">
              <Folder size={19} />
              <div>
                <strong>{t('下载目录')}</strong>
                <small title={state.downloadDirectory}>{t('保存目录：{0}', [state.downloadDirectory || '—'])}</small>
              </div>
            </div>
            <div className="douyin-downloads-actions">
              {state.customDownloadDirectory && (
                <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                  title={t('恢复默认')} onClick={resetDownloadDirectory}>
                  <RefreshCw size={14} /><span>{t('恢复默认')}</span>
                </button>
              )}
              <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                title={t('更改保存位置')} onClick={chooseDownloadDirectory}>
                <Folder size={14} /><span>{t('更改保存位置')}</span>
              </button>
              <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                title={t('打开文件夹')} onClick={() => { setActionError(''); void run('open-download-folder'); }}>
                <Folder size={14} /><span>{t('打开文件夹')}</span>
              </button>
            </div>
          </div>
          {notice && !actionError && (
            <div className="douyin-notice-note" role="status" aria-live="polite">
              <span>{notice}</span>
            </div>
          )}
          {actionError && (
            <div className="douyin-error-note" role="alert">
              <span>{actionError}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setActionError('')}>{t('关闭提示')}</button>
            </div>
          )}
          {downloads.length === 0 ? (
            <div className="douyin-downloads-empty">
              <Download size={30} />
              <p>{t('抖音下载的视频会记录在这里')}</p>
            </div>
          ) : (
            <>
              <div className="douyin-downloads-toolbar">
                <label className="douyin-download-select-all">
                  <input type="checkbox" checked={allSelected} disabled={busy} onChange={toggleSelectAll} />
                  <span>{allSelected ? t('取消全选') : t('全选')}</span>
                </label>
                <button type="button" className="btn btn-outline btn-sm douyin-delete-selected" disabled={busy || selectedIds.size === 0}
                  onClick={removeSelected}>
                  <Trash2 size={14} /><span>{t('删除选中')}{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}</span>
                </button>
              </div>
              <ul className="douyin-download-list">
                {downloads.map(item => (
                  <li key={item.id} className="douyin-download-item">
                    <label className="douyin-download-check">
                      <input type="checkbox" checked={selectedIds.has(String(item.id))} disabled={busy}
                        aria-label={t('选择 {0}', [item.name])} onChange={() => toggleSelected(item.id)} />
                    </label>
                    <div className="douyin-download-meta">
                      <strong title={item.name}>{item.name}</strong>
                      <span>{formatDownloadSize(item.size)}{item.completedAt ? ` · ${formatDownloadTime(item.completedAt)}` : ''}</span>
                      <small title={item.path}>{item.path}</small>
                    </div>
                    <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                      title={t('打开所在位置')} onClick={() => { setActionError(''); void run('open-download-file', { id: item.id }); }}>
                      <Folder size={14} /><span>{t('打开所在位置')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
