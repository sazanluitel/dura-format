// Generates the test fixtures. Small files are committed; the 300-page PDF goes to generated/ (ignored).
// Run with: npm run fixtures
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts, rgb } from 'pdf-lib';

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

/** Page 1: a heading, a wrapped paragraph and a small table. Page 2: one line. For Word/Excel export. */
async function textTablePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  const text = (s, x, y, size = 11, f = font) => page.drawText(s, { x, y: 842 - y, size, font: f });
  text('Quarterly Report', 60, 80, 22, bold);
  text('This report lists the items bought this quarter and what they', 60, 120);
  text('cost. The table below shows each item with its amount.', 60, 134);
  const rows = [
    ['Item', 'Qty', 'Amount'],
    ['Pens', '12', '1,250.00'],
    ['Paper', '3', '(40.50)'],
    ['Code', '007', '15%'],
  ];
  rows.forEach((r, i) => {
    text(r[0], 60, 180 + i * 18);
    text(r[1], 260, 180 + i * 18);
    text(r[2], 380, 180 + i * 18);
  });
  doc.addPage([842, 595]).drawText('Second page in landscape', { x: 60, y: 520, size: 14, font });
  doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  return doc.save();
}

/**
 * Three pages for the viewer: searchable words ("alpha" on every page), a link from page 1 to page 3,
 * a web link, and bookmarks (Chapter one, Chapter two > Section 2.1).
 */
async function navigationPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [
    ['Introduction alpha', 'Go to the conclusion', 'Visit example.com'],
    ['Middle page with beta and alpha'],
    ['Conclusion alpha', 'Section 2.1 starts here', 'alpha alpha'],
  ];
  const pages = lines.map((ls) => {
    const page = doc.addPage([600, 800]);
    ls.forEach((t, i) =>
      page.drawText(t, { x: 50, y: 740 - i * 60 - (i === 1 && ls.length === 3 ? 300 : 0), size: 20, font }),
    );
    return page;
  });
  const ctx = doc.context;
  const xyz = (page, top) => [page.ref, PDFName.of('XYZ'), PDFNumber.of(0), PDFNumber.of(top), ctx.obj(null)];
  const link = (rect, extra) =>
    ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], ...extra }));
  pages[0].node.set(
    PDFName.of('Annots'),
    ctx.obj([
      link([45, 375, 300, 405], { Dest: xyz(pages[2], 800) }),
      link([45, 615, 260, 645], {
        A: ctx.obj({ S: 'URI', URI: PDFString.of('https://example.com/') }),
      }),
    ]),
  );
  // Outline: two top-level items, the second with one child.
  const outlines = ctx.nextRef();
  const [one, two, sub] = [ctx.nextRef(), ctx.nextRef(), ctx.nextRef()];
  const item = (title, parent, dest, more = {}) =>
    ctx.obj({ Title: PDFString.of(title), Parent: parent, Dest: dest, ...more });
  ctx.assign(one, item('Chapter one', outlines, xyz(pages[0], 800), { Next: two }));
  ctx.assign(
    two,
    item('Chapter two', outlines, xyz(pages[2], 800), { Prev: one, First: sub, Last: sub, Count: 1 }),
  );
  ctx.assign(sub, item('Section 2.1', two, xyz(pages[2], 450)));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: one, Last: two, Count: 3 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  return doc.save();
}

const PASSWORD_PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest();

function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

/**
 * A one-page PDF that needs `password` to open: standard security handler, revision 2 (40-bit RC4),
 * written by hand because pdf-lib cannot encrypt. Weak encryption, but every PDF reader opens it.
 */
function encryptedPdf(password) {
  const pad = (pw) => Buffer.concat([Buffer.from(pw, 'latin1'), PASSWORD_PAD]).subarray(0, 32);
  const id = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const P = -44;
  const pBytes = Buffer.alloc(4);
  pBytes.writeInt32LE(P);
  const O = rc4(md5(pad('owner')).subarray(0, 5), pad(password));
  const key = md5(pad(password), O, pBytes, id).subarray(0, 5);
  const U = rc4(key, PASSWORD_PAD);
  const objKey = (num) =>
    md5(key, Buffer.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, 0, 0])).subarray(0, 10);
  const content = rc4(objKey(4), Buffer.from('BT /F1 24 Tf 50 700 Td (Secret page) Tj ET', 'latin1'));
  const hex = (b) => `<${b.toString('hex')}>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Filter /Standard /V 1 /R 2 /O ${hex(O)} /U ${hex(U)} /P ${P} >>`,
  ];
  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets = [];
  let pos = parts[0].length;
  objects.forEach((body, i) => {
    offsets.push(pos);
    const chunk =
      body === null
        ? Buffer.concat([
            Buffer.from(`${i + 1} 0 obj\n<< /Length ${content.length} >>\nstream\n`, 'latin1'),
            content,
            Buffer.from('\nendstream\nendobj\n', 'latin1'),
          ])
        : Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, 'latin1');
    parts.push(chunk);
    pos += chunk.length;
  });
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [${hex(id)} ${hex(id)}] >>`,
    'startxref',
    String(pos),
    '%%EOF',
    '',
  ].join('\n');
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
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
  // Larger than the test window, so it is shown fitted; a diagonal gradient shows any flip or turn.
  writeFileSync(
    join(here, 'photo.png'),
    png(1600, 1000, (x, y) => [Math.round((x / 1600) * 255), Math.round((y / 1000) * 255), 120, 255]),
  );
  // Must be shown as a picture without running its script.
  writeFileSync(
    join(here, 'script.svg'),
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" onload="window.svgRan = 1">',
      '<script>window.svgRan = 2;</script>',
      '<rect width="200" height="100" fill="#2a7"/>',
      '</svg>',
      '',
    ].join('\n'),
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
  writeFileSync(join(here, 'text-table.pdf'), await textTablePdf());
  writeFileSync(join(here, 'navigation.pdf'), await navigationPdf());
  // Password: secret
  writeFileSync(join(here, 'password.pdf'), encryptedPdf('secret'));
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
