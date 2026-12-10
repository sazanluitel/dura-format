import { describe, expect, it } from 'vitest';
import { basename, dirname, freeName, join, samePath, withExtension } from '../../src/platform/paths';

describe('paths', () => {
  it('splits Windows and POSIX paths', () => {
    expect(basename('C:\\Users\\me\\a b.pdf')).toBe('a b.pdf');
    expect(dirname('C:\\Users\\me\\a b.pdf')).toBe('C:\\Users\\me');
    expect(dirname('C:\\a.pdf')).toBe('C:\\');
    expect(basename('/home/me/a.pdf')).toBe('a.pdf');
    expect(dirname('/home/me/a.pdf')).toBe('/home/me');
    expect(dirname('/a.pdf')).toBe('/');
    expect(dirname('a.pdf')).toBe('');
  });

  it('joins with the folder’s own separator', () => {
    expect(join('C:\\Users\\me', 'x.pdf')).toBe('C:\\Users\\me\\x.pdf');
    expect(join('C:\\', 'x.pdf')).toBe('C:\\x.pdf');
    expect(join('/home/me', 'x.pdf')).toBe('/home/me/x.pdf');
    expect(join('', 'x.pdf')).toBe('x.pdf');
  });

  it('compares Windows paths without case or separator differences', () => {
    expect(samePath('C:\\Docs\\A.pdf', 'c:/docs/a.PDF')).toBe(true);
    expect(samePath('C:\\Docs\\A.pdf', 'C:\\Docs\\A-signed.pdf')).toBe(false);
    expect(samePath('/home/me/A.pdf', '/home/me/a.pdf')).toBe(false);
    expect(samePath('/home/me/a.pdf', '/home/me/a.pdf')).toBe(true);
  });

  it('adds a missing extension', () => {
    expect(withExtension('C:\\a\\report', 'pdf')).toBe('C:\\a\\report.pdf');
    expect(withExtension('C:\\a\\report.PDF', 'pdf')).toBe('C:\\a\\report.PDF');
  });

  it('finds a free name instead of replacing a file', async () => {
    const existing = new Set(['a.pdf', 'a (2).pdf', 'notes']);
    const taken = async (n: string) => existing.has(n);
    expect(await freeName('b.pdf', taken)).toBe('b.pdf');
    expect(await freeName('a.pdf', taken)).toBe('a (3).pdf');
    expect(await freeName('notes', taken)).toBe('notes (2)');
    await expect(freeName('a.pdf', async () => true, 5)).rejects.toThrow('Too many files');
  });
});
