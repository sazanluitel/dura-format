import { invoke } from '@tauri-apps/api/core';
import { byId, toast } from '../ui/dom';

/** The Screenshot row of Settings (desktop app). Capturing itself happens in Rust. */
export interface ShotSettings {
  supported: boolean;
  /** "windows": a small helper listens for the shortcut. "linux": the desktop's own shortcuts do. */
  platform: 'windows' | 'linux' | 'other';
  enabled: boolean;
  running: boolean;
  shortcut: string;
  /** null until the helper has tried this shortcut. */
  registered: boolean | null;
  /** Linux desktops the app cannot add the shortcut to (KDE, Sway, ...): the command to add there. */
  manual: string | null;
}

/** A finished screenshot handed to the main window: u16 name length, UTF-8 name, PNG bytes. */
export function parseOpenedShot(buf: ArrayBuffer): { name: string; bytes: Uint8Array } | null {
  if (buf.byteLength < 3) return null;
  const n = new DataView(buf).getUint16(0, true);
  if (2 + n >= buf.byteLength) return null;
  const name = new TextDecoder().decode(new Uint8Array(buf, 2, n)) || 'Screenshot.png';
  return { name, bytes: new Uint8Array(buf, 2 + n) };
}

interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** A key press as a shortcut ("Ctrl+Shift+S"); null while only modifiers are held, or with the Windows key. */
export function comboFromKey(e: KeyLike): string | null {
  if (e.metaKey) return null;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(e.code)) key = e.code;
  else if (e.code === 'PrintScreen') key = 'PrintScreen';
  if (!key) return null;
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  return [...mods, key].join('+');
}

export function describeShot(s: ShotSettings): { text: string; warn: boolean } {
  if (s.manual)
    return {
      text: `To take screenshots from any app, add a keyboard shortcut (such as ${s.shortcut}) in your desktop's keyboard settings that runs this command:`,
      warn: false,
    };
  if (!s.enabled)
    return { text: `Off. Turn it on to take screenshots with ${s.shortcut} from any app.`, warn: false };
  if (s.registered === false)
    return {
      text: `${s.shortcut} is already used by another app (WeChat uses Alt+A). Choose another shortcut.`,
      warn: true,
    };
  if (!s.running)
    return { text: 'The screenshot helper is not running. Turn it off and on again.', warn: true };
  if (s.registered === null) return { text: 'Checking the shortcut…', warn: false };
  if (s.platform === 'linux')
    return {
      text: `Press ${s.shortcut} in any app, drag over what you want, then press Enter to copy it. Your desktop listens for the shortcut (its keyboard settings), so nothing extra runs in the background.`,
      warn: false,
    };
  return {
    text: `Press ${s.shortcut} in any app, drag over what you want, then press Enter to copy it. A small helper starts with Windows to listen for the shortcut.`,
    warn: false,
  };
}

function show(s: ShotSettings): void {
  const manual = !!s.manual;
  byId('shotOn').closest('label')!.hidden = manual;
  byId('shotKey').closest('div')!.hidden = manual;
  byId('shotMan').hidden = !manual;
  byId('shotCmd').textContent = s.manual ?? '';
  byId<HTMLInputElement>('shotOn').checked = s.enabled;
  const key = byId<HTMLButtonElement>('shotKey');
  key.textContent = s.shortcut;
  key.disabled = !s.enabled;
  const d = describeShot(s);
  const info = byId('shotInfo');
  info.textContent = d.text;
  info.classList.toggle('warn', d.warn);
}

function showError(err: unknown): void {
  const info = byId('shotInfo');
  info.textContent =
    typeof err === 'string' ? err : err instanceof Error ? err.message : 'Could not change the setting';
  info.classList.add('warn');
}

let current: ShotSettings | null = null;

async function apply(enabled: boolean, shortcut: string): Promise<void> {
  try {
    current = await invoke<ShotSettings>('shot_configure', { enabled, shortcut });
    show(current);
    // The helper tries the shortcut in the background; ask again until it has answered.
    for (let i = 0; i < 6 && current.enabled && current.registered === null; i++) {
      await new Promise((r) => setTimeout(r, 250));
      current = await invoke<ShotSettings>('shot_settings');
      show(current);
    }
  } catch (err) {
    console.error('Could not change the screenshot setting', err);
    if (current) show(current);
    showError(err);
  }
}

function recordKey(button: HTMLButtonElement): void {
  if (!current) return;
  button.classList.add('rec');
  button.textContent = 'Press the keys…';
  const stop = () => {
    removeEventListener('keydown', onKey, true);
    button.removeEventListener('blur', stop);
    button.classList.remove('rec');
    if (current) button.textContent = current.shortcut;
  };
  const onKey = (e: KeyboardEvent) => {
    // The keys go to the recorder only, not to the app's own shortcuts.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') return stop();
    const combo = comboFromKey(e);
    if (!combo) return;
    stop();
    void apply(true, combo);
  };
  addEventListener('keydown', onKey, true);
  button.addEventListener('blur', stop);
}

export async function initScreenshotSettings(): Promise<void> {
  try {
    current = await invoke<ShotSettings>('shot_settings');
  } catch (err) {
    console.warn('Screenshot settings are not available', err);
    return;
  }
  if (!current.supported) return;
  byId('shotRow').hidden = false;
  show(current);
  byId<HTMLInputElement>('shotOn').onchange = (e) => {
    void apply((e.target as HTMLInputElement).checked, current?.shortcut ?? 'Alt+A');
  };
  const key = byId<HTMLButtonElement>('shotKey');
  key.onclick = () => recordKey(key);
  byId('shotCopyCmd').onclick = () => {
    const cmd = current?.manual;
    if (!cmd) return;
    navigator.clipboard.writeText(cmd).then(
      () => toast('Command copied'),
      (err: unknown) => {
        console.error('Could not copy the command', err);
        toast('Could not copy; select the command and copy it');
      },
    );
  };
}
