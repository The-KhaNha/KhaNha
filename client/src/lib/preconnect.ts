/** Opens a connection to `url`'s origin ahead of its first request (credentials-free, as supabase-js asks). */
export function preconnect(url: string | undefined): void {
  if (!url) return;
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return;
  }
  if (origin === window.location.origin) return;
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.href = origin;
  link.crossOrigin = 'anonymous';
  document.head.append(link);
}
