import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { fixture, openApp, openPdf } from './helpers';

async function convert(page: Page, to: 'Word' | 'Excel'): Promise<Record<string, string>> {
  const download = page.waitForEvent('download');
  await page.locator(to === 'Word' ? '#tWord' : '#tExcel').click();
  const d = await download;
  expect(d.suggestedFilename()).toBe(`text-table.${to === 'Word' ? 'docx' : 'xlsx'}`);
  const files = unzipSync(new Uint8Array(readFileSync(await d.path())));
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strFromU8(v)]));
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('PDF to Excel puts each page on a sheet, table cells in columns, amounts as numbers', async ({
  page,
}) => {
  await openPdf(page, fixture('text-table.pdf'), 2);
  const files = await convert(page, 'Excel');
  await expect(page.locator('#toast')).toContainText('Saved text-table.xlsx');
  expect(files['xl/workbook.xml']).toContain('<sheet name="Page 1"');
  expect(files['xl/workbook.xml']).toContain('<sheet name="Page 2"');
  const sheet = files['xl/worksheets/sheet1.xml']!;
  const row = (r: number) => new RegExp(`<row r="${r}">(.*?)</row>`).exec(sheet)?.[1] ?? '';
  expect(row(1)).toContain('Quarterly Report');
  const pens = [...sheet.matchAll(/<row r="(\d+)">((?:(?!<\/row>).)*Pens(?:(?!<\/row>).)*)<\/row>/g)][0]!;
  expect(pens[2]).toMatch(/<c r="A\d+" t="inlineStr"><is><t xml:space="preserve">Pens<\/t>/);
  expect(pens[2]).toMatch(/<c r="B\d+"><v>12<\/v><\/c>/);
  expect(pens[2]).toMatch(/<c r="C\d+"><v>1250<\/v><\/c>/);
  expect(sheet).toMatch(/<c r="C\d+"><v>-40.5<\/v><\/c>/);
  // Codes keep their leading zeros; percentages stay text.
  expect(sheet).toContain('<t xml:space="preserve">007</t>');
  expect(sheet).toContain('<t xml:space="preserve">15%</t>');
  expect(files['xl/worksheets/sheet2.xml']).toContain('Second page in landscape');
});

test('PDF to Word gives editable paragraphs and keeps page size and orientation', async ({ page }) => {
  await openPdf(page, fixture('text-table.pdf'), 2);
  const files = await convert(page, 'Word');
  await expect(page.locator('#toast')).toContainText('Saved text-table.docx');
  const doc = files['word/document.xml']!;
  expect(doc).toContain('Quarterly Report');
  // The two wrapped lines become one paragraph.
  expect(doc).toContain('what they cost. The table below shows each item with its amount.');
  // The table row keeps its columns with tabs.
  expect(doc).toMatch(/Pens<\/w:t>.*?<w:tab\/>.*?12<\/w:t>/);
  const sections = [...doc.matchAll(/<w:pgSz [^>]*>/g)].map((m) => m[0]);
  expect(sections).toHaveLength(2);
  expect(sections[0]).toContain('w:w="11900"');
  expect(sections[1]).toContain('w:orient="landscape"');
  expect(sections[1]).toContain('w:w="16840"');
});

test('in Multi page view only the selected pages are converted', async ({ page }) => {
  await openPdf(page, fixture('text-table.pdf'), 2);
  await page.locator('#vGrid').click();
  await page.locator('#grid .gtile[data-i="1"]').click();
  const files = await convert(page, 'Excel');
  expect(files['xl/workbook.xml']).toContain('<sheet name="Page 2"');
  expect(files['xl/workbook.xml']).not.toContain('Page 1');
});

test('a PDF made of pictures is marked scanned and cannot go to Word or Excel', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#tImages').click();
  await (await chooser).setFiles(fixture('red.png'));
  await expect(page.locator('#toast')).toContainText('Opened 1 page');
  await expect(page.locator('#docKind')).toHaveText('Scanned PDF');
  for (const id of ['#tWord', '#tExcel']) {
    await expect(page.locator(id)).toBeDisabled();
    await expect(page.locator(id)).toHaveAttribute('title', /has no text/);
  }
  // One page also turns off Split and Rearrange.
  await expect(page.locator('#tSplit')).toBeDisabled();
  await expect(page.locator('#tArrange')).toBeDisabled();
  await expect(page.locator('#tSplit')).toHaveAttribute('title', 'Needs a PDF with at least 2 pages');

  const more = page.waitForEvent('filechooser');
  await page.locator('#tImages').click();
  await (await more).setFiles(fixture('red.png'));
  await expect(page.locator('#tSplit')).toBeEnabled();
  await expect(page.locator('#tArrange')).toBeEnabled();
  await expect(page.locator('#tSplit')).toHaveAttribute('title', 'Save parts of this PDF as separate files');
});

test('a text PDF is marked as text; adding a scan makes it partly scanned', async ({ page }) => {
  await openPdf(page, fixture('text-table.pdf'), 2);
  await expect(page.locator('#docKind')).toHaveText('Text PDF');
  await expect(page.locator('#tWord')).toBeEnabled();

  const chooser = page.waitForEvent('filechooser');
  await page.locator('#tImages').click();
  await (await chooser).setFiles(fixture('red.png'));
  await expect(page.locator('#docKind')).toHaveText('Partly scanned');
  await expect(page.locator('#docKind')).toHaveAttribute('title', /2 of 3 pages have text/);
  // The added scan is selected in Multi page view: nothing to convert.
  await expect(page.locator('#tExcel')).toBeDisabled();
  await expect(page.locator('#tExcel')).toHaveAttribute(
    'title',
    'The selected pages have no text (they look scanned)',
  );
  await page.locator('#grid .gtile[data-i="0"]').click();
  await expect(page.locator('#tExcel')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('#tWord')).toBeEnabled();
});
