import { describe, expect, it } from 'vitest';
import {
  nextVersion,
  parseVersion,
  setCargoLockVersion,
  setCargoTomlVersion,
} from '../../scripts/release/version.mjs';

describe('release version', () => {
  it('releases package.json as it is the first time', () => {
    expect(nextVersion('0.2.0', [], 'auto')).toBe('0.2.0');
  });

  it('steps the patch after the latest tag', () => {
    expect(nextVersion('0.2.0', ['v0.2.0', 'v0.2.9', 'v0.2.10', 'v0.1.4'], 'auto')).toBe('0.2.11');
  });

  it('uses a version raised by hand in package.json', () => {
    expect(nextVersion('0.3.0', ['v0.2.7'], 'auto')).toBe('0.3.0');
  });

  it('steps minor and major from the higher of package.json and the tags', () => {
    expect(nextVersion('0.2.0', ['v0.2.7'], 'minor')).toBe('0.3.0');
    expect(nextVersion('0.2.0', ['v0.2.7'], 'major')).toBe('1.0.0');
    expect(nextVersion('0.2.0', [], 'patch')).toBe('0.2.1');
  });

  it('ignores tags that are not plain versions', () => {
    expect(nextVersion('0.2.0', ['v0.2.0', 'v0.9.0-beta', 'nightly', 'v1'], 'auto')).toBe('0.2.1');
  });

  it('refuses bad input', () => {
    expect(() => nextVersion('0.2', [], 'auto')).toThrow();
    // @ts-expect-error not a bump
    expect(() => nextVersion('0.2.0', [], 'huge')).toThrow();
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion('01.2.3x')).toBeNull();
  });

  it('writes only the package version into Cargo files', () => {
    const toml =
      '[package]\nname = "dura-format"\nversion = "0.2.0"\n\n[dependencies]\nserde = { version = "1" }\n';
    expect(setCargoTomlVersion(toml, '0.2.5')).toBe(toml.replace('0.2.0', '0.2.5'));
    const lock =
      '[[package]]\nname = "dura-dep"\nversion = "0.2.0"\n\n[[package]]\nname = "dura-format"\nversion = "0.2.0"\n';
    expect(setCargoLockVersion(lock, 'dura-format', '0.2.5')).toBe(
      '[[package]]\nname = "dura-dep"\nversion = "0.2.0"\n\n[[package]]\nname = "dura-format"\nversion = "0.2.5"\n',
    );
    expect(() => setCargoLockVersion(lock, 'missing', '1.0.0')).toThrow();
  });
});
