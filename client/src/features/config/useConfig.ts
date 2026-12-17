import { useMemo } from 'react';
import { useResource } from '../../lib/useResource';
import { fetchConfig } from '../../services/config';
import type { Config } from '../../types/api';
import { CONFIG_FALLBACK } from './fallbacks';

/**
 * The server's configuration (limits, poll intervals, session length). Public and the same for everyone, so it is
 * persisted (CLAUDE.md §2c) and renders from the last copy at once; the fallbacks stand in until the first load and
 * whenever the API cannot be reached.
 */
export function useConfig(): Config {
  return useConfigState().config ?? CONFIG_FALLBACK;
}

/** The same, for a page that shows what the server says and must not pass a fallback off as it: null until it loads. */
export function useConfigState() {
  const { data, isLoading, error, reload } = useResource(fetchConfig, {
    key: 'config',
    persist: true,
  });
  // Memoised, so the object stays the same between renders.
  const config = useMemo(() => (data ? withFallback(CONFIG_FALLBACK, data) : null), [data]);
  // Not merged: an older API sends no `legal`, and the fallback's is no rule of this site.
  return { config, legal: data?.legal ?? null, isLoading, error, retry: reload };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `value` with every missing, null or wrongly typed field replaced by the fallback's, at every depth. A copy persisted
 * before a field existed, an API deployed behind this client, or a malformed response (`clientErrors: null`) would
 * otherwise hand a reader undefined and crash the app. Fields the fallback lacks (a new feature flag) pass through.
 */
export function withFallback<T>(fallback: T, value: unknown): T {
  if (value === null || value === undefined) return fallback;
  if (isPlainObject(fallback)) {
    if (!isPlainObject(value)) return fallback;
    const merged: Record<string, unknown> = { ...value };
    for (const key of Object.keys(fallback)) merged[key] = withFallback(fallback[key], value[key]);
    return merged as T;
  }
  if (Array.isArray(fallback) !== Array.isArray(value)) return fallback;
  if (fallback !== null && typeof value !== typeof fallback) return fallback;
  return value as T;
}
