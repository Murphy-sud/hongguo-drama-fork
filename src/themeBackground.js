export const APPEARANCE_BACKGROUND_KEY = 'hongguo-experience-preview:appearance-background';
export const APPEARANCE_BACKGROUND_EVENT = 'hongguo-appearance-background-changed';
export const DEFAULT_OVERLAY_TRANSPARENCY = 55;
const MAX_BACKGROUND_DATA_URL_LENGTH = 6 * 1024 * 1024;

export function normalizeAppearanceBackground(value) {
  const source = value && typeof value === 'object' ? value : {};
  const rawImage = typeof source.image === 'string' ? source.image.trim() : '';
  const image = /^data:image\/[a-z0-9.+-]+;/i.test(rawImage) && rawImage.length <= MAX_BACKGROUND_DATA_URL_LENGTH ? rawImage : '';
  const rawTransparency = Number(source.overlayTransparency);
  const overlayTransparency = Number.isFinite(rawTransparency)
    ? Math.min(100, Math.max(0, Math.round(rawTransparency)))
    : DEFAULT_OVERLAY_TRANSPARENCY;
  return { image, overlayTransparency };
}

export function getAppearanceBackground() {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_BACKGROUND_KEY);
    if (!raw) return normalizeAppearanceBackground(null);
    return normalizeAppearanceBackground(JSON.parse(raw));
  } catch {
    return normalizeAppearanceBackground(null);
  }
}

export function applyAppearanceBackground(value) {
  const normalized = normalizeAppearanceBackground(value);
  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    if (normalized.image) {
      root.dataset.customBackground = 'true';
      root.style?.setProperty?.('--app-background-image', `url("${normalized.image}")`);
      root.style?.setProperty?.('--app-background-overlay-opacity', String((100 - normalized.overlayTransparency) / 100));
    } else {
      delete root.dataset.customBackground;
      root.style?.removeProperty?.('--app-background-image');
      root.style?.removeProperty?.('--app-background-overlay-opacity');
    }
  }
  notifyAppearanceBackground(normalized);
  return normalized;
}

function notifyAppearanceBackground(next) {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      const EventCtor = typeof CustomEvent === 'function' ? CustomEvent : null;
      if (EventCtor) window.dispatchEvent(new EventCtor(APPEARANCE_BACKGROUND_EVENT, { detail: next }));
      else {
        const event = typeof Event === 'function' ? new Event(APPEARANCE_BACKGROUND_EVENT) : null;
        if (event) window.dispatchEvent(event);
      }
    }
  } catch {}
}

export function setAppearanceBackground(value) {
  const normalized = normalizeAppearanceBackground(value);
  try {
    window.localStorage.setItem(APPEARANCE_BACKGROUND_KEY, JSON.stringify(normalized));
  } catch {
    throw new Error('背景图片保存失败：图片过大或本机存储空间不足，请缩小裁剪范围后重试');
  }
  applyAppearanceBackground(normalized);
  return normalized;
}

export function clearAppearanceBackground(overlayTransparency = DEFAULT_OVERLAY_TRANSPARENCY) {
  const normalized = normalizeAppearanceBackground({ image: '', overlayTransparency });
  try {
    window.localStorage.setItem(APPEARANCE_BACKGROUND_KEY, JSON.stringify(normalized));
  } catch {
    try { window.localStorage.removeItem(APPEARANCE_BACKGROUND_KEY); } catch {}
  }
  applyAppearanceBackground(normalized);
  return normalized;
}

export function initializeAppearanceBackground() {
  return applyAppearanceBackground(getAppearanceBackground());
}
