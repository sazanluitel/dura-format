import { copyPdfjsAssets } from '../../scripts/copy-pdfjs-assets.mjs';
import { makeFixtures } from '../fixtures/make-fixtures.mjs';

export default async function globalSetup(): Promise<void> {
  copyPdfjsAssets();
  await makeFixtures();
}
