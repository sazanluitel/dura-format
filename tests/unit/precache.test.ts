import { describe, expect, it } from 'vitest';
import { cacheVersion, precacheFiles, renderServiceWorker } from '../../scripts/pwa/precache.mjs';

describe('precacheFiles', () => {
  it('keeps what the app needs offline and leaves out maps, old fonts, licences and the worker', () => {
    expect(
      precacheFiles([
        'index.html',
        'assets\\index-abc.js',
        'assets/index-abc.js.map',
        'assets/inter-latin-400.woff2',
        'assets/inter-latin-400.woff',
        'pdfjs/cmaps/LICENSE',
        'pdfjs/wasm/openjpeg.wasm',
        'assets/avif_enc_mt-abc.wasm',
        'assets/avif_enc_mt.worker-abc.js',
        'assets/squooshhqx_bg-abc.wasm',
        'assets/avif_enc-abc.wasm',
        '.DS_Store',
        'sw.js',
        'manifest.webmanifest',
      ]),
    ).toEqual([
      'assets/avif_enc-abc.wasm',
      'assets/index-abc.js',
      'assets/inter-latin-400.woff2',
      'index.html',
      'manifest.webmanifest',
      'pdfjs/wasm/openjpeg.wasm',
    ]);
  });
});

describe('cacheVersion', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);

  it('changes when any file name or content changes, and only then', () => {
    const a = cacheVersion(['a.js', 'b.js'], (f) => bytes(f === 'a.js' ? '1' : '2'));
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(cacheVersion(['a.js', 'b.js'], (f) => bytes(f === 'a.js' ? '1' : '2'))).toBe(a);
    expect(cacheVersion(['a.js', 'b.js'], (f) => bytes(f === 'a.js' ? '1' : '3'))).not.toBe(a);
    expect(cacheVersion(['a.js', 'c.js'], (f) => bytes(f === 'a.js' ? '1' : '2'))).not.toBe(a);
  });
});

describe('renderServiceWorker', () => {
  it('fills in the version and the file list as relative URLs', () => {
    const out = renderServiceWorker("const V = '__VERSION__'; const F = (__FILES__);", 'abc123', [
      'index.html',
      'assets/a b.js',
    ]);
    expect(out).toBe('const V = "abc123"; const F = (["./index.html","./assets/a b.js"]);');
  });

  it('refuses a template without placeholders or a bad version', () => {
    expect(() => renderServiceWorker('nothing here', 'abc', [])).toThrow();
    expect(() => renderServiceWorker("'__VERSION__' __FILES__", 'x"y', [])).toThrow();
  });
});
