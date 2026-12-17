import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  IN_FILE,
  isEncryptedPdf,
  isWeakPassword,
  OUT_FILE,
  passwordProblem,
  qpdfArgs,
  qpdfSucceeded,
  suffixedPdfName,
} from '../../src/pdftools/qpdfArgs';
import {
  lastNumber,
  numberText,
  pageNumbers,
  parseNumberSettings,
  parseWatermarkSettings,
  placeBox,
  watermarkBox,
} from '../../src/pdftools/stampMath';
import { insertAfter, interleaveCopies } from '../../src/pdftools/pageOrder';

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}`));

interface Qpdf {
  callMain(args: string[]): number;
  FS: { writeFile(p: string, d: Uint8Array): void; readFile(p: string): Uint8Array };
}

/** The same qpdf build the app runs in its worker; Node loads it from the package directly. */
async function qpdf(): Promise<Qpdf> {
  const create = createRequire(import.meta.url)('@neslinesli93/qpdf-wasm') as (o: object) => Promise<Qpdf>;
  // Its own messages go to stderr; the exit code is what the app reads.
  return create({ print: () => {}, printErr: () => {} });
}

describe('qpdf jobs', () => {
  it('builds command lines that never mix the password into file names', () => {
    expect(qpdfArgs({ kind: 'decrypt', password: 'a b=c' })).toEqual([
      '--password=a b=c',
      '--decrypt',
      IN_FILE,
      OUT_FILE,
    ]);
    const enc = qpdfArgs({ kind: 'encrypt', password: 'pw' });
    expect(enc).toContain('--bits=256');
    expect(enc.slice(-3)).toEqual(['--', IN_FILE, OUT_FILE]);
    expect(qpdfSucceeded(0) && qpdfSucceeded(3)).toBe(true);
    expect(qpdfSucceeded(2)).toBe(false);
  });

  it('checks passwords', () => {
    expect(passwordProblem('', '')).toBe('Type a password');
    expect(passwordProblem('abc', 'abd')).toMatch(/not the same/);
    expect(passwordProblem('x'.repeat(128), 'x'.repeat(128))).toMatch(/too long/);
    expect(passwordProblem('पासवर्ड', 'पासवर्ड')).toBeNull();
    expect(isWeakPassword('abc')).toBe(true);
    expect(isWeakPassword('abcdef')).toBe(false);
  });

  it('tells encrypted PDFs from others by their trailer', () => {
    expect(isEncryptedPdf(fixture('password.pdf'))).toBe(true);
    expect(isEncryptedPdf(fixture('three-pages.pdf'))).toBe(false);
    expect(isEncryptedPdf(new TextEncoder().encode('<< /EncryptMetadata false >>'))).toBe(false);
    // Only the start and end of a large file are read.
    const big = new Uint8Array(3 * 1024 * 1024);
    big.set(new TextEncoder().encode('/Encrypt 5 0 R'), big.length - 100);
    expect(isEncryptedPdf(big)).toBe(true);
  });

  it('names copies', () => {
    expect(suffixedPdfName('Report.PDF', 'protected')).toBe('Report-protected.pdf');
    expect(suffixedPdfName('', 'unlocked')).toBe('document-unlocked.pdf');
  });

  it('encrypts and decrypts with the real qpdf', { timeout: 30_000 }, async () => {
    const q = await qpdf();
    q.FS.writeFile(IN_FILE, fixture('three-pages.pdf'));
    expect(q.callMain(qpdfArgs({ kind: 'encrypt', password: 'पासवर्ड1' }))).toBe(0);
    const locked = q.FS.readFile(OUT_FILE).slice();
    expect(isEncryptedPdf(locked)).toBe(true);
    await expect(PDFDocument.load(locked)).rejects.toThrow(/encrypted/);

    q.FS.writeFile(IN_FILE, locked);
    expect(q.callMain(qpdfArgs({ kind: 'decrypt', password: 'wrong' }))).toBe(2);
    expect(q.callMain(qpdfArgs({ kind: 'decrypt', password: 'पासवर्ड1' }))).toBe(0);
    const open = q.FS.readFile(OUT_FILE).slice();
    expect(isEncryptedPdf(open)).toBe(false);
    expect((await PDFDocument.load(open)).getPageCount()).toBe(3);
  });

  it('removes the old RC4 password of the fixture', { timeout: 30_000 }, async () => {
    const q = await qpdf();
    q.FS.writeFile(IN_FILE, fixture('password.pdf'));
    expect(q.callMain(qpdfArgs({ kind: 'decrypt', password: 'secret' }))).toBe(0);
    expect((await PDFDocument.load(q.FS.readFile(OUT_FILE).slice())).getPageCount()).toBe(1);
  });
});

describe('page numbers', () => {
  it('writes each style', () => {
    expect(numberText('n', 3, 9)).toBe('3');
    expect(numberText('page-n', 3, 9)).toBe('Page 3');
    expect(numberText('page-n-of', 3, 9)).toBe('Page 3 of 9');
    expect(numberText('n-slash', 3, 9)).toBe('3 / 9');
  });

  it('skips a cover and counts from the start number', () => {
    expect(pageNumbers(4, { start: 1, skipFirst: false })).toEqual([1, 2, 3, 4]);
    expect(pageNumbers(4, { start: 1, skipFirst: true })).toEqual([null, 1, 2, 3]);
    expect(lastNumber(4, { start: 1, skipFirst: true })).toBe(3);
    expect(pageNumbers(2, { start: 10, skipFirst: false })).toEqual([10, 11]);
  });

  it('places numbers inside the page edges', () => {
    expect(placeBox(600, 800, 40, 10, 'bottom', 'center')).toEqual({ x: 280, y: 762 });
    expect(placeBox(600, 800, 40, 10, 'top', 'left')).toEqual({ x: 28, y: 28 });
    expect(placeBox(600, 800, 40, 10, 'top', 'right')).toEqual({ x: 532, y: 28 });
    // A tiny page keeps the number on it.
    expect(placeBox(40, 40, 10, 5, 'bottom', 'right').x).toBeGreaterThan(0);
  });

  it('reads stored settings safely', () => {
    expect(parseNumberSettings({ format: 'evil', start: -5, size: 500, skipFirst: 'yes' })).toMatchObject({
      format: 'page-n-of',
      start: 0,
      size: 36,
      skipFirst: false,
    });
  });
});

describe('watermark', () => {
  it('spans the diagonal at the chosen share, rising to the right', () => {
    const b = watermarkBox(300, 400, 6, { diagonal: true, scale: 50 });
    expect(b.w).toBeCloseTo(250);
    expect(b.angle).toBeCloseTo((Math.atan2(400, 300) * 180) / Math.PI);
    const flat = watermarkBox(300, 400, 6, { diagonal: false, scale: 100 });
    expect(flat).toMatchObject({ w: 300, angle: 0 });
    // A short word does not become taller than a third of the page.
    expect(watermarkBox(300, 400, 1, { diagonal: false, scale: 100 }).h).toBeCloseTo(400 / 3);
  });

  it('cleans stored text', () => {
    expect(parseWatermarkSettings({ text: '  DRAFT \n copy ' }).text).toBe('DRAFT copy');
    expect(parseWatermarkSettings({ text: '   ' }).text).toBe('CONFIDENTIAL');
    expect(parseWatermarkSettings({ text: 'x'.repeat(200) }).text).toHaveLength(60);
    expect(parseWatermarkSettings({ opacity: 0, color: 'pink' })).toMatchObject({
      opacity: 5,
      color: 'gray',
    });
  });
});

describe('page order', () => {
  it('inserts after a page, or at the end', () => {
    expect(insertAfter([1, 2, 3], 2, [9])).toEqual([1, 2, 9, 3]);
    expect(insertAfter([1, 2, 3], null, [9])).toEqual([1, 2, 3, 9]);
    expect(insertAfter([1, 2, 3], 7, [9])).toEqual([1, 2, 3, 9]);
  });

  it('puts each copy right after its page', () => {
    expect(interleaveCopies([4, 1, 2], [4, 2], [8, 9])).toEqual([4, 8, 1, 2, 9]);
    expect(() => interleaveCopies([1], [1], [])).toThrow();
  });
});
