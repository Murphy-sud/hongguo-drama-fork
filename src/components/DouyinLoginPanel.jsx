import React, { useCallback, useEffect, useState } from 'react';
import { t, useLanguage } from '../i18n';
import { Check, AlertCircle, RefreshCw, Lock, Trash2 } from './icons';
import './Settings.css';

function formatSavedTime(value) {
  const time = Number(value) || 0;
  if (!time) return '';
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return '';
  try { return date.toLocaleString(); } catch (_) { return date.toISOString(); }
}

export default function DouyinLoginPanel({ compact = false } = {}) {
  useLanguage();
  const api = window.electronAPI;
  const [status, setStatus] = useState(null);
  const [cookieInput, setCookieInput] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!api?.douyinLoginStatus) return;
    try {
      const res = await api.douyinLoginStatus();
      if (res?.success) setStatus(res);
      else if (res?.error) setError(String(res.error));
    } catch (err) {
      setError(String(err?.message || t('读取抖音登录状态失败')));
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    let off = null;
    try {
      off = api?.onDouyinLoginStatus?.(next => {
        if (next && typeof next === 'object' && next.success !== false) setStatus(next);
      });
    } catch (_) {}
    return () => { try { off?.(); } catch (_) {} };
  }, [api, refresh]);

  const runAction = async (key, action, successMessage) => {
    if (busy) return;
    setBusy(key);
    setNotice('');
    setError('');
    try {
      const res = await action();
      if (!res || res.success === false) throw new Error(res?.error || t('操作失败，请重试'));
      setStatus(res);
      setNotice(successMessage ? successMessage(res) : '');
      return res;
    } catch (err) {
      setError(String(err?.message || t('操作失败，请重试')));
      return null;
    } finally {
      setBusy('');
    }
  };

  const importCookie = async () => {
    const cookie = cookieInput.trim();
    if (!cookie) {
      setError(t('请粘贴抖音 Cookie'));
      return;
    }
    const res = await runAction('import', () => api.douyinLoginImport({ cookie }), result => (
      result.warning ? String(result.warning) : t('已保存并应用抖音 Cookie 登录')
    ));
    if (res) setCookieInput('');
  };

  const syncFromWeb = () => {
    void runAction('sync', () => api.douyinLoginSync(), () => t('已从内嵌抖音网页同步并加密保存登录信息'));
  };
  const applySaved = () => {
    void runAction('apply', () => api.douyinLoginApply(), () => t('已重新应用保存的抖音 Cookie 登录'));
  };
  const clearSaved = () => {
    void runAction('clear', () => api.douyinLoginClear({ logout: false }), () => t('已清除保存的抖音登录信息'));
  };
  const logoutDouyin = () => {
    const message = t('确定退出抖音登录并清除内嵌网页 Cookie 与已保存的登录信息吗？');
    if (typeof window.confirm === 'function' && !window.confirm(message)) return;
    void runAction('logout', () => api.douyinLoginClear({ logout: true }), () => t('已退出抖音登录并清除保存的登录信息'));
  };

  const signedIn = status?.signedIn === true;
  const saved = status?.saved === true;
  const busyAny = Boolean(busy);
  const encryptionUnavailable = status && status.encryptionAvailable === false;
  const statusTitle = signedIn
    ? t('内嵌抖音网页已登录')
    : (saved ? t('已保存登录信息，等待应用') : t('未登录抖音账号'));
  const detailText = status
    ? t('会话 Cookie {0} 个 · 已保存 {1} 个', [Number(status.cookieCount) || 0, Number(status.savedCookieCount) || 0])
    : t('正在读取抖音登录状态…');
  const savedTime = status?.savedAt ? formatSavedTime(status.savedAt) : '';
  const warningText = error || notice || (encryptionUnavailable
    ? t('系统安全存储不可用，无法加密保存登录信息')
    : (status?.warning ? String(status.warning) : (status && status.autoSave === false ? t('自动保存已关闭，仅保留当前会话') : '')));
  const warningIsError = Boolean(error) || encryptionUnavailable;

  if (compact) {
    return (
      <div className="douyin-login-compact">
        <div className="douyin-login-status-row">
          <span className={`proxy-dot ${signedIn ? 'proxy-dot-on' : 'proxy-dot-off'}`} />
          <span className="douyin-login-status-copy">
            <strong>{statusTitle}</strong>
            <small>{detailText}{savedTime ? ` · ${t('保存于 {0}', [savedTime])}` : ''}</small>
          </span>
        </div>
        <div className="douyin-login-actions">
          <button type="button" className="btn btn-outline btn-sm" disabled={busyAny || !api?.douyinLoginSync} onClick={syncFromWeb}>
            <RefreshCw size={14} />{t(busy === 'sync' ? '同步中…' : '同步当前登录')}
          </button>
          {saved && (
            <button type="button" className="btn btn-outline btn-sm" disabled={busyAny} onClick={applySaved}>
              <Lock size={14} />{t('应用已保存登录')}
            </button>
          )}
          {saved && (
            <button type="button" className="btn btn-outline btn-sm" disabled={busyAny} onClick={clearSaved}>
              <Trash2 size={14} />{t('清除已保存登录')}
            </button>
          )}
        </div>
        {warningText && (
          <p className={`douyin-login-message ${warningIsError ? 'is-error' : ''}`} role={warningIsError ? 'alert' : 'status'}>
            {warningIsError ? <AlertCircle size={14} /> : <Check size={14} />}
            <span>{warningText}</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="douyin-login-panel">
      <div className="diag-tools-head douyin-login-head">
        <div className="diag-tools-head-copy">
          <strong>{t('抖音 Cookie 登录')}</strong>
          <small>{t('使用本人抖音网页 Cookie 登录内嵌网页；登录信息由系统安全存储加密，可随便携资料迁移，AI 诊断可通过 douyin_cookielogin 重新应用。')}</small>
        </div>
        <div className="douyin-login-status-row">
          <span className={`proxy-dot ${signedIn ? 'proxy-dot-on' : 'proxy-dot-off'}`} />
          <span className="douyin-login-status-copy">
            <strong>{statusTitle}</strong>
            <small>{detailText}{savedTime ? ` · ${t('保存于 {0}', [savedTime])}` : ''}</small>
          </span>
        </div>
      </div>

      <label className="settings-label douyin-login-label" htmlFor="douyin-cookie-input">{t('粘贴抖音 Cookie（Cookie 请求头或 name=value; ...）')}</label>
      <textarea
        id="douyin-cookie-input"
        className="input-field douyin-cookie-input"
        rows={3}
        spellCheck={false}
        value={cookieInput}
        disabled={busyAny}
        placeholder="sessionid=...; sessionid_ss=...; ttwid=..."
        onChange={event => setCookieInput(event.target.value)}
      />
      <p className="settings-hint">{t('只支持粘贴你本人正常登录后浏览器中的抖音 Cookie；Cookie 仅保存在本机并由系统安全存储加密，不会发送给 AI 模型。')}</p>

      <div className="douyin-login-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={busyAny || !cookieInput.trim()} onClick={importCookie}>
          <Check size={14} />{t(busy === 'import' ? '登录中…' : '保存并登录')}
        </button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busyAny || !api?.douyinLoginSync} onClick={syncFromWeb}>
          <RefreshCw size={14} />{t(busy === 'sync' ? '同步中…' : '从内嵌网页同步')}
        </button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busyAny || !saved} onClick={applySaved}>
          <Lock size={14} />{t('重新应用已保存登录')}
        </button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busyAny || !saved} onClick={clearSaved}>
          <Trash2 size={14} />{t('清除已保存登录')}
        </button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busyAny || (!signedIn && !saved)} onClick={logoutDouyin}>
          {t('退出抖音登录')}
        </button>
      </div>

      {warningText && (
        <p className={`douyin-login-message ${warningIsError ? 'is-error' : ''}`} role={warningIsError ? 'alert' : 'status'}>
          {warningIsError ? <AlertCircle size={14} /> : <Check size={14} />}
          <span>{warningText}</span>
        </p>
      )}
    </div>
  );
}
