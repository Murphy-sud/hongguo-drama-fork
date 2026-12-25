import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import { Download, RefreshCw, Check, AlertCircle, Folder, ExternalLink, Globe } from './icons';
import './Settings.css';
import './UpdateCenter.css';

const IDLE_DOWNLOAD = {
  status: 'idle',
  version: null,
  assetName: '',
  fileName: '',
  filePath: '',
  directory: '',
  percent: 0,
  loaded: 0,
  total: 0,
  speed: 0,
  eta: 0,
  mirrorId: '',
  mirrorName: '',
  error: '',
  warning: '',
  sha256Verified: false,
  startedAt: 0,
  completedAt: 0,
};

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatEta(seconds) {
  const value = Math.max(0, Math.ceil(Number(seconds) || 0));
  if (value < 60) return `${value}s`;
  const minutes = Math.floor(value / 60);
  const remain = value % 60;
  return `${minutes}:${String(remain).padStart(2, '0')}`;
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try { return date.toLocaleDateString(); } catch (_) { return ''; }
}

function assetKindLabel(kind) {
  if (kind === 'setup') return t('安装版');
  if (kind === 'portable') return t('便携版');
  if (kind === 'zip') return t('目录便携版 ZIP');
  return t('文件');
}

export default function UpdateCenter({ active = false, currentVersion = '', onStatusChange } = {}) {
  useLanguage();
  const api = window.electronAPI;
  const [release, setRelease] = useState(null);
  const [releaseError, setReleaseError] = useState('');
  const [noRelease, setNoRelease] = useState(false);
  const [mirrors, setMirrors] = useState([]);
  const [speedResults, setSpeedResults] = useState({});
  const [selectedMirrors, setSelectedMirrors] = useState(() => new Set());
  const [useProxy, setUseProxy] = useState(true);
  const [assetName, setAssetName] = useState('');
  const [downloadDirectory, setDownloadDirectory] = useState('');
  const [defaultDirectory, setDefaultDirectory] = useState('');
  const [download, setDownload] = useState(IDLE_DOWNLOAD);
  const [loading, setLoading] = useState(false);
  const [speeding, setSpeeding] = useState(false);
  const [starting, setStarting] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const requestRef = useRef(0);
  const assetRef = useRef('');
  const proxyRef = useRef(true);
  const touchedRef = useRef(false);

  assetRef.current = assetName;
  proxyRef.current = useProxy;

  const applySpeedResults = results => {
    const map = {};
    for (const item of Array.isArray(results) ? results : []) {
      if (item && item.id) map[item.id] = item;
    }
    setSpeedResults(map);
    if (!touchedRef.current) {
      const ok = results.filter(item => item?.ok === true).slice().sort((a, b) => (
        (Number(b.speedKbps) || 0) - (Number(a.speedKbps) || 0)
        || (Number(a.elapsedMs) || 0) - (Number(b.elapsedMs) || 0)
      ));
      const fallback = results.find(item => item?.id === 'github') || results[0];
      const chosen = ok[0]?.id || fallback?.id || '';
      setSelectedMirrors(chosen ? new Set([chosen]) : new Set());
    }
  };

  const runSpeedTest = async ({ assetName: assetOverride, useProxy: proxyOverride } = {}) => {
    const targetAsset = assetOverride ?? assetRef.current;
    const proxy = proxyOverride ?? proxyRef.current;
    setSpeeding(true);
    setError('');
    try {
      const res = await api?.updateCenterSpeedTest?.({ assetName: targetAsset, useProxy: proxy });
      if (!res?.success) throw new Error(res?.error || t('镜像源测速失败'));
      applySpeedResults(Array.isArray(res.results) ? res.results : []);
    } catch (err) {
      setSpeedResults({});
      setError(String(err?.message || t('镜像源测速失败')));
    } finally {
      setSpeeding(false);
    }
  };

  const refreshPage = async (proxyValue = proxyRef.current) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError('');
    setNotice('');
    setReleaseError('');
    setNoRelease(false);
    try {
      const res = await api?.updateCenterState?.({ useProxy: proxyValue });
      if (requestId !== requestRef.current) return;
      if (!res?.success) throw new Error(res?.error || t('检查更新失败，请稍后重试'));
      setMirrors(Array.isArray(res.mirrors) ? res.mirrors : []);
      setDownloadDirectory(String(res.downloadDirectory || ''));
      setDefaultDirectory(String(res.defaultDownloadDirectory || ''));
      if (res.downloadState && typeof res.downloadState === 'object') {
        setDownload({ ...IDLE_DOWNLOAD, ...res.downloadState });
      }
      if (!res.release) {
        setRelease(null);
        setNoRelease(res.noRelease === true);
        setReleaseError(res.error || t('检查更新失败，请稍后重试'));
        if (res.noRelease === true) {
          setSpeeding(true);
          const probeRes = await api?.updateCenterSpeedTest?.({ assetName: '', useProxy: proxyValue });
          if (requestId !== requestRef.current) return;
          if (probeRes?.success) {
            applySpeedResults(Array.isArray(probeRes.results) ? probeRes.results : []);
          } else {
            setSpeedResults({});
            setError(String(probeRes?.error || t('镜像源测速失败')));
          }
        }
        return;
      }
      setRelease(res.release);
      const names = (res.release.assets || []).map(item => item.name);
      const chosen = names.includes(assetRef.current) ? assetRef.current : (res.release.defaultAssetName || names[0] || '');
      assetRef.current = chosen;
      setAssetName(chosen);
      if (chosen) {
        setSpeeding(true);
        const speedRes = await api?.updateCenterSpeedTest?.({ assetName: chosen, useProxy: proxyValue });
        if (requestId !== requestRef.current) return;
        if (speedRes?.success) {
          applySpeedResults(Array.isArray(speedRes.results) ? speedRes.results : []);
        } else {
          setSpeedResults({});
          setError(String(speedRes?.error || t('镜像源测速失败')));
        }
      }
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setRelease(null);
      setNoRelease(false);
      setReleaseError(String(err?.message || t('检查更新失败，请稍后重试')));
    } finally {
      if (requestId === requestRef.current) {
        setLoading(false);
        setSpeeding(false);
      }
    }
  };

  useEffect(() => {
    if (!active) return undefined;
    void refreshPage(proxyRef.current);
    return () => { requestRef.current++; };
  }, [active]);

  useEffect(() => {
    const offProgress = api?.onUpdateDownloadProgress?.(next => {
      if (next && typeof next === 'object') setDownload(prev => ({ ...prev, ...next }));
    });
    let offAppState = null;
    try {
      offAppState = api?.onAppUpdateState?.(next => {
        if (!next || typeof next !== 'object') return;
        onStatusChange?.({
          hasUpdate: Boolean(next.version),
          version: next.version || '',
          checking: next.status === 'checking',
          downloading: next.status === 'downloading',
          downloaded: next.status === 'downloaded' || (next.status === 'error' && next.downloaded === true),
          installing: next.status === 'installing',
          percent: Math.max(0, Math.min(100, Math.round(Number(next.percent) || 0))),
        });
      });
    } catch (_) {}
    api?.getUpdateDownloadState?.().then(res => {
      if (res?.success && res.state && typeof res.state === 'object') {
        setDownload(prev => ({ ...prev, ...res.state }));
      }
    }).catch(() => {});
    return () => {
      try { offProgress?.(); } catch (_) {}
      try { offAppState?.(); } catch (_) {}
    };
  }, [api, onStatusChange]);

  if (!active) return null;

  const downloading = download.status === 'downloading';
  const completed = download.status === 'completed';
  const failed = download.status === 'error' || download.status === 'cancelled';
  const selectedIds = new Set(selectedMirrors);
  const selectedCount = mirrors.filter(item => selectedIds.has(item.id)).length;

  const toggleMirror = id => {
    touchedRef.current = true;
    setSelectedMirrors(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAssetChange = value => {
    assetRef.current = value;
    setAssetName(value);
    setError('');
    void runSpeedTest({ assetName: value });
  };

  const handleProxyToggle = checked => {
    const next = checked === true;
    proxyRef.current = next;
    setUseProxy(next);
    if (active) void refreshPage(next);
  };

  const orderedMirrorIds = () => mirrors
    .filter(item => selectedIds.has(item.id))
    .map(item => item.id)
    .sort((a, b) => {
      const ra = speedResults[a];
      const rb = speedResults[b];
      const rankA = ra?.ok ? 0 : 1;
      const rankB = rb?.ok ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      const speedDiff = (Number(rb?.speedKbps) || 0) - (Number(ra?.speedKbps) || 0);
      if (speedDiff) return speedDiff;
      const elapsedDiff = (Number(ra?.elapsedMs) || 999999) - (Number(rb?.elapsedMs) || 999999);
      if (elapsedDiff) return elapsedDiff;
      return mirrors.findIndex(item => item.id === a) - mirrors.findIndex(item => item.id === b);
    });

  const startDownload = async () => {
    if (!release || starting || downloading) return;
    const mirrorIds = orderedMirrorIds();
    if (!mirrorIds.length) {
      setError(t('请至少勾选一个镜像源'));
      return;
    }
    setStarting(true);
    setError('');
    setNotice('');
    try {
      const res = await api?.updateCenterStartDownload?.({
        version: release.version,
        assetName: assetRef.current || release.defaultAssetName,
        mirrorIds,
        useProxy: proxyRef.current,
      });
      if (!res?.success) throw new Error(res?.error || t('启动下载失败，请重试'));
      if (res.state) setDownload({ ...IDLE_DOWNLOAD, ...res.state });
    } catch (err) {
      setError(String(err?.message || t('启动下载失败，请重试')));
    } finally {
      setStarting(false);
    }
  };

  const cancelDownload = async () => {
    setBusyAction('cancel');
    setError('');
    try {
      const res = await api?.cancelUpdateDownload?.();
      if (res?.state) setDownload(prev => ({ ...prev, ...res.state }));
      if (res && res.success === false) throw new Error(res.error || t('取消下载失败'));
    } catch (err) {
      setError(String(err?.message || t('取消下载失败')));
    } finally {
      setBusyAction('');
    }
  };

  const chooseDirectory = async () => {
    setBusyAction('choose');
    setError('');
    setNotice('');
    try {
      const res = await api?.chooseUpdateDownloadDir?.();
      if (!res?.success) throw new Error(res?.error || t('选择下载位置失败'));
      if (!res.canceled) {
        setDownloadDirectory(String(res.downloadDirectory || ''));
        setDefaultDirectory(String(res.defaultDownloadDirectory || ''));
        setNotice(t('已更新下载位置：{0}', [res.downloadDirectory || '']));
      }
    } catch (err) {
      setError(String(err?.message || t('选择下载位置失败')));
    } finally {
      setBusyAction('');
    }
  };

  const resetDirectory = async () => {
    setBusyAction('choose');
    setError('');
    setNotice('');
    try {
      const res = await api?.resetUpdateDownloadDir?.();
      if (!res?.success) throw new Error(res?.error || t('恢复默认下载位置失败'));
      setDownloadDirectory(String(res.downloadDirectory || ''));
      setDefaultDirectory(String(res.defaultDownloadDirectory || ''));
      setNotice(t('已恢复默认下载位置'));
    } catch (err) {
      setError(String(err?.message || t('恢复默认下载位置失败')));
    } finally {
      setBusyAction('');
    }
  };

  const openLocation = async () => {
    setBusyAction('open');
    setError('');
    try {
      const res = await api?.openUpdateDownloadLocation?.();
      if (!res?.success) throw new Error(res?.error || t('无法打开下载文件所在位置'));
    } catch (err) {
      setError(String(err?.message || t('无法打开下载文件所在位置')));
    } finally {
      setBusyAction('');
    }
  };

  const openDownloadedFile = async () => {
    setBusyAction('open');
    setError('');
    try {
      const res = await api?.openUpdateDownloadFile?.();
      if (!res?.success) throw new Error(res?.error || t('无法打开下载文件'));
    } catch (err) {
      setError(String(err?.message || t('无法打开下载文件')));
    } finally {
      setBusyAction('');
    }
  };

  const applyDownloadedUpdate = async () => {
    if (busyAction === 'apply' || !completed) return;
    setBusyAction('apply');
    setError('');
    setNotice('');
    try {
      const res = await api?.applyUpdateDownload?.();
      if (!res?.success) throw new Error(res?.error || t('覆盖更新失败，请重试或打开安装包手动安装。'));
      setNotice(t('正在退出并覆盖更新…'));
    } catch (err) {
      setError(String(err?.message || t('覆盖更新失败，请重试或打开安装包手动安装。')));
    } finally {
      setBusyAction('');
    }
  };

  const openReleasePage = async () => {
    if (!release?.pageUrl || !api?.openExternalUrl) return;
    try { await api.openExternalUrl(release.pageUrl); } catch (_) {}
  };

  const proxySection = (
    <>
      <label className="proxy-switch-row update-proxy-row">
        <input
          type="checkbox"
          aria-label={t('使用本地代理')}
          checked={useProxy}
          disabled={downloading || loading || starting}
          onChange={event => handleProxyToggle(event.target.checked)}
        />
        <span className="proxy-switch-text">
          {t('使用本地代理')}
          <em>{t('跟随应用当前代理设置访问 GitHub 与镜像源；关闭后直连下载。切换后会自动重新测速。')}</em>
        </span>
      </label>

      <div className="update-section update-mirrors">
        <div className="update-section-head">
          <div>
            <strong>{t('镜像源测速')}</strong>
            <small>{t('已勾选的镜像源会按测速结果从快到慢依次尝试，失败自动切换下一个。')}</small>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={loading || speeding || downloading || starting}
            onClick={() => runSpeedTest()}
          >
            <RefreshCw size={14} className={speeding ? 'spin' : ''} />{t(speeding ? '测速中…' : '重新测速')}
          </button>
        </div>
        <ul className="update-mirror-list">
          {mirrors.map(mirror => {
            const result = speedResults[mirror.id];
            const checked = selectedIds.has(mirror.id);
            const resultClass = result ? (result.ok ? 'is-ok' : 'is-fail') : '';
            return (
              <li key={mirror.id} className="update-mirror-item">
                <label className="update-mirror-row">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={loading || downloading || starting}
                    aria-label={t('选择镜像源 {0}', [t(mirror.name)])}
                    onChange={() => toggleMirror(mirror.id)}
                  />
                  <span className="update-mirror-copy">
                    <strong>{t(mirror.name)}</strong>
                    <small>{t(mirror.description)}</small>
                  </span>
                  <span className={`update-mirror-result ${resultClass}`}>
                    {speeding && !result
                      ? t('测速中…')
                      : result
                        ? (result.ok
                          ? `${Number(result.elapsedMs) || 0} ms · ${formatBytes(Number(result.speedKbps) * 1024)}/s`
                          : (result.error || t('测速失败')))
                        : t('未测速')}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );

  const percent = Math.max(0, Math.min(100, Math.round(Number(download.percent) || 0)));
  const downloadLabel = release?.isNewer
    ? t('下载更新 v{0}', [release.version])
    : t('重新下载 v{0}', [release?.version || '']);
  const view = release?.isNewer
    ? t('发现新版本 v{0}', [release.version])
    : t('当前已是最新版本 v{0}', [currentVersion || release?.version || '']);

  return (
    <div className="settings-container update-center">
      <div className="settings-header">
        <Download size={22} />
        <div>
          <h2>{t('检查更新')}</h2>
          <p className="page-description">{t('从 GitHub 或国内镜像源下载最新 Windows x64 更新包，可自定义下载位置并使用本地代理。')}</p>
        </div>
      </div>

      <section className="settings-card update-center-card" aria-label={t('检查更新')}>
        {loading && !release ? (
          <p className="settings-hint update-loading" role="status">{t('正在检查 GitHub 最新发行版并测速镜像源…')}</p>
        ) : null}

        {releaseError && (
          <div className={`proxy-test-result${noRelease ? '' : ' fail'} update-release-error`} role={noRelease ? 'status' : 'alert'}>
            {noRelease ? <Check size={15} /> : <AlertCircle size={15} />}
            <span>{releaseError}</span>
            <button type="button" className="btn btn-outline btn-sm" disabled={loading || speeding} onClick={() => refreshPage(proxyRef.current)}>
              <RefreshCw size={14} />{t('重新检查')}
            </button>
          </div>
        )}

        {!release && noRelease && proxySection}

        {release && (
          <>
            <div className="update-release-head">
              <div className="update-release-copy">
                <strong>{view}</strong>
                <small>
                  {t('当前版本 v{0} · 最新版本 v{1}', [currentVersion || '—', release.version])}
                  {release.publishedAt ? ` · ${formatDate(release.publishedAt)}` : ''}
                </small>
              </div>
              <span className={`update-version-badge${release.isNewer ? ' is-new' : ''}`}>
                {release.isNewer ? t('可升级') : t('已是最新')}
              </span>
            </div>

            {release.notes && (
              <details className="update-release-notes">
                <summary>{t('查看发行说明')}</summary>
                <pre>{release.notes}</pre>
              </details>
            )}

            <div className="update-field">
              <label className="settings-label" htmlFor="update-center-asset">{t('下载文件')}</label>
              <select
                id="update-center-asset"
                className="input-field update-asset-select"
                value={assetName}
                disabled={loading || speeding || downloading || starting}
                onChange={event => handleAssetChange(event.target.value)}
              >
                {(release.assets || []).map(item => (
                  <option key={item.name} value={item.name}>
                    {`${assetKindLabel(item.kind)} · ${item.name}${item.size ? ` (${formatBytes(item.size)})` : ''}`}
                  </option>
                ))}
              </select>
            </div>

            {proxySection}

            <div className="update-section update-destination">
              <div className="update-section-head">
                <div>
                  <strong>{t('下载位置')}</strong>
                  <small>{t('更新文件会保存到此目录，下载完成后可直接打开所在位置。')}</small>
                </div>
              </div>
              <div className="update-dir-row">
                <input
                  className="input-field update-dir-input"
                  readOnly
                  aria-label={t('下载位置')}
                  value={downloadDirectory || defaultDirectory || ''}
                  title={downloadDirectory || defaultDirectory || ''}
                />
                <button type="button" className="btn btn-outline btn-sm" disabled={downloading || busyAction === 'choose' || loading} onClick={chooseDirectory}>
                  <Folder size={14} />{t('选择目录')}
                </button>
                {downloadDirectory && defaultDirectory && downloadDirectory !== defaultDirectory && (
                  <button type="button" className="btn btn-outline btn-sm" disabled={downloading || busyAction === 'choose' || loading} onClick={resetDirectory}>
                    {t('恢复默认')}
                  </button>
                )}
                <button type="button" className="btn btn-outline btn-sm" disabled={busyAction === 'open' || loading} onClick={openLocation}>
                  <Folder size={14} />{t('打开下载文件所在位置')}
                </button>
              </div>
            </div>

            {downloading && (
              <div className="update-download-progress" role="status" aria-live="polite">
                <div className="update-progress-head">
                  <strong>{t('正在下载 v{0}', [download.version || release.version])}</strong>
                  <span>{percent}%</span>
                </div>
                <progress max="100" value={percent} aria-label={t('更新下载进度')} />
                <div className="update-progress-meta">
                  <span>{`${formatBytes(download.loaded)} / ${formatBytes(download.total)}`}</span>
                  {download.speed > 0 && <span>{`${formatBytes(download.speed)}/s`}</span>}
                  {download.eta > 0 && <span>{t('剩余 {0}', [formatEta(download.eta)])}</span>}
                  {download.mirrorName && <span>{t('当前镜像：{0}', [download.mirrorName])}</span>}
                </div>
                <button type="button" className="btn btn-outline btn-sm" disabled={busyAction === 'cancel'} onClick={cancelDownload}>
                  {t('取消下载')}
                </button>
              </div>
            )}

            {completed && (
              <div className="update-download-done">
                <div className="proxy-test-result ok" role="status">
                  <Check size={15} />
                  <span>
                    {t('下载完成：{0}', [download.fileName || release.version])}
                    {download.sha256Verified ? ` · ${t('SHA-256 校验通过')}` : ''}
                  </span>
                </div>
                {download.filePath && <small className="update-file-path" title={download.filePath}>{download.filePath}</small>}
                {download.warning && <p className="settings-hint">{download.warning}</p>}
                <p className="settings-hint">{t('下载完成后点击「立即覆盖更新」，将自动替换当前程序并重启。')}</p>
                <div className="update-download-actions">
                  <button type="button" className="btn btn-primary btn-sm" disabled={busyAction === 'apply' || busyAction === 'open'} onClick={applyDownloadedUpdate}>
                    <Download size={14} />{t(busyAction === 'apply' ? '正在退出并覆盖更新…' : '立即覆盖更新')}
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={busyAction === 'open'} onClick={openLocation}>
                    <Folder size={14} />{t('打开下载文件所在位置')}
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={busyAction === 'open'} onClick={openDownloadedFile}>
                    <ExternalLink size={14} />{t('打开安装包')}
                  </button>
                </div>
              </div>
            )}

            {failed && (
              <div className="proxy-test-result fail update-download-error" role="alert">
                <AlertCircle size={15} />
                <span>{download.error || t('下载失败，请重试')}</span>
              </div>
            )}

            {notice && <p className="source-pack-message" role="status">{notice}</p>}
            {error && <p className="alert alert-error" role="alert">{error}</p>}

            <div className="update-center-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!release || loading || speeding || downloading || starting || selectedCount === 0}
                onClick={startDownload}
              >
                <Download size={15} />{t(starting ? '正在准备下载…' : downloading ? '正在下载…' : downloadLabel)}
              </button>
              <button type="button" className="btn btn-outline" onClick={openReleasePage}>
                <Globe size={15} />{t('打开 GitHub 发布页')}
              </button>
            </div>
            {!selectedCount && !loading && (
              <p className="settings-hint update-no-mirror" role="status">{t('请至少勾选一个镜像源')}</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
