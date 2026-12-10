import { strToU8, zipSync, type Zippable } from 'fflate';
import type { Cell } from './textLayout';

/**
 * A minimal .xlsx writer: text and number cells, column widths, several sheets. Written here rather than
 * taken from a library because that is all the converter needs, and the libraries that do it pull in
 * Node-only packages with known security issues.
 */

export interface Sheet {
  name: string;
  rows: readonly (readonly Cell[])[];
}

const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;
const MAX_CELL_TEXT = 32_767;

/** 0 -> "A", 25 -> "Z", 26 -> "AA". */
export function columnName(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_COLS) throw new RangeError(`Bad column ${index}`);
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/* eslint-disable no-control-regex -- removing control characters is the point */
const CONTROL = /[\0-\x08\x0B\x0C\x0E-\x1F]/g;
/* eslint-enable no-control-regex */
const NON_CHARACTERS = /[\u{FFFE}\u{FFFF}]/gu;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Characters XML 1.0 cannot hold at all (control codes, lone surrogates) are dropped. */
export function xmlText(s: string): string {
  return s
    .replace(CONTROL, '')
    .replace(NON_CHARACTERS, '')
    .replace(LONE_SURROGATE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Excel sheet names: at most 31 characters, none of []:*?/\, unique ignoring case. */
export function sheetNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    const base =
      raw
        .replace(/[[\]:*?/\\]/g, ' ')
        .replace(/^'+|'+$/g, '')
        .trim()
        .slice(0, 31) || `Sheet ${i + 1}`;
    let name = base;
    for (let k = 2; used.has(name.toLowerCase()); k++) {
      const tag = ` (${k})`;
      name = base.slice(0, 31 - tag.length) + tag;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/** Column width in characters, from the longest text in the column (numbers count as their digits). */
function widths(rows: readonly (readonly Cell[])[]): number[] {
  const w: number[] = [];
  for (const row of rows)
    row.forEach((c, i) => {
      const len = c === null ? 0 : String(c).length;
      w[i] = Math.max(w[i] ?? 0, len);
    });
  return w.map((n) => Math.min(60, Math.max(8, n + 2)));
}

function sheetXml(rows: readonly (readonly Cell[])[]): string {
  if (rows.length > MAX_ROWS) throw new RangeError('Too many rows for one Excel sheet');
  const cols = widths(rows)
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');
  const body = rows
    .map((row, r) => {
      if (row.length > MAX_COLS) throw new RangeError('Too many columns for one Excel sheet');
      const cells = row
        .map((c, i) => {
          if (c === null || c === '') return '';
          const ref = `${columnName(i)}${r + 1}`;
          if (typeof c === 'number') {
            if (!Number.isFinite(c)) throw new RangeError(`Cell ${ref} is not a finite number`);
            return `<c r="${ref}"><v>${c}</v></c>`;
          }
          const text = xmlText(c.slice(0, MAX_CELL_TEXT));
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  return (
    XML_HEAD +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (cols ? `<cols>${cols}</cols>` : '') +
    `<sheetData>${body}</sheetData></worksheet>`
  );
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

export function buildXlsx(sheets: readonly Sheet[]): Uint8Array {
  if (!sheets.length) throw new Error('There is nothing to put in the spreadsheet');
  const names = sheetNames(sheets.map((s) => s.name));
  const overrides = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/>`,
    )
    .join('');
  const sheetRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="${DOC_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('');
  const files: Zippable = {
    '[Content_Types].xml': strToU8(
      XML_HEAD +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        `<Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="${SHEET_TYPE}.styles+xml"/>` +
        overrides +
        '</Types>',
    ),
    '_rels/.rels': strToU8(
      XML_HEAD +
        `<Relationships xmlns="${REL_NS}">` +
        `<Relationship Id="rId1" Type="${DOC_REL}/officeDocument" Target="xl/workbook.xml"/>` +
        '</Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      XML_HEAD +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${DOC_REL}"><sheets>` +
        names.map((n, i) => `<sheet name="${xmlText(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      XML_HEAD +
        `<Relationships xmlns="${REL_NS}">` +
        sheetRels +
        `<Relationship Id="rId${sheets.length + 1}" Type="${DOC_REL}/styles" Target="styles.xml"/>` +
        '</Relationships>',
    ),
    'xl/styles.xml': strToU8(
      XML_HEAD +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
        '</styleSheet>',
    ),
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s.rows));
  });
  return zipSync(files, { level: 6 });
}
