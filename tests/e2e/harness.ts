// Test-only page (served by the Vite dev server, not part of the build). Rasterizes a saved PDF with pdf.js
// so end-to-end tests can check that items land where they were on screen.
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { InspectRequest, InspectResult } from './types';

GlobalWorkerOptions.workerSrc = workerUrl;

async function inspectPdf(b64: string, req: InspectRequest): Promise<InspectResult> {
  const bin = atob(b64);
  const data = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
  const pdf = await getDocument({
    data,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
  }).promise;
  const scale = req.scale ?? 2;
  const pages: InspectResult['pages'] = [];
  const canvases = new Map<number, CanvasRenderingContext2D>();
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    pages.push({ w: vp.width, h: vp.height, rotate: page.rotate });
  }
  const ctxFor = async (i: number) => {
    let ctx = canvases.get(i);
    if (ctx) return ctx;
    const page = await pdf.getPage(i + 1);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width);
    c.height = Math.ceil(vp.height);
    ctx = c.getContext('2d', { willReadFrequently: true })!;
    await page.render({ canvas: c, viewport: vp }).promise;
    canvases.set(i, ctx);
    return ctx;
  };
  const samples: InspectResult['samples'] = [];
  for (const s of req.samples ?? []) {
    const ctx = await ctxFor(s.page);
    const r = s.radius ?? 1;
    const d = ctx.getImageData(
      Math.round(s.x * scale) - r,
      Math.round(s.y * scale) - r,
      2 * r + 1,
      2 * r + 1,
    ).data;
    const sum = [0, 0, 0];
    let minLum = 255;
    for (let k = 0; k < d.length; k += 4) {
      sum[0]! += d[k]!;
      sum[1]! += d[k + 1]!;
      sum[2]! += d[k + 2]!;
      minLum = Math.min(minLum, 0.299 * d[k]! + 0.587 * d[k + 1]! + 0.114 * d[k + 2]!);
    }
    const n = d.length / 4;
    samples.push({ mean: sum.map((v) => Math.round(v / n)) as [number, number, number], minLum });
  }
  const regions: number[] = [];
  for (const g of req.regions ?? []) {
    const ctx = await ctxFor(g.page);
    const d = ctx.getImageData(
      Math.round(g.x * scale),
      Math.round(g.y * scale),
      Math.max(1, Math.round(g.w * scale)),
      Math.max(1, Math.round(g.h * scale)),
    ).data;
    let dark = 0;
    for (let k = 0; k < d.length; k += 4)
      if (0.299 * d[k]! + 0.587 * d[k + 1]! + 0.114 * d[k + 2]! < 128) dark++;
    regions.push(dark);
  }
  return { pages, samples, regions };
}

Object.assign(window, { inspectPdf });
document.title = 'ready';
