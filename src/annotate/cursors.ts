import { S, type Tool } from '../state';
import { clamp } from '../geometry';
import { byId } from '../ui/dom';

const WHITE = '#fff';
const DARK = '#1f2937';

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const url = (s: string, x: number, y: number, fallback: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(s)}") ${x} ${y}, ${fallback}`;

/**
 * CSS cursor for a tool. Pen, highlighter and text look like their tool in the current colour; the eraser
 * is a circle of its real size at the current zoom. White outlines keep them visible on dark pages.
 */
export function cursorFor(tool: Tool, color: string, eraserSize: number, zoom: number): string {
  const c = color;
  if (tool === 'pen')
    return url(
      svg(
        32,
        32,
        `<g stroke-linejoin="round" stroke-linecap="round"><path d="M4 28l2-7L21 6a2.1 2.1 0 0 1 3 0l2 2a2.1 2.1 0 0 1 0 3L11 26z" fill="${WHITE}" stroke="${DARK}" stroke-width="1.6"/><path d="M4 28l2-7 5 5z" fill="${c}" stroke="${DARK}" stroke-width="1.6"/><path d="M18.5 8.5l5 5" stroke="${DARK}" stroke-width="1.6"/></g>`,
      ),
      4,
      28,
      'crosshair',
    );
  if (tool === 'hl')
    return url(
      svg(
        32,
        32,
        `<g stroke-linejoin="round"><path d="M6 26l2-7L20 7l5 5-12 12z" fill="${WHITE}" stroke="${DARK}" stroke-width="1.6"/><path d="M6 26l2-7 5 5z" fill="${c}" stroke="${DARK}" stroke-width="1.6"/><path d="M17 10l5 5" stroke="${DARK}" stroke-width="1.6"/></g><rect x="2" y="28" width="12" height="3" rx="1" fill="${c}" opacity=".55"/>`,
      ),
      6,
      26,
      'crosshair',
    );
  if (tool === 'eraser') {
    const d = clamp(Math.round(eraserSize * zoom), 6, 120);
    const z = d + 4;
    const r = d / 2;
    return url(
      svg(
        z,
        z,
        `<circle cx="${z / 2}" cy="${z / 2}" r="${r}" fill="rgba(255,255,255,.55)" stroke="${WHITE}" stroke-width="3"/><circle cx="${z / 2}" cy="${z / 2}" r="${r}" fill="none" stroke="${DARK}" stroke-width="1.2"/>`,
      ),
      Math.round(z / 2),
      Math.round(z / 2),
      'crosshair',
    );
  }
  if (tool === 'text')
    return url(
      svg(
        32,
        32,
        `<g fill="none" stroke-linecap="round"><path d="M8 5c2.5 0 4 1 4 3v16c0 2-1.5 3-4 3M16 5c-2.5 0-4 1-4 3M16 27c-2.5 0-4-1-4-3" stroke="${WHITE}" stroke-width="4"/><path d="M8 5c2.5 0 4 1 4 3v16c0 2-1.5 3-4 3M16 5c-2.5 0-4 1-4 3M16 27c-2.5 0-4-1-4-3" stroke="${DARK}" stroke-width="1.5"/></g><text x="17" y="14" font-family="Arial,sans-serif" font-weight="700" font-size="12" fill="${c}" stroke="${WHITE}" stroke-width="2.5" paint-order="stroke">T</text>`,
      ),
      12,
      16,
      'text',
    );
  return '';
}

export function updateCursor(): void {
  const cur = cursorFor(S.tool, S.color, S.sz.eraser, S.scale);
  const pages = byId('pages');
  if (cur) pages.style.setProperty('--cur', cur);
  else pages.style.removeProperty('--cur');
}
