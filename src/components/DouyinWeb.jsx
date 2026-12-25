import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import { RefreshCw, Trash2, Home, Globe, Play, Settings, Shield, Download, Folder, Copy, Edit3 } from './icons';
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
  downloadTasks: [],
  failedDownloads: [],
  downloadStats: { count: 0, bytes: 0 },
};

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'mkv', 'flv', 'ts', 'm4v', 'avi', '3gp']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus']);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'avif']);

function downloadFileKind(name) {
  const value = String(name || '');
  const index = value.lastIndexOf('.');
  const extension = index >= 0 ? value.slice(index + 1).toLowerCase() : '';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  return 'other';
}

function formatTaskEta(seconds) {
  const value = Math.max(0, Math.ceil(Number(seconds) || 0));
  if (value < 60) return `${value}s`;
  const minutes = Math.floor(value / 60);
  const remaining = value % 60;
  return `${minutes}:${String(remaining).padStart(2, '0')}`;
}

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
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [typeFilter, setTypeFilter] = useState('all');
  const [renamingId, setRenamingId] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const downloads = Array.isArray(state.downloads) ? state.downloads : [];
  const activeTasks = Array.isArray(state.downloadTasks) ? state.downloadTasks : [];
  const failedTasks = Array.isArray(state.failedDownloads) ? state.failedDownloads : [];
  const totalBytes = Number(state.downloadStats?.bytes) || downloads.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
  const visibleDownloads = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const list = downloads.filter(item => {
      if (typeFilter !== 'all' && downloadFileKind(item.name) !== typeFilter) return false;
      if (!keyword) return true;
      return String(item.name || '').toLowerCase().includes(keyword)
        || String(item.path || '').toLowerCase().includes(keyword);
    });
    return [...list].sort((left, right) => {
      if (sortBy === 'name') return String(left.name || '').localeCompare(String(right.name || ''), 'zh-CN');
      if (sortBy === 'size') return (Number(right.size) || 0) - (Number(left.size) || 0);
      const leftTime = Date.parse(left.completedAt || '') || 0;
      const rightTime = Date.parse(right.completedAt || '') || 0;
      return sortBy === 'oldest' ? leftTime - rightTime : rightTime - leftTime;
    });
  }, [downloads, query, sortBy, typeFilter]);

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
    const ids = visibleDownloads.map(item => String(item.id));
    setSelectedIds(prev => (ids.length > 0 && ids.every(id => prev.has(id)) && prev.size === ids.length ? new Set() : new Set(ids)));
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
  const copyDownloadPath = async filePath => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(filePath);
        setActionError('');
        setNotice(t('已复制路径'));
        return;
      }
      throw new Error('clipboard unavailable');
    } catch (_) {
      setNotice('');
      setActionError(t('复制失败，请手动选择复制路径：{0}', [filePath]));
    }
  };
  const startRename = item => {
    setActionError('');
    setNotice('');
    setRenamingId(String(item.id));
    setRenameValue(String(item.name || ''));
  };
  const saveRename = async id => {
    const result = await run('rename-download', { id, name: renameValue });
    if (result?.success) {
      setRenamingId('');
      setRenameValue('');
      setNotice(t('文件已重命名'));
    }
  };
  const redownloadRecord = id => {
    setActionError('');
    setNotice('');
    void run('redownload-download', { id });
  };
  const scanDownloadDirectory = async () => {
    setNotice('');
    const result = await run('scan-download-dir');
    if (result?.success) setNotice(t('已扫描目录：新增 {0} 条，更新 {1} 条', [result.added || 0, result.updated || 0]));
  };
  const cleanInvalidRecords = async () => {
    setNotice('');
    const result = await run('clean-invalid-downloads');
    if (result?.success) setNotice(t('已清理 {0} 条失效记录', [result.removed || 0]));
  };
  const controlTask = (action, id) => {
    setNotice('');
    void run(action, { id });
  };

  const allSelected = visibleDownloads.length > 0
    && visibleDownloads.every(item => selectedIds.has(String(item.id)))
    && selectedIds.size === visibleDownloads.length;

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
                <small>{t('共 {0} 条记录 · 占用 {1}', [downloads.length, formatDownloadSize(totalBytes)])}</small>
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
                title={t('扫描下载目录')} onClick={scanDownloadDirectory}>
                <RefreshCw size={14} /><span>{t('扫描下载目录')}</span>
              </button>
              <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                title={t('清理失效记录')} onClick={cleanInvalidRecords}>
                <Trash2 size={14} /><span>{t('清理失效记录')}</span>
              </button>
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

          {(activeTasks.length > 0 || failedTasks.length > 0) && (
            <div className="douyin-task-center" aria-label={t('下载任务')}>
              <div className="douyin-task-center-head">
                <strong>{t('下载任务')}</strong>
                <span>{t('进行中 {0} · 失败 {1}', [activeTasks.length, failedTasks.length])}</span>
              </div>
              {activeTasks.map(task => {
                const paused = task.status === 'paused';
                const waiting = task.status === 'waiting';
                const percent = Math.max(0, Math.min(100, Number(task.percent) || 0));
                return (
                  <div key={task.id} className={`douyin-task-item${paused ? ' is-paused' : ''}`}>
                    <div className="douyin-task-info">
                      <strong title={task.name}>{task.name}</strong>
                      <div className="douyin-task-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
                        <div className="douyin-task-progress-fill" style={{ width: `${percent}%` }} />
                      </div>
                      <span>
                        {paused ? t('已暂停') : waiting ? t('等待中') : t('下载中')}
                        {` · ${percent}% · ${formatDownloadSize(task.loaded)} / ${formatDownloadSize(task.total)}`}
                        {task.speed > 0 ? ` · ${formatDownloadSize(task.speed)}/s` : ''}
                        {task.eta > 0 ? ` · ${t('剩余 {0}', [formatTaskEta(task.eta)])}` : ''}
                      </span>
                    </div>
                    <div className="douyin-task-actions">
                      {paused ? (
                        <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                          onClick={() => controlTask('resume-download', task.id)}>{t('继续')}</button>
                      ) : (
                        <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                          onClick={() => controlTask('pause-download', task.id)}>{t('暂停')}</button>
                      )}
                      <button type="button" className="btn btn-outline btn-sm douyin-delete-selected" disabled={busy}
                        onClick={() => controlTask('cancel-download', task.id)}>{t('取消')}</button>
                    </div>
                  </div>
                );
              })}
              {failedTasks.map(task => (
                <div key={task.id} className="douyin-task-item is-failed">
                  <div className="douyin-task-info">
                    <strong title={task.name}>{task.name}</strong>
                    <span>{t('下载失败')}：{task.error}{task.httpStatus ? ` (HTTP ${task.httpStatus})` : ''}</span>
                  </div>
                  <div className="douyin-task-actions">
                    <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                      onClick={() => controlTask('retry-download', task.id)}>{t('重试')}</button>
                    <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                      onClick={() => controlTask('dismiss-failed-download', task.id)}>{t('移除记录')}</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {downloads.length > 0 && (
            <div className="douyin-downloads-filter">
              <input type="search" className="input-field douyin-download-search" value={query}
                aria-label={t('搜索下载记录')} placeholder={t('搜索下载记录')}
                onChange={event => setQuery(event.target.value)} />
              <select className="input-field douyin-download-select" value={sortBy} aria-label={t('排序')}
                onChange={event => setSortBy(event.target.value)}>
                <option value="newest">{t('最新优先')}</option>
                <option value="oldest">{t('最早优先')}</option>
                <option value="name">{t('按名称')}</option>
                <option value="size">{t('按大小')}</option>
              </select>
              <select className="input-field douyin-download-select" value={typeFilter} aria-label={t('文件类型')}
                onChange={event => setTypeFilter(event.target.value)}>
                <option value="all">{t('全部类型')}</option>
                <option value="video">{t('视频')}</option>
                <option value="audio">{t('音频')}</option>
                <option value="image">{t('图片')}</option>
                <option value="other">{t('其他')}</option>
              </select>
            </div>
          )}

          {downloads.length === 0 ? (
            activeTasks.length === 0 && failedTasks.length === 0 ? (
              <div className="douyin-downloads-empty">
                <Download size={30} />
                <p>{t('抖音下载的视频会记录在这里')}</p>
              </div>
            ) : null
          ) : visibleDownloads.length === 0 ? (
            <div className="douyin-downloads-empty">
              <Download size={30} />
              <p>{t('没有匹配的下载记录')}</p>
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
                {visibleDownloads.map(item => (
                  <li key={item.id} className="douyin-download-item">
                    <label className="douyin-download-check">
                      <input type="checkbox" checked={selectedIds.has(String(item.id))} disabled={busy}
                        aria-label={t('选择 {0}', [item.name])} onChange={() => toggleSelected(item.id)} />
                    </label>
                    <div className="douyin-download-meta">
                      {renamingId === String(item.id) ? (
                        <div className="douyin-download-rename">
                          <input className="input-field" value={renameValue} autoFocus
                            aria-label={t('新文件名')} placeholder={t('新文件名')}
                            onChange={event => setRenameValue(event.target.value)}
                            onKeyDown={event => {
                              if (event.key === 'Enter') { event.preventDefault(); void saveRename(item.id); }
                              else if (event.key === 'Escape') { event.preventDefault(); setRenamingId(''); setRenameValue(''); }
                            }} />
                          <button type="button" className="btn btn-primary btn-sm" disabled={busy}
                            onClick={() => saveRename(item.id)}>{t('保存')}</button>
                          <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                            onClick={() => { setRenamingId(''); setRenameValue(''); }}>{t('取消')}</button>
                        </div>
                      ) : (
                        <strong title={item.name}>{item.name}</strong>
                      )}
                      <span>{formatDownloadSize(item.size)}{item.completedAt ? ` · ${formatDownloadTime(item.completedAt)}` : ''}</span>
                      <small title={item.path}>{item.path}</small>
                    </div>
                    <div className="douyin-download-actions">
                      <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                        title={t('打开所在位置')} onClick={() => { setActionError(''); void run('open-download-file', { id: item.id }); }}>
                        <Folder size={14} /><span>{t('打开所在位置')}</span>
                      </button>
                      <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                        title={t('复制路径')} onClick={() => { void copyDownloadPath(item.path); }}>
                        <Copy size={14} /><span>{t('复制路径')}</span>
                      </button>
                      <button type="button" className="btn btn-outline btn-sm" disabled={busy || renamingId === String(item.id)}
                        title={t('重命名')} onClick={() => startRename(item)}>
                        <Edit3 size={14} /><span>{t('重命名')}</span>
                      </button>
                      {item.url && (
                        <button type="button" className="btn btn-outline btn-sm" disabled={busy}
                          title={t('重新下载')} onClick={() => redownloadRecord(item.id)}>
                          <Download size={14} /><span>{t('重新下载')}</span>
                        </button>
                      )}
                    </div>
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
