export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string): void {
  const t = byId('toast');
  t.textContent = message;
  t.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.style.opacity = '0'), 2200);
}

const svg = (body: string) => `<svg viewBox="0 0 24 24">${body}</svg>`;

export const ICONS = {
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  upload: svg('<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  rot: svg('<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>'),
  dl: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
};

export const hasDragType = (e: DragEvent, type: string): boolean =>
  !!e.dataTransfer && [...e.dataTransfer.types].includes(type);
