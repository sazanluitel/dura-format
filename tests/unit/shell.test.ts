import { describe, expect, it } from 'vitest';
import { appMode, homeButtonOn, mainView, nextPanel } from '../../src/ui/shell';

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

describe('main view', () => {
  const base = { hasDocument: false, image: false, opening: false, homeWanted: false };
  it('shows Home when nothing is open or when asked for', () => {
    expect(mainView(base)).toBe('home');
    expect(mainView({ ...base, hasDocument: true, homeWanted: true })).toBe('home');
    expect(mainView({ ...base, image: true, homeWanted: true })).toBe('home');
  });
  it('shows the image viewer over an open PDF', () => {
    expect(mainView({ ...base, hasDocument: true })).toBe('pdf');
    expect(mainView({ ...base, hasDocument: true, image: true })).toBe('image');
    expect(mainView({ ...base, image: true })).toBe('image');
  });
  it('shows the PDF placeholders while a PDF opens, even from Home or the image viewer', () => {
    expect(mainView({ ...base, opening: true, homeWanted: true })).toBe('pdf');
    expect(mainView({ ...base, opening: true, image: true })).toBe('pdf');
  });
});

describe('app mode', () => {
  it('is image mode while photos are shown or one is marked up', () => {
    expect(appMode('image', false)).toBe('image');
    expect(appMode('pdf', true)).toBe('image');
  });
  it('is PDF mode for a PDF, and Home stays Home', () => {
    expect(appMode('pdf', false)).toBe('pdf');
    expect(appMode('home', true)).toBe('home');
  });
});

describe('Home rail button', () => {
  it('is marked only while Home shows with no panel open', () => {
    expect(homeButtonOn(true, null)).toBe(true);
    expect(homeButtonOn(true, 'tools')).toBe(false);
    expect(homeButtonOn(false, null)).toBe(false);
  });
});
