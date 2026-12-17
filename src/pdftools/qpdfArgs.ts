/** qpdf command lines for the jobs the app runs, and how to read their exit codes. Pure, so it is tested. */

export type QpdfJob = { kind: 'decrypt'; password: string } | { kind: 'encrypt'; password: string };

export const IN_FILE = '/in.pdf';
export const OUT_FILE = '/out.pdf';

/** Longest password accepted; AES-256 (revision 6) uses at most 127 bytes of it. */
export const MAX_PASSWORD = 127;

export function qpdfArgs(job: QpdfJob): string[] {
  if (job.kind === 'decrypt') return [`--password=${job.password}`, '--decrypt', IN_FILE, OUT_FILE];
  // Owner password = user password: whoever can open the file may also change it. Permission flags without
  // a separate owner password would only be a request that many apps ignore.
  return [
    '--encrypt',
    `--user-password=${job.password}`,
    `--owner-password=${job.password}`,
    '--bits=256',
    '--',
    IN_FILE,
    OUT_FILE,
  ];
}

/** qpdf exits 0 on success, 3 when it succeeded with warnings (a damaged but readable file), 2 on errors. */
export const qpdfSucceeded = (code: number): boolean => code === 0 || code === 3;

/** Why a password cannot be used, or null when it can. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (!password) return 'Type a password';
  if (new TextEncoder().encode(password).length > MAX_PASSWORD) return 'This password is too long';
  if (password !== confirm) return 'The two passwords are not the same';
  return null;
}

/** A short password is allowed (the user's choice) but called out. */
export const isWeakPassword = (password: string): boolean => [...password].length < 6;

/**
 * Whether a PDF is encrypted: a trailer (or cross-reference stream) names an /Encrypt dictionary. The last
 * trailer is at the end of the file, and a linearized file repeats it near the start, so only those parts
 * are read; a large file is not scanned whole.
 */
export function isEncryptedPdf(bytes: Uint8Array): boolean {
  const HEAD = 64 * 1024;
  const TAIL = 1024 * 1024;
  if (bytes.length <= HEAD + TAIL) return hasEncryptKey(bytes);
  return hasEncryptKey(bytes.subarray(0, HEAD)) || hasEncryptKey(bytes.subarray(bytes.length - TAIL));
}

const ENCRYPT = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74]; // "/Encrypt"
const isLetter = (c: number | undefined) =>
  c !== undefined && ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a));

function hasEncryptKey(b: Uint8Array): boolean {
  outer: for (let i = 0; i + ENCRYPT.length <= b.length; i++) {
    for (let k = 0; k < ENCRYPT.length; k++) if (b[i + k] !== ENCRYPT[k]) continue outer;
    // /EncryptMetadata is a key inside the encryption dictionary, not the trailer entry.
    if (!isLetter(b[i + ENCRYPT.length])) return true;
  }
  return false;
}

/** "Report.pdf" → "Report-protected.pdf". */
export function suffixedPdfName(name: string, suffix: string): string {
  const base = name.replace(/\.pdf$/i, '').trim() || 'document';
  return `${base}-${suffix}.pdf`;
}
