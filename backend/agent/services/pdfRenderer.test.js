import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { parsePdfPageRange, renderPdfToPngFiles } from './pdfRenderer.js';

function createPdf(pageCount) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from(
      { length: pageCount },
      (_, index) => `${index + 3} 0 R`
    ).join(' ')}] /Count ${pageCount} >>`,
    ...Array.from(
      { length: pageCount },
      (_, index) =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents ${
          pageCount + index + 3
        } 0 R >>`
    ),
    ...Array.from(
      { length: pageCount },
      () => {
        const content = 'BT /F1 18 Tf 50 700 Td (PDF text sample 123) Tj ET';
        return `<< /Length ${Buffer.byteLength(content, 'binary')} >>\nstream\n${content}\nendstream`;
      }
    ),
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf, 'binary'));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'binary');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'binary');
}

test('selects and de-duplicates PDF page ranges', () => {
  assert.deepEqual(parsePdfPageRange('', 4), [1, 2, 3, 4]);
  assert.deepEqual(parsePdfPageRange('3,1-2,2', 4), [3, 1, 2]);
});

test('rejects invalid and out-of-document PDF page ranges', () => {
  assert.throws(() => parsePdfPageRange('3-1', 4), /must be between/);
  assert.throws(() => parsePdfPageRange('1,5', 4), /must be between/);
  assert.throws(() => parsePdfPageRange('1,x', 4), /Invalid PDF page range/);
});

test('renders selected PDF pages to PNG files without an external PDF reader', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-renderer-test-'));
  const pdfPath = path.join(tempDir, 'sample.pdf');
  const outputDir = path.join(tempDir, 'pages');
  await fs.mkdir(outputDir);
  await fs.writeFile(pdfPath, createPdf(3));

  try {
    const files = await renderPdfToPngFiles(pdfPath, { range: '1,3' }, outputDir);
    assert.equal(files.length, 2);
    const canvasModule = await import('@napi-rs/canvas');
    for (const file of files) {
      const png = await fs.readFile(file);
      assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const image = await canvasModule.loadImage(file);
      const canvas = canvasModule.createCanvas(image.width, image.height);
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      assert.ok(
        pixels.some((channel, index) => index % 4 === 0 && channel < 240),
        'rendered PDF page should contain visible text'
      );
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
