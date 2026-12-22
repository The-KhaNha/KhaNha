import { MemoryStore, type Options } from 'express-rate-limit';
import { env } from './env';

/**
 * A fixed-window count per key in this process's memory, for a limit that is not a middleware (the WhatsApp webhook and
 * worker): each call counts once, and answers whether the key is still within `limit`. 0 is no limit. A second process
 * counts separately, as a second API instance's rate limiters do.
 */
export function memoryLimit(
  prefix: string,
  limit: number,
  windowMs = env.RATE_LIMIT_WINDOW_MS,
): (key: string) => Promise<boolean> {
  if (limit === 0) return async () => true;
  const store = new MemoryStore();
  store.init({ windowMs } as Options);
  return async (key) => (await store.increment(`${prefix}:${key}`)).totalHits <= limit;
}
