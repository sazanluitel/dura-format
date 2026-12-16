import { describe, expect, it } from 'vitest';
import { parseThemePref, resolveTheme } from '../../src/ui/theme';

describe('theme preference', () => {
  it('keeps known values', () => {
    expect(parseThemePref('light')).toBe('light');
    expect(parseThemePref('dark')).toBe('dark');
    expect(parseThemePref('system')).toBe('system');
  });
  it('falls back to the system for missing or unknown values', () => {
    for (const bad of [null, '', 'Dark', 'blue', ' light']) expect(parseThemePref(bad)).toBe('system');
  });
  it('follows the system only when asked to', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});
