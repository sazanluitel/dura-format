/**
 * Resolves after the next paint, so what was just opened is on screen. A hidden or minimized window never
 * paints (no animation frames), so it is not waited for: the window is then shown with the file already in
 * the page. The timeout covers webviews that stop frames without reporting the page as hidden; without it,
 * one stalled open would hold up every later one.
 */
export function painted(
  doc: Pick<Document, 'visibilityState'> = document,
  frame: (cb: () => void) => unknown = requestAnimationFrame,
  timeoutMs = 250,
): Promise<void> {
  if (doc.visibilityState === 'hidden') return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    frame(() =>
      frame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}
