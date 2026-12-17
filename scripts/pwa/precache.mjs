import { createHash } from 'node:crypto';

/**
 * Files of the built site the service worker stores for offline use, as paths relative to the site root.
 * Left out: source maps, the old .woff fonts (every browser with service workers uses .woff2), licence
 * texts, hidden files and the service worker itself.
 * @param {string[]} files
 * @returns {string[]}
 */
/**
 * Codec variants the app never loads: the multi-threaded AVIF encoder needs a cross-origin isolated page,
 * which this app is not, and the hqx and magic-kernel resizers are not used. About 3.7 MB left out.
 */
const UNUSED_CODECS = /(^|\/)(avif_enc_mt|workerHelpers|squooshhqx|jsquash_magic_kernel)[^/]*$/;

export function precacheFiles(files) {
  return files
    .map((f) => f.replace(/\\/g, '/'))
    .filter(
      (f) =>
        !/\.map$/i.test(f) &&
        !/\.woff$/i.test(f) &&
        !/(^|\/)LICENSE[^/]*$/.test(f) &&
        !/(^|\/)\./.test(f) &&
        !UNUSED_CODECS.test(f) &&
        f !== 'sw.js',
    )
    .sort();
}

/**
 * A short hash of every cached file's name and content: any change in the build gives a new version, so
 * browsers fetch a new service worker and replace the old cache.
 * @param {string[]} files
 * @param {(file: string) => Uint8Array} read
 */
export function cacheVersion(files, read) {
  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(f);
    hash.update('\0');
    hash.update(read(f));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

/**
 * @param {string} template
 * @param {string} version
 * @param {string[]} files
 */
export function renderServiceWorker(template, version, files) {
  if (!template.includes("'__VERSION__'") || !template.includes('__FILES__'))
    throw new Error('The service worker template is missing its placeholders');
  if (!/^[0-9a-f]+$/.test(version)) throw new Error(`Bad cache version ${version}`);
  return template
    .replace("'__VERSION__'", JSON.stringify(version))
    .replace('__FILES__', JSON.stringify(files.map((f) => `./${f}`)));
}
