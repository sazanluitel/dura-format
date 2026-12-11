import { invoke } from '@tauri-apps/api/core';
import { byId, toast } from '../ui/dom';

/** "Not now" hides the question for this long; it comes back later in case the user changes their mind. */
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
const SNOOZE_KEY = 'dura.defaultAsk.snoozedUntil';

type Status = 'default' | 'other' | 'unsupported';

const status = (): Promise<Status> => invoke<Status>('pdf_default_status');

function snoozed(): boolean {
  const until = Number(localStorage.getItem(SNOOZE_KEY));
  return Number.isFinite(until) && until > Date.now();
}

/**
 * Desktop app on Windows: if another app opens PDFs, offer to make Dura Format the default. Windows only
 * lets the user do that, in Settings, so the button opens that page; when the user comes back to the
 * app, the choice is checked again.
 */
export async function offerDefaultPdfApp(): Promise<void> {
  if (snoozed()) return;
  let now: Status;
  try {
    now = await status();
  } catch (err) {
    console.warn('Could not check the default PDF app', err);
    return;
  }
  if (now !== 'other') return;
  const bar = byId('defaultAsk');
  bar.hidden = false;

  const recheck = async () => {
    if ((await status().catch(() => 'unsupported' as Status)) !== 'default') return;
    bar.hidden = true;
    window.removeEventListener('focus', recheck);
    toast('Dura Format now opens your PDFs');
  };
  byId('defaultGo').onclick = async () => {
    try {
      await invoke('open_default_apps_settings');
      window.addEventListener('focus', recheck);
    } catch (err) {
      console.error(err);
      toast('Could not open Windows Settings. Open Settings > Apps > Default apps and choose Dura Format.');
    }
  };
  byId('defaultLater').onclick = () => {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
    bar.hidden = true;
  };
}
