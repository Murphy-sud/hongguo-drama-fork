import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import { getThemePreference, setThemePreference } from '../theme';
import {
  getAppearanceBackground,
  applyAppearanceBackground,
  setAppearanceBackground,
  clearAppearanceBackground,
} from '../themeBackground';
import {
  fitDisplaySize,
  makeCropRect,
  computeCropOutputSize,
  updateCropRect,
  centeredCropForAspect,
} from '../visualStyleModel.mjs';
import { Image as ImageIcon, Folder, Trash2, Check, X, RefreshCw, Sun, Moon, Edit3 } from './icons';
import './VisualStyle.css';

const THEME_CHOICES = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];
const CROP_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CROP_PRESETS = [
  { value: 0, label: '整图' },
  { value: 16 / 9, label: '16:9' },
  { value: 4 / 3, label: '4:3' },
  { value: 1, label: '1:1' },
];
const CROP_SOURCE_MAX_BYTES = 25 * 1024 * 1024;
const MAX_STORED_IMAGE_LENGTH = 3_200_000;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片解析失败，请选择其他图片'));
    image.src = src;
  });
}

async function exportCroppedImage(src, naturalWidth, naturalHeight, crop) {
  const image = await loadImage(src);
  const rect = makeCropRect(naturalWidth, naturalHeight, crop);
  let lastDataUrl = '';
  const attempts = [
    [1920, 0.86],
    [1600, 0.84],
    [1280, 0.82],
    [1024, 0.8],
    [768, 0.78],
    [512, 0.75],
  ];
  for (const [maxSide, quality] of attempts) {
    const size = computeCropOutputSize(rect.width, rect.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('裁剪失败，请重试');
    try { context.imageSmoothingQuality = 'high'; } catch {}
    context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, size.width, size.height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    lastDataUrl = dataUrl;
    if (dataUrl.length <= MAX_STORED_IMAGE_LENGTH) return dataUrl;
  }
  return lastDataUrl;
}

export default function VisualStyle({ active = true }) {
  useLanguage();
  const [themePreference, setThemePreferenceState] = useState(() => getThemePreference());
  const [background, setBackground] = useState(() => getAppearanceBackground());
  const backgroundRef = useRef(background);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cropSession, setCropSession] = useState(null);
  const [crop, setCrop] = useState({ x: 0, y: 0, w: 1, h: 1 });
  const [cropDrag, setCropDrag] = useState(null);
  const cropStageRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    backgroundRef.current = background;
  }, [background]);

  useEffect(() => {
    if (!active) return undefined;
    setThemePreferenceState(getThemePreference());
    const next = getAppearanceBackground();
    backgroundRef.current = next;
    setBackground(next);
    setError('');
    return undefined;
  }, [active]);

  useEffect(() => {
    if (!cropSession) return undefined;
    const handleKeyDown = event => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        setCropSession(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cropSession, busy]);

  useEffect(() => {
    if (!cropDrag) return undefined;
    const handleMove = event => {
      const { mode, startX, startY, rectWidth, rectHeight, startCrop } = cropDrag;
      const dx = rectWidth ? (event.clientX - startX) / rectWidth : 0;
      const dy = rectHeight ? (event.clientY - startY) / rectHeight : 0;
      setCrop(updateCropRect(startCrop, mode, dx, dy));
    };
    const stop = () => setCropDrag(null);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', stop, { once: true });
    window.addEventListener('pointercancel', stop, { once: true });
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [cropDrag]);

  const persistBackground = next => {
    try {
      const saved = setAppearanceBackground(next);
      backgroundRef.current = saved;
      setBackground(saved);
      setError('');
      return true;
    } catch (saveError) {
      setError(t(saveError?.message || '背景图片保存失败：图片过大或本机存储空间不足，请缩小裁剪范围后重试'));
      return false;
    }
  };

  const selectTheme = value => {
    try {
      setThemePreference(value);
      setThemePreferenceState(value);
      setError('');
    } catch {
      setError(t('操作失败，请重试'));
    }
  };

  const openCropEditor = async src => {
    setBusy(true);
    setError('');
    try {
      const image = await loadImage(src);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片尺寸无效');
      setCropSession({ src, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight });
      setCrop({ x: 0, y: 0, w: 1, h: 1 });
    } catch (cropError) {
      setError(t(cropError?.message || '图片解析失败，请选择其他图片'));
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = event => {
    const file = event.target.files?.[0];
    try { event.target.value = ''; } catch {}
    if (!file) return;
    if (!/^image\//i.test(String(file.type || ''))) {
      setError(t('请选择图片文件'));
      return;
    }
    if (Number(file.size) > CROP_SOURCE_MAX_BYTES) {
      setError(t('图片文件过大，请选择 25MB 以内的图片'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setError(t('读取图片失败，请重试'));
    reader.onload = () => {
      const src = String(reader.result || '');
      if (!/^data:image\//i.test(src)) {
        setError(t('读取图片失败，请重试'));
        return;
      }
      void openCropEditor(src);
    };
    reader.readAsDataURL(file);
  };

  const applyCropPreset = aspect => {
    if (!cropSession) return;
    setCrop(centeredCropForAspect(cropSession.naturalWidth, cropSession.naturalHeight, aspect));
  };

  const startCropDrag = (event, mode) => {
    if (busy || !cropSession) return;
    const rect = cropStageRef.current?.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return;
    event.preventDefault();
    event.stopPropagation();
    setCropDrag({
      mode,
      startX: event.clientX,
      startY: event.clientY,
      rectWidth: rect.width,
      rectHeight: rect.height,
      startCrop: crop,
    });
  };

  const confirmCrop = async () => {
    if (!cropSession || busy) return;
    setBusy(true);
    setError('');
    try {
      const image = await exportCroppedImage(cropSession.src, cropSession.naturalWidth, cropSession.naturalHeight, crop);
      if (!/^data:image\//i.test(image || '')) throw new Error('裁剪失败，请重试');
      const saved = persistBackground({
        image,
        overlayTransparency: backgroundRef.current.overlayTransparency,
      });
      if (saved) setCropSession(null);
    } catch (cropError) {
      setError(t(cropError?.message || '裁剪失败，请重试'));
    } finally {
      setBusy(false);
    }
  };

  const changeOverlay = event => {
    const value = Number(event.target.value);
    const next = {
      image: backgroundRef.current.image,
      overlayTransparency: Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : backgroundRef.current.overlayTransparency,
    };
    backgroundRef.current = next;
    setBackground(next);
    applyAppearanceBackground(next);
  };

  const commitOverlay = () => {
    try {
      const saved = setAppearanceBackground(backgroundRef.current);
      backgroundRef.current = saved;
      setBackground(saved);
      setError('');
    } catch (saveError) {
      setError(t(saveError?.message || '背景图片保存失败：图片过大或本机存储空间不足，请缩小裁剪范围后重试'));
    }
  };

  const removeBackground = () => {
    setError('');
    const saved = clearAppearanceBackground(backgroundRef.current.overlayTransparency);
    backgroundRef.current = saved;
    setBackground(saved);
  };

  const recrop = () => {
    if (backgroundRef.current.image) void openCropEditor(backgroundRef.current.image);
  };

  const display = cropSession
    ? fitDisplaySize(cropSession.naturalWidth, cropSession.naturalHeight, 680, 440)
    : null;
  const cropPixelWidth = cropSession ? Math.max(1, Math.round(crop.w * cropSession.naturalWidth)) : 0;
  const cropPixelHeight = cropSession ? Math.max(1, Math.round(crop.h * cropSession.naturalHeight)) : 0;
  const hasBackground = Boolean(background.image);

  return (
    <>
      <div className="visual-style-page">
        <header className="visual-style-header">
          <h2>{t('视觉风格')}</h2>
          <p className="page-description">{t('自定义界面主题、背景图片、覆盖透明度和裁剪范围。')}</p>
        </header>
        {error && !cropSession && <p className="alert alert-error" role="alert">{error}</p>}

        <section className="visual-style-card" aria-label={t('主题模式')}>
          <div className="visual-style-section-head">
            <strong>{t('主题模式')}</strong>
            <span>{t('立即生效并自动保存。跟随系统时，外观会随系统切换。')}</span>
          </div>
          <div className="visual-style-theme-options" role="radiogroup" aria-label={t('主题模式')}>
            {THEME_CHOICES.map(choice => (
              <button
                key={choice.value}
                type="button"
                role="radio"
                aria-checked={themePreference === choice.value}
                className={`visual-style-theme-option${themePreference === choice.value ? ' active' : ''}`}
                onClick={() => selectTheme(choice.value)}
              >
                {choice.value === 'light' ? <Sun size={16} /> : choice.value === 'dark' ? <Moon size={16} /> : <RefreshCw size={16} />}
                <span>{t(choice.label)}</span>
                {themePreference === choice.value && <Check size={15} />}
              </button>
            ))}
          </div>
        </section>

        <section className="visual-style-card" aria-label={t('背景图片')}>
          <div className="visual-style-section-head">
            <strong>{t('背景图片')}</strong>
            <span>{t('选择图片后可拖动裁剪区域，并设置覆盖透明度。')}</span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="visual-style-file-input"
            aria-label={t('选择背景图片')}
            onChange={handleFileChange}
          />
          <div className="visual-style-background-body">
            <div
              className={`visual-style-preview${hasBackground ? ' has-image' : ''}`}
              style={hasBackground ? { backgroundImage: `url("${background.image}")` } : undefined}
            >
              {hasBackground ? (
                <>
                  <div className="visual-style-preview-overlay" style={{ opacity: (100 - background.overlayTransparency) / 100 }} />
                  <span className="visual-style-preview-label">{t('背景预览')}</span>
                </>
              ) : (
                <div className="visual-style-preview-empty">
                  <ImageIcon size={30} />
                  <span>{t('当前未设置背景图片。')}</span>
                </div>
              )}
            </div>
            <div className="visual-style-background-controls">
              <div className="visual-style-button-row">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                  <Folder size={15} /><span>{t(hasBackground ? '更换背景图片' : '选择背景图片')}</span>
                </button>
                {hasBackground && (
                  <button type="button" className="btn btn-outline" disabled={busy} onClick={recrop}>
                    <Edit3 size={15} /><span>{t('重新裁剪')}</span>
                  </button>
                )}
                {hasBackground && (
                  <button type="button" className="btn btn-outline" disabled={busy} onClick={removeBackground}>
                    <Trash2 size={15} /><span>{t('移除背景')}</span>
                  </button>
                )}
              </div>
              <div className="visual-style-slider-row">
                <label className="visual-style-slider-label" htmlFor="visual-style-overlay">
                  <span>{t('覆盖透明度')}</span>
                  <output>{background.overlayTransparency}%</output>
                </label>
                <input
                  id="visual-style-overlay"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={background.overlayTransparency}
                  disabled={busy || !hasBackground}
                  onChange={changeOverlay}
                  onPointerUp={commitOverlay}
                  onTouchEnd={commitOverlay}
                  onKeyUp={commitOverlay}
                  onBlur={commitOverlay}
                />
                <p className="visual-style-hint">{t('100% 完全透明，背景图不被遮罩；0% 完全不透明，仅显示主题底色。')}</p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {cropSession && display && (
        <div className="visual-style-crop-mask" role="dialog" aria-modal="true" aria-label={t('自定义裁剪')}>
          <div className="visual-style-crop-modal">
            <header className="visual-style-crop-head">
              <strong>{t('自定义裁剪')}</strong>
              <button type="button" className="icon-btn" aria-label={t('取消')} disabled={busy} onClick={() => setCropSession(null)}>
                <X size={18} />
              </button>
            </header>
            <p className="visual-style-hint">{t('拖动裁剪框移动区域，拖动边缘或四角调整大小。')}</p>
            <div className="visual-style-crop-presets" role="group" aria-label={t('常用裁剪比例')}>
              {CROP_PRESETS.map(preset => (
                <button key={preset.label} type="button" className="btn-chip" disabled={busy}
                  onClick={() => applyCropPreset(preset.value)}>
                  {preset.value === 0 ? t(preset.label) : preset.label}
                </button>
              ))}
              <span className="visual-style-crop-size">{t('裁剪尺寸：{0} × {1}', [cropPixelWidth, cropPixelHeight])}</span>
            </div>
            <div className="visual-style-crop-stage-wrap">
              <div className="visual-style-crop-stage" ref={cropStageRef} style={{ width: display.width, height: display.height }}>
                <img src={cropSession.src} alt="" draggable={false} />
                <div
                  className="visual-style-crop-shade"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.w * 100}%`,
                    height: `${crop.h * 100}%`,
                  }}
                  onPointerDown={event => startCropDrag(event, 'move')}
                >
                  {CROP_HANDLES.map(mode => (
                    <span
                      key={mode}
                      className={`visual-style-crop-handle visual-style-crop-handle-${mode}`}
                      onPointerDown={event => startCropDrag(event, mode)}
                    />
                  ))}
                </div>
              </div>
            </div>
            {error && <p className="alert alert-error" role="alert">{error}</p>}
            <footer className="visual-style-crop-actions">
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setCropSession(null)}>{t('取消')}</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={confirmCrop}>
                {busy ? t('正在处理图片…') : t('应用裁剪')}
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
