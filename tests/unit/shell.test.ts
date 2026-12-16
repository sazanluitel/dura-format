import { describe, expect, it } from 'vitest';
import { nextPanel } from '../../src/ui/shell';

describe('side panels', () => {
  it('opens the panel that was clicked', () => {
    expect(nextPanel(null, 'tools')).toBe('tools');
    expect(nextPanel('sign', 'tools')).toBe('tools');
  });
  it('closes the panel when its own button is clicked again', () => {
    expect(nextPanel('tools', 'tools')).toBeNull();
    expect(nextPanel('settings', 'settings')).toBeNull();
  });
});
