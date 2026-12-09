import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const RENDER_SCALE = 2;
const MAX_PAGE_PIXELS = 40_000_000;

export function parsePdfPageRange(range, pageCount) {
  if (!range) return Array.from({ length: pageCount }, (_, index) => index + 1);

  const pages = [];
  const seen = new Set();
  for (const part of String(range).split(',')) {
    const match = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!match) throw new Error(`Invalid PDF page range: ${range}`);

    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < start || end > pageCount) {
      throw new Error(`PDF page range must be between 1 and ${pageCount}`);
    }

    for (let page = start; page <= end; page += 1) {
      if (!seen.has(page)) {
        seen.add(page);
        pages.push(page);
      }
    }
  }
  return pages;
}

export async function renderPdfToPngFiles(filePath, settings, outputDir) {
  const [{ getDocument }, canvasModule] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('@napi-rs/canvas'),
  ]);
  if (!globalThis.DOMMatrix) globalThis.DOMMatrix = canvasModule.DOMMatrix;
  if (!globalThis.ImageData) globalThis.ImageData = canvasModule.ImageData;
  if (!globalThis.Path2D) globalThis.Path2D = canvasModule.Path2D;

  const data = new Uint8Array(await fs.readFile(filePath));
  const loadingTask = getDocument({
    data,
    disableFontFace: false,
    isEvalSupported: false,
    standardFontDataUrl: path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../node_modules/pdfjs-dist/standard_fonts/'
    ),
    useSystemFonts: true,
  });
  const document = await loadingTask.promise;

  try {
    const selectedPages = parsePdfPageRange(settings.range, document.numPages);
    const outputFiles = [];

    for (const pageNumber of selectedPages) {
      const page = await document.getPage(pageNumber);
      try {
        const viewport = page.getViewport({ scale: RENDER_SCALE });
        const width = Math.ceil(viewport.width);
        const height = Math.ceil(viewport.height);
        if (width * height > MAX_PAGE_PIXELS) {
          throw new Error(`PDF page ${pageNumber} is too large to render`);
        }

        const canvas = canvasModule.createCanvas(width, height);
        const context = canvas.getContext('2d');
        await page.render({ canvasContext: context, viewport }).promise;

        const outputPath = path.join(outputDir, `page-${pageNumber}.png`);
        await fs.writeFile(outputPath, canvas.toBuffer('image/png'));
        outputFiles.push(outputPath);
      } finally {
        page.cleanup();
      }
    }

    return outputFiles;
  } finally {
    await loadingTask.destroy();
  }
}
