/** Match dashboard preview: fit/contain or actual size, then apply Zoom %. */

export function clampZoom(zoom) {
  const value = Number(zoom);
  if (!Number.isFinite(value)) return 100;
  return Math.min(400, Math.max(10, Math.round(value)));
}

export function needsExactPrintLayout(settings = {}) {
  return clampZoom(settings.zoom) !== 100 || settings.scale === 'actual' || settings.scale === 'custom';
}

export function layoutPrintedImage({
  imageWidth,
  imageHeight,
  boundsLeft = 0,
  boundsTop = 0,
  boundsWidth,
  boundsHeight,
  scale = 'fit',
  zoom = 100,
  imageDpiX = 96,
  imageDpiY = 96,
}) {
  const widthPx = Math.max(1, Number(imageWidth) || 1);
  const heightPx = Math.max(1, Number(imageHeight) || 1);
  const factor = clampZoom(zoom) / 100;
  let width;
  let height;

  if (scale === 'actual') {
    width = (widthPx / Math.max(1, Number(imageDpiX) || 96)) * 100 * factor;
    height = (heightPx / Math.max(1, Number(imageDpiY) || 96)) * 100 * factor;
  } else {
    const fit = Math.min(boundsWidth / widthPx, boundsHeight / heightPx);
    width = widthPx * fit * factor;
    height = heightPx * fit * factor;
  }

  return {
    x: boundsLeft + (boundsWidth - width) / 2,
    y: boundsTop + (boundsHeight - height) / 2,
    width,
    height,
  };
}
