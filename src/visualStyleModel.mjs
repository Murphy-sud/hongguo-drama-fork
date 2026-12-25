export const MIN_CROP_SIZE = 0.05;

export function normalizeCrop(value) {
  const source = value && typeof value === 'object' ? value : {};
  const clamp = (number, fallback) => {
    const parsed = Number(number);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const width = Math.min(1, Math.max(MIN_CROP_SIZE, clamp(source.w, 1)));
  const height = Math.min(1, Math.max(MIN_CROP_SIZE, clamp(source.h, 1)));
  const x = Math.min(1 - width, Math.max(0, clamp(source.x, 0)));
  const y = Math.min(1 - height, Math.max(0, clamp(source.y, 0)));
  return { x, y, w: width, h: height };
}

export function updateCropRect(startCrop, mode, dx, dy) {
  const start = normalizeCrop(startCrop);
  const deltaX = Number(dx) || 0;
  const deltaY = Number(dy) || 0;
  if (mode === 'move') {
    return normalizeCrop({
      x: Math.min(1 - start.w, Math.max(0, start.x + deltaX)),
      y: Math.min(1 - start.h, Math.max(0, start.y + deltaY)),
      w: start.w,
      h: start.h,
    });
  }
  let { x, y, w, h } = start;
  const right = x + w;
  const bottom = y + h;
  if (mode.includes('w')) {
    const nextX = Math.min(right - MIN_CROP_SIZE, Math.max(0, x + deltaX));
    w = right - nextX;
    x = nextX;
  }
  if (mode.includes('e')) {
    w = Math.min(1 - x, Math.max(MIN_CROP_SIZE, w + deltaX));
  }
  if (mode.includes('n')) {
    const nextY = Math.min(bottom - MIN_CROP_SIZE, Math.max(0, y + deltaY));
    h = bottom - nextY;
    y = nextY;
  }
  if (mode.includes('s')) {
    h = Math.min(1 - y, Math.max(MIN_CROP_SIZE, h + deltaY));
  }
  return normalizeCrop({ x, y, w, h });
}

export function centeredCropForAspect(naturalWidth, naturalHeight, aspect) {
  const width = Math.max(1, Number(naturalWidth) || 1);
  const height = Math.max(1, Number(naturalHeight) || 1);
  const ratio = Number(aspect);
  if (!Number.isFinite(ratio) || ratio <= 0) return { x: 0, y: 0, w: 1, h: 1 };
  const imageRatio = width / height;
  let cropWidth = 1;
  let cropHeight = 1;
  if (imageRatio > ratio) cropWidth = ratio / imageRatio;
  else cropHeight = imageRatio / ratio;
  return normalizeCrop({
    x: (1 - cropWidth) / 2,
    y: (1 - cropHeight) / 2,
    w: cropWidth,
    h: cropHeight,
  });
}

export function fitDisplaySize(naturalWidth, naturalHeight, maxWidth, maxHeight) {
  const width = Math.max(1, Number(naturalWidth) || 1);
  const height = Math.max(1, Number(naturalHeight) || 1);
  const limitWidth = Math.max(1, Number(maxWidth) || width);
  const limitHeight = Math.max(1, Number(maxHeight) || height);
  const scale = Math.min(1, limitWidth / width, limitHeight / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function makeCropRect(naturalWidth, naturalHeight, crop) {
  const width = Math.max(1, Number(naturalWidth) || 1);
  const height = Math.max(1, Number(naturalHeight) || 1);
  const normalized = normalizeCrop(crop);
  const x = Math.max(0, Math.min(width - 1, Math.round(normalized.x * width)));
  const y = Math.max(0, Math.min(height - 1, Math.round(normalized.y * height)));
  const cropWidth = Math.max(1, Math.min(width - x, Math.round(normalized.w * width)));
  const cropHeight = Math.max(1, Math.min(height - y, Math.round(normalized.h * height)));
  return { x, y, width: cropWidth, height: cropHeight };
}

export function computeCropOutputSize(cropWidth, cropHeight, maxSide) {
  const width = Math.max(1, Number(cropWidth) || 1);
  const height = Math.max(1, Number(cropHeight) || 1);
  const limit = Math.max(1, Number(maxSide) || 1);
  const scale = Math.min(1, limit / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
