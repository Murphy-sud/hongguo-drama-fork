import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_CROP_SIZE,
  normalizeCrop,
  updateCropRect,
  centeredCropForAspect,
  fitDisplaySize,
  makeCropRect,
  computeCropOutputSize,
} from '../../visualStyleModel.mjs';
import {
  APPEARANCE_BACKGROUND_KEY,
  APPEARANCE_BACKGROUND_EVENT,
  DEFAULT_OVERLAY_TRANSPARENCY,
  normalizeAppearanceBackground,
  getAppearanceBackground,
  applyAppearanceBackground,
  setAppearanceBackground,
  clearAppearanceBackground,
} from '../../themeBackground.js';

test('crop helpers clamp movement and resizing inside the image', () => {
  const base = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  assert.deepEqual(updateCropRect(base, 'move', 0.4, 0.4), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  assert.deepEqual(updateCropRect(base, 'move', -1, -1), { x: 0, y: 0, w: 0.5, h: 0.5 });
  const shrunk = updateCropRect(base, 'se', -0.45, -0.45);
  assert.equal(shrunk.x, 0.2);
  assert.equal(shrunk.y, 0.2);
  assert.ok(Math.abs(shrunk.w - MIN_CROP_SIZE) < 1e-9);
  assert.ok(Math.abs(shrunk.h - MIN_CROP_SIZE) < 1e-9);
  const northwest = updateCropRect(base, 'nw', 0.1, 0.1);
  for (const [key, value] of Object.entries({ x: 0.3, y: 0.3, w: 0.4, h: 0.4 })) {
    assert.ok(Math.abs(northwest[key] - value) < 1e-9, key);
  }
  const normalized = normalizeCrop({ x: -2, y: 2, w: 0.8, h: 0.8 });
  assert.equal(normalized.x, 0);
  assert.equal(normalized.w, 0.8);
  assert.equal(normalized.h, 0.8);
  assert.ok(Math.abs(normalized.y - 0.2) < 1e-9);
});

test('centered aspect presets fit inside the image without stretching', () => {
  const wide = centeredCropForAspect(1920, 1080, 1);
  assert.equal(wide.h, 1);
  assert.ok(Math.abs(wide.w - 1080 / 1920) < 1e-9);
  assert.ok(Math.abs(wide.x - (1 - wide.w) / 2) < 1e-9);
  const tall = centeredCropForAspect(1080, 1920, 16 / 9);
  assert.equal(tall.w, 1);
  assert.ok(Math.abs(tall.h - (1080 / 1920) / (16 / 9)) < 1e-9);
  assert.deepEqual(centeredCropForAspect(800, 600, 0), { x: 0, y: 0, w: 1, h: 1 });
});

test('display size, pixel crop rect and output size preserve aspect ratio', () => {
  assert.deepEqual(fitDisplaySize(1920, 1080, 680, 440), { width: 680, height: 383 });
  assert.deepEqual(fitDisplaySize(800, 1600, 680, 440), { width: 220, height: 440 });
  assert.deepEqual(makeCropRect(1000, 500, { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }), { x: 100, y: 100, width: 500, height: 200 });
  assert.deepEqual(computeCropOutputSize(3840, 2160, 1920), { width: 1920, height: 1080 });
  assert.deepEqual(computeCropOutputSize(500, 300, 1920), { width: 500, height: 300 });
});

test('appearance background normalizes, persists, applies and clears root variables', () => {
  const storage = new Map();
  const attributes = new Map();
  const styles = new Map();
  const events = [];
  const previous = { window: globalThis.window, document: globalThis.document, CustomEvent: globalThis.CustomEvent };
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  globalThis.window = {
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => { storage.set(key, String(value)); },
      removeItem: key => { storage.delete(key); },
    },
    dispatchEvent: event => { events.push(event); return true; },
  };
  globalThis.document = {
    documentElement: {
      dataset: new Proxy({}, {
        get: (_target, key) => attributes.get(String(key)),
        set: (_target, key, value) => { attributes.set(String(key), value); return true; },
        deleteProperty: (_target, key) => { attributes.delete(String(key)); return true; },
      }),
      style: {
        setProperty: (key, value) => { styles.set(key, value); },
        removeProperty: key => { styles.delete(key); },
      },
    },
  };
  try {
    assert.deepEqual(normalizeAppearanceBackground({ image: 'javascript:alert(1)', overlayTransparency: 200 }), { image: '', overlayTransparency: 100 });
    assert.deepEqual(normalizeAppearanceBackground({ image: 'data:image/png;base64,AAAA', overlayTransparency: -5 }), { image: 'data:image/png;base64,AAAA', overlayTransparency: 0 });
    assert.equal(getAppearanceBackground().overlayTransparency, DEFAULT_OVERLAY_TRANSPARENCY);
    assert.equal(getAppearanceBackground().image, '');

    const saved = setAppearanceBackground({ image: 'data:image/jpeg;base64,QUJD', overlayTransparency: 30 });
    assert.deepEqual(saved, { image: 'data:image/jpeg;base64,QUJD', overlayTransparency: 30 });
    assert.equal(JSON.parse(storage.get(APPEARANCE_BACKGROUND_KEY)).overlayTransparency, 30);
    assert.equal(attributes.get('customBackground'), 'true');
    assert.equal(styles.get('--app-background-image'), 'url("data:image/jpeg;base64,QUJD")');
    assert.equal(styles.get('--app-background-overlay-opacity'), '0.7');
    assert.equal(events.at(-1).type, APPEARANCE_BACKGROUND_EVENT);
    assert.deepEqual(events.at(-1).detail, saved);

    applyAppearanceBackground({ image: saved.image, overlayTransparency: 100 });
    assert.equal(styles.get('--app-background-overlay-opacity'), '0');

    const cleared = clearAppearanceBackground(25);
    assert.deepEqual(cleared, { image: '', overlayTransparency: 25 });
    assert.equal(attributes.has('customBackground'), false);
    assert.equal(styles.has('--app-background-image'), false);
  } finally {
    globalThis.window = previous.window;
    globalThis.document = previous.document;
    globalThis.CustomEvent = previous.CustomEvent;
  }
});
