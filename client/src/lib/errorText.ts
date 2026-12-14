import { ApiError } from '../services/api';
import { tr } from './i18n';

/**
 * What to keep in state when a call fails: the server's own sentence, else `fallback`. It is kept as it came (the
 * English key of a fixed sentence, or whatever the server wrote) and translated with `t(message)` where it is drawn.
 * A message translated when it was made would keep that language through a switch (LangGate keeps the page mounted),
 * and a request still in flight when staff switch would store it in the language it started in.
 */
export const errorText = (
  err: unknown,
  fallback: string = tr('Something went wrong. Please try again.'),
): string => (err instanceof ApiError ? err.message : fallback);
