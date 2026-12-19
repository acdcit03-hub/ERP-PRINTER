import assert from 'node:assert/strict';
import test from 'node:test';
import { clampZoom, layoutPrintedImage, needsExactPrintLayout } from './printLayout.js';

test('clamps zoom to the dashboard range', () => {
  assert.equal(clampZoom(50), 50);
  assert.equal(clampZoom(5), 10);
  assert.equal(clampZoom(900), 400);
  assert.equal(clampZoom('nope'), 100);
});

test('fits a landscape image on the page, then applies 50% zoom', () => {
  const fitted = layoutPrintedImage({
    imageWidth: 1600,
    imageHeight: 900,
    boundsWidth: 800,
    boundsHeight: 1100,
    scale: 'fit',
    zoom: 100,
  });
  const zoomed = layoutPrintedImage({
    imageWidth: 1600,
    imageHeight: 900,
    boundsWidth: 800,
    boundsHeight: 1100,
    scale: 'fit',
    zoom: 50,
  });

  assert.equal(Math.round(fitted.width), 800);
  assert.equal(Math.round(zoomed.width), 400);
  assert.equal(Math.round(zoomed.height), Math.round(fitted.height / 2));
  assert.equal(Math.round(zoomed.x), 200);
  assert.ok(zoomed.y > fitted.y);
});

test('requires the native layout path when zoom is not 100%', () => {
  assert.equal(needsExactPrintLayout({ zoom: 50, scale: 'fit' }), true);
  assert.equal(needsExactPrintLayout({ zoom: 100, scale: 'fit' }), false);
  assert.equal(needsExactPrintLayout({ zoom: 100, scale: 'actual' }), true);
});
