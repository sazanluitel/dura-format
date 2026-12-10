import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildXlsx, columnName, sheetNames, xmlText } from '../../src/convert/xlsx';

describe('columnName', () => {
  it.each([
    [0, 'A'],
    [25, 'Z'],
    [26, 'AA'],
    [701, 'ZZ'],
    [702, 'AAA'],
    [16383, 'XFD'],
  ])('%i -> %s', (i, name) => {
    expect(columnName(i)).toBe(name);
  });

  it('refuses columns Excel does not have', () => {
    expect(() => columnName(-1)).toThrow(RangeError);
    expect(() => columnName(16384)).toThrow(RangeError);
    expect(() => columnName(1.5)).toThrow(RangeError);
  });
});

describe('xmlText', () => {
  it('escapes markup and drops characters XML cannot hold', () => {
    expect(xmlText('a<b>&"c"')).toBe('a&lt;b&gt;&amp;&quot;c&quot;');
    expect(xmlText(`x\u0000y\u000Bz${String.fromCharCode(0xffff)}`)).toBe('xyz');
    expect(xmlText('lone \uD800 high')).toBe('lone  high');
    expect(xmlText('नमस्ते 😀\tok')).toBe('नमस्ते 😀\tok');
  });
});

describe('sheetNames', () => {
  it('makes names Excel accepts: short, no special characters, unique', () => {
    expect(sheetNames(['Page 1', 'a/b:c', '', 'page 1', 'x'.repeat(40)])).toEqual([
      'Page 1',
      'a b c',
      'Sheet 3',
      'page 1 (2)',
      'x'.repeat(31),
    ]);
  });
});

describe('buildXlsx', () => {
  it('writes a workbook with one sheet per entry, text and number cells', () => {
    const bytes = buildXlsx([
      { name: 'Page 1', rows: [['Item', 'Total'], ['Pens & ink', 1250.5], [], [null, 'x']] },
      { name: 'Page 2', rows: [['Only']] },
    ]);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    const workbook = strFromU8(files['xl/workbook.xml']!);
    expect(workbook).toContain('<sheet name="Page 1" sheetId="1" r:id="rId1"/>');
    expect(workbook).toContain('<sheet name="Page 2" sheetId="2" r:id="rId2"/>');
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain(
      '<c r="A2" t="inlineStr"><is><t xml:space="preserve">Pens &amp; ink</t></is></c>',
    );
    expect(sheet).toContain('<c r="B2"><v>1250.5</v></c>');
    expect(sheet).toContain('<row r="3"></row>');
    expect(sheet).toContain('<c r="B4" t="inlineStr">');
    expect(sheet).not.toContain('r="A4"');
  });

  it('refuses an empty workbook and numbers Excel cannot store', () => {
    expect(() => buildXlsx([])).toThrow();
    expect(() => buildXlsx([{ name: 'a', rows: [[Number.NaN]] }])).toThrow(RangeError);
  });
});
