/**
 * File path helpers for the desktop app. Paths come from the system as strings (Windows: `C:\a\b.pdf`,
 * macOS/Linux: `/a/b.pdf`); the web build never uses these.
 */

const lastSep = (p: string): number => Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));

const isWindowsPath = (p: string): boolean => /^[a-z]:[\\/]/i.test(p) || p.startsWith('\\\\');

export function basename(p: string): string {
  return p.slice(lastSep(p) + 1);
}

/** The folder part, or '' for a bare file name. */
export function dirname(p: string): string {
  const i = lastSep(p);
  if (i < 0) return '';
  // Keep the separator of a root ("C:\", "/") so the result is still a valid folder.
  return i === 0 || (i === 2 && /^[a-z]:/i.test(p)) ? p.slice(0, i + 1) : p.slice(0, i);
}

export function join(dir: string, name: string): string {
  if (!dir) return name;
  const sep = isWindowsPath(dir) || (dir.includes('\\') && !dir.includes('/')) ? '\\' : '/';
  return /[\\/]$/.test(dir) ? dir + name : dir + sep + name;
}

/** Whether two paths name the same file. Windows paths ignore case and separator style. */
export function samePath(a: string, b: string): boolean {
  if (isWindowsPath(a) || isWindowsPath(b)) {
    const norm = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    return norm(a) === norm(b);
  }
  return a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
}

/** Adds `.ext` when the user typed a name without it in the save dialog. */
export function withExtension(p: string, ext: string): string {
  return new RegExp(`\\.${ext}$`, 'i').test(p) ? p : `${p}.${ext}`;
}

/**
 * "report.pdf" -> "report (2).pdf", "report (3).pdf", … until `taken` says no, so saving several files
 * never replaces one that is already there.
 */
export async function freeName(
  name: string,
  taken: (candidate: string) => Promise<boolean>,
  limit = 1000,
): Promise<string> {
  if (!(await taken(name))) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; n <= limit; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!(await taken(candidate))) return candidate;
  }
  throw new Error(`Too many files named like ${name} in that folder`);
}
