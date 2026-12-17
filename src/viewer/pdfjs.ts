import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

// Bundled with the app (see scripts/copy-pdfjs-assets.mjs) so nothing is fetched from the network.
const assetBase = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;

/** Loads a PDF for display. pdf.js transfers the buffer to its worker, so pass a copy you no longer need. */
export function loadPdf(data: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  return getDocument({
    data,
    password,
    cMapUrl: `${assetBase}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetBase}standard_fonts/`,
    wasmUrl: `${assetBase}wasm/`,
    iccUrl: `${assetBase}iccs/`,
  }).promise;
}
