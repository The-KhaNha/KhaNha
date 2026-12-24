// Posted banner slides this device hid (P7-B.4), by id. Storage may be blocked or full (private mode): every access
// is guarded, and a device that cannot remember shows the slide again.
const DISMISSED_KEY = 'khanha_banner_dismissed';
/** The newest ids kept: a café has at most 10 slides up at once, so older ids belong to slides long gone. */
const KEEP = 50;

export function dismissedSlides(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function dismissSlide(id: string): void {
  try {
    const kept = [...dismissedSlides().filter((saved) => saved !== id), id].slice(-KEEP);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(kept));
  } catch {
    // Nothing to do: hiding is only a convenience.
  }
}
