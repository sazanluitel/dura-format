import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { ask } from '@tauri-apps/plugin-dialog';
import { byId, toast } from '../ui/dom';
import { hasUnsavedChanges } from '../document/unsaved';

/**
 * Updates (desktop app). Rust checks the newest GitHub release and downloads it in the background; the
 * Update button appears once it is ready, and installing waits for the user's click.
 */
export const AUTO_KEY = 'dura.update.auto';
/** Not at once: the app's start (and the file it was opened for) comes first. */
export const FIRST_CHECK_MS = 20_000;
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** On unless the user turned it off. */
export function autoCheckOn(store: Pick<Storage, 'getItem'>): boolean {
  return store.getItem(AUTO_KEY) !== '0';
}

export function updateLabel(version: string): string {
  return `Update to ${version}`;
}

let ready: string | null = null;
let checking = false;
let installing = false;
let current = '';
let firstTimer: ReturnType<typeof setTimeout> | undefined;
let everyTimer: ReturnType<typeof setInterval> | undefined;

const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('[data-update]')];

function info(text: string, warn = false): void {
  const p = byId('updInfo');
  p.textContent = text;
  p.classList.toggle('warn', warn);
}

function idleInfo(): string {
  if (ready) return `Version ${ready} is ready. Click ${updateLabel(ready)} at the top right to install it.`;
  return current ? `You have version ${current}.` : '';
}

function show(): void {
  for (const b of buttons()) {
    b.hidden = !ready;
    b.disabled = installing;
    const label = b.querySelector('[data-update-label]');
    if (label) label.textContent = installing ? 'Installing…' : ready ? updateLabel(ready) : 'Update';
  }
  if (!checking) info(idleInfo());
}

async function check(manual: boolean): Promise<void> {
  if (checking || installing) return;
  checking = true;
  if (manual) info('Checking for updates…');
  byId<HTMLButtonElement>('updCheck').disabled = true;
  try {
    ready = await invoke<string | null>('update_prepare');
    checking = false;
    show();
    if (manual && !ready) info(`You have the newest version${current ? ` (${current})` : ''}.`);
  } catch (err) {
    checking = false;
    console.warn('Could not check for updates', err);
    if (manual) info('Could not check for updates. Check the internet connection and try again.', true);
  } finally {
    byId<HTMLButtonElement>('updCheck').disabled = false;
  }
}

async function install(): Promise<void> {
  if (!ready || installing) return;
  if (hasUnsavedChanges()) {
    const go = await ask('The open PDF has changes that are not saved. Update now and lose them?', {
      title: 'Update Dura Format',
      kind: 'warning',
      okLabel: 'Update',
      cancelLabel: 'Cancel',
    });
    if (!go) return;
  }
  installing = true;
  show();
  try {
    // Windows: the installer takes over and starts the new version. Linux: the password prompt, then a restart.
    await invoke('update_install');
  } catch (err) {
    console.error('Could not install the update', err);
    installing = false;
    show();
    toast('Could not install the update. Try again.');
  }
}

function schedule(on: boolean): void {
  clearTimeout(firstTimer);
  clearInterval(everyTimer);
  if (!on) return;
  firstTimer = setTimeout(() => void check(false), FIRST_CHECK_MS);
  everyTimer = setInterval(() => void check(false), CHECK_EVERY_MS);
}

export async function initUpdates(): Promise<void> {
  try {
    current = await getVersion();
  } catch (err) {
    console.warn('Could not read the app version', err);
  }
  byId('updRow').hidden = false;
  const auto = byId<HTMLInputElement>('updAuto');
  auto.checked = autoCheckOn(localStorage);
  auto.onchange = () => {
    localStorage.setItem(AUTO_KEY, auto.checked ? '1' : '0');
    schedule(auto.checked);
    if (auto.checked) void check(false);
  };
  byId('updCheck').onclick = () => void check(true);
  for (const b of buttons()) b.onclick = () => void install();
  show();
  schedule(auto.checked);
}
