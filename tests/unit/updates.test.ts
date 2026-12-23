import { describe, expect, it } from 'vitest';
import { buildManifest, releaseFiles } from '../../scripts/release/manifest.mjs';
import { AUTO_KEY, autoCheckOn, updateLabel } from '../../src/platform/updates';

const store = (v: string | null) => ({ getItem: (k: string) => (k === AUTO_KEY ? v : null) });

describe('update settings', () => {
  it('checks automatically unless turned off', () => {
    expect(autoCheckOn(store(null))).toBe(true);
    expect(autoCheckOn(store('1'))).toBe(true);
    expect(autoCheckOn(store('0'))).toBe(false);
  });

  it('names the version on the button', () => {
    expect(updateLabel('0.3.1')).toBe('Update to 0.3.1');
  });
});

describe('update manifest', () => {
  const sigs: Record<string, string> = {
    'DuraFormat_0.3.1_x64-setup.exe': 'c2lnLWV4ZQ==\n',
    'dura-format_0.3.1_amd64.deb': 'c2lnLWRlYg==',
  };

  it('lists the Windows installer and the Linux package with their signatures', () => {
    const m = buildManifest({
      version: '0.3.1',
      repo: 'owner/app',
      pubDate: '2026-12-23T00:00:00.000Z',
      signatureOf: (f) => sigs[f] ?? '',
    });
    expect(m.version).toBe('0.3.1');
    expect(m.platforms['windows-x86_64-nsis']).toEqual({
      signature: 'c2lnLWV4ZQ==',
      url: 'https://github.com/owner/app/releases/download/v0.3.1/DuraFormat_0.3.1_x64-setup.exe',
    });
    expect(m.platforms['linux-x86_64-deb']?.url).toBe(
      'https://github.com/owner/app/releases/download/v0.3.1/dura-format_0.3.1_amd64.deb',
    );
  });

  it('refuses a missing signature, so no release points at an unsigned file', () => {
    expect(() =>
      buildManifest({ version: '0.3.1', repo: 'owner/app', pubDate: '', signatureOf: () => '' }),
    ).toThrow(/empty signature/);
  });

  it('refuses a version that is not X.Y.Z', () => {
    expect(() =>
      buildManifest({ version: 'v1', repo: 'owner/app', pubDate: '', signatureOf: () => 's' }),
    ).toThrow();
  });

  it('names the same files the release workflow uploads', () => {
    expect(Object.values(releaseFiles('1.2.3'))).toEqual([
      'DuraFormat_1.2.3_x64-setup.exe',
      'dura-format_1.2.3_amd64.deb',
    ]);
  });
});
