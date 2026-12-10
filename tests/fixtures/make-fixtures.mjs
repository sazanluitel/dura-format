// Generates the test fixtures. Small files are committed; the 300-page PDF goes to generated/ (ignored).
// Run with: npm run fixtures
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const here = dirname(fileURLToPath(import.meta.url));

function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (width * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function pdf(sizes, label) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  sizes.forEach(([w, h], i) => {
    const page = doc.addPage([w, h]);
    page.drawText(label(i), { x: 40, y: h - 60, size: 24, font, color: rgb(0.6, 0.6, 0.6) });
  });
  // Fixed dates keep the output byte-identical between runs.
  doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  return doc.save();
}

export async function makeFixtures() {
  writeFileSync(
    join(here, 'red.png'),
    png(120, 120, () => [220, 20, 20, 255]),
  );
  // Blue block with a 20 px fully transparent margin, to exercise trimming.
  writeFileSync(
    join(here, 'blue-margin.png'),
    png(200, 100, (x, y) => (x >= 20 && x < 180 && y >= 20 && y < 80 ? [20, 40, 220, 255] : [0, 0, 0, 0])),
  );
  // Distinct page sizes let tests identify pages in the saved file.
  writeFileSync(
    join(here, 'three-pages.pdf'),
    await pdf(
      [
        [500, 700],
        [520, 720],
        [540, 740],
      ],
      (i) => `Page ${i + 1}`,
    ),
  );
  // Page n is 400 + 10n points wide, so the saved order can be read from the page widths.
  writeFileSync(
    join(here, 'ten-pages.pdf'),
    await pdf(
      Array.from({ length: 10 }, (_, i) => [410 + i * 10, 600]),
      (i) => `Page ${i + 1}`,
    ),
  );
  // Landscape pages, for merging.
  writeFileSync(
    join(here, 'two-landscape.pdf'),
    await pdf(
      [
        [800, 450],
        [820, 460],
      ],
      (i) => `Extra ${i + 1}`,
    ),
  );
  mkdirSync(join(here, 'generated'), { recursive: true });
  writeFileSync(
    join(here, 'generated', 'pages-300.pdf'),
    await pdf(
      Array.from({ length: 300 }, () => [595, 842]),
      (i) => `Page ${i + 1} of 300`,
    ),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await makeFixtures();
