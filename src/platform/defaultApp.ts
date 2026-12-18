import { invoke } from '@tauri-apps/api/core';
import { byId, toast } from '../ui/dom';
import { onImageOpened } from '../events';

/** "Not now" hides the question for this long; it comes back later in case the user changes their mind. */
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

type Status = 'default' | 'other' | 'unsupported';
type Kind = 'pdf' | 'image';

const KINDS: Record<
  Kind,
  { command: string; snooze: string; bar: string; go: string; later: string; done: string }
> = {
  pdf: {
    command: 'pdf_default_status',
    snooze: 'dura.defaultAsk.snoozedUntil',
    bar: 'defaultAsk',
    go: 'defaultGo',
    later: 'defaultLater',
    done: 'Dura Format now opens your PDFs',
  },
  image: {
    command: 'image_default_status',
    snooze: 'dura.defaultAskImage.snoozedUntil',
    bar: 'defaultAskImg',
    go: 'defaultGoImg',
    later: 'defaultLaterImg',
    done: 'Dura Format now opens your photos',
  },
};

const status = (kind: Kind): Promise<Status> =>
  invoke<Status>(KINDS[kind].command).catch((err: unknown) => {
    console.warn(`Could not check the default ${kind} app`, err);
    return 'unsupported' as Status;
  });

function snoozed(kind: Kind): boolean {
  const until = Number(localStorage.getItem(KINDS[kind].snooze));
  return Number.isFinite(until) && until > Date.now();
}

/** "settings": Windows, where only the user may choose, in Settings. "direct": Linux, where the app sets it. */
let how: 'settings' | 'direct' = 'settings';

/**
 * Windows only lets the user choose default apps, in Settings, so this opens that page; when the user
 * comes back to the app, the choice is checked again. On Linux the same call makes the change at once.
 */
async function openSettings(after: () => void): Promise<void> {
  try {
    await invoke('open_default_apps_settings');
    if (how === 'direct') {
      after();
      return;
    }
    const back = () => {
      window.removeEventListener('focus', back);
      after();
    };
    window.addEventListener('focus', back);
  } catch (err) {
    console.error(err);
    toast(
      how === 'direct'
        ? 'Could not make Dura Format the default app'
        : 'Could not open Windows Settings. Open Settings > Apps > Default apps and choose Dura Format.',
    );
  }
}

/** Desktop app: if another app opens these files, offer to make Dura Format the default. */
async function offer(kind: Kind): Promise<void> {
  const k = KINDS[kind];
  if (snoozed(kind) || (await status(kind)) !== 'other') return;
  const bar = byId(k.bar);
  bar.hidden = false;
  byId(k.go).onclick = () =>
    void openSettings(async () => {
      if ((await status(kind)) !== 'default') return;
      bar.hidden = true;
      toast(k.done);
      void showDefaults();
    });
  byId(k.later).onclick = () => {
    localStorage.setItem(k.snooze, String(Date.now() + SNOOZE_MS));
    bar.hidden = true;
  };
}

/** The Default apps row of Settings: which kinds Dura Format opens, and the button to change it. */
async function showDefaults(): Promise<void> {
  const [pdf, image] = await Promise.all([status('pdf'), status('image')]);
  if (pdf === 'unsupported' && image === 'unsupported') return;
  byId('defaultsRow').hidden = false;
  const word = (s: Status) => (s === 'default' ? 'Dura Format' : 'another app');
  byId('defaultsInfo').textContent = `PDFs open in ${word(pdf)}; photos open in ${word(image)}.`;
}

export async function offerDefaultApps(): Promise<void> {
  how = await invoke<'settings' | 'direct'>('default_apps_how').catch(() => 'settings' as const);
  if (how === 'direct') {
    const go = byId('defaultsGo');
    go.textContent = 'Make Dura Format the default';
    go.title = 'Opens PDFs and photos in Dura Format from now on';
  }
  void offer('pdf');
  void showDefaults();
  byId('defaultsGo').onclick = () => void openSettings(() => void showDefaults());
  // Asked the first time photos are viewed, not at start: someone who only reads PDFs is not bothered.
  let asked = false;
  onImageOpened(() => {
    if (asked) return;
    asked = true;
    void offer('image');
  });
}
