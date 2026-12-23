import type { AuthOnlyClient } from '../lib/supabaseClient';
import type { ApiErrorDetails, ApiErrorEnvelope } from '../types/api';
import { currentSessionEpoch, useAuthStore } from '../features/auth/authStore';
import { useVersionStore } from '../features/version/versionStore';
import { APP_VERSION } from '../lib/appVersion';
import { logger } from '../lib/logger';
import { runtimeEnv } from '../lib/runtimeEnv';
import { getSupabase } from '../lib/supabase';

const BASE_URL = '/api';
/** Longest wait for a response (headers and body) before the request counts as unreachable. */
export const REQUEST_TIMEOUT_MS = runtimeEnv.requestTimeoutMs;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** For errors about one cart line: which item, and how many are left. */
  readonly details?: ApiErrorDetails;

  constructor(status: number, code: string, message: string, details?: ApiErrorDetails) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** True when the request never reached the API (network down, proxy failure). */
  get isUnreachable(): boolean {
    return this.status === 0 || this.code === 'UNREACHABLE';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Attach the bearer token when one exists. Defaults to true. */
  auth?: boolean;
  signal?: AbortSignal;
  keepalive?: boolean;
  /** Sent as is, with its own type, in place of a JSON `body` (a photo's bytes). */
  blob?: Blob;
  /** Longer than REQUEST_TIMEOUT_MS for a request that carries a file on a slow connection. */
  timeoutMs?: number;
  /** Read a 2xx body as bytes, not JSON (a private photo); errors are still the JSON envelope. */
  asBlob?: boolean;
}

function isErrorEnvelope(value: unknown): value is ApiErrorEnvelope {
  if (typeof value !== 'object' || value === null || !('error' in value)) return false;
  const error = (value as { error: unknown }).error;
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

let loadFailureLogged = false;

/**
 * supabase-js, or CLIENT_RELOAD_REQUIRED (client-only, never sent by the server) when its chunk failed to load twice:
 * the failure is kept for the page's life (lib/supabase.ts), so the ErrorState showing it offers Reload instead of a
 * retry. The cart, the checkout draft and its idempotency key are persisted, so the reload loses nothing.
 */
export async function loadSupabase(): Promise<AuthOnlyClient> {
  try {
    return await getSupabase();
  } catch (error) {
    // Once per page life: every later call fails with the same kept rejection. The name only: the message holds a URL.
    if (!loadFailureLogged) {
      loadFailureLogged = true;
      logger.error('Sign-in module failed to load', {
        name: error instanceof Error ? error.name : typeof error,
      });
    }
    throw new ApiError(
      0,
      'CLIENT_RELOAD_REQUIRED',
      "We couldn't load sign-in. Reload the page to continue.",
    );
  }
}

async function currentAccessToken(): Promise<string | undefined> {
  return (await (await loadSupabase()).auth.getSession()).data.session?.access_token;
}

/**
 * An empty body is null (a 204, or a 200 a proxy emptied). A 2xx body that is not JSON was not written by the API (a
 * captive portal's sign-in page): it throws, which `request` turns into the unreachable state, never a null result.
 * An error page that is not JSON (nginx's 502) is null too, and the status decides the error.
 */
function parseBody(text: string, ok: boolean): unknown {
  if (text === '') return null;
  try {
    return JSON.parse(text);
  } catch (err) {
    if (ok) throw err;
    return null;
  }
}

/**
 * The response public/boot.js started for `path` before the app ran, once: the landing page's public read, so its data
 * is on the way while the app's code is still downloading. Only a public GET of the same path takes it, and only while
 * fresh. `signal` (our timeout, the caller's abort) ends its download too.
 */
function takeEarlyResponse(path: string, signal: AbortSignal): Promise<Response> | undefined {
  const early = typeof window === 'undefined' ? undefined : window.__KHANHA_EARLY__;
  if (!early || early.path !== path) return undefined;
  window.__KHANHA_EARLY__ = undefined;
  const { controller, expires, response } = early;
  if (Date.now() >= expires) {
    controller.abort();
    return undefined;
  }
  if (signal.aborted) controller.abort();
  else signal.addEventListener('abort', () => controller.abort(), { once: true });
  return response;
}

/** `work`, or the abort's reason once `signal` aborts: a response started elsewhere still ends at our deadline. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return Promise.race([
    work,
    new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    ),
  ]);
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true, signal, keepalive, blob, timeoutMs, asBlob } = options;
  // supabase-js hands out the current access token, refreshing it first when it has expired. Public requests
  // (auth: false) never load it.
  const token = auth ? await currentAccessToken() : undefined;
  // The session this request belongs to: a late 401 for an account that has since signed out must not end the next one.
  const epoch = currentSessionEpoch();

  // Same origin (Vite proxy, nginx), so the custom header costs no CORS preflight.
  const headers: Record<string, string> = {
    Accept: asBlob ? 'image/*, application/json' : 'application/json',
    'X-Client-Version': APP_VERSION,
  };
  if (blob) headers['Content-Type'] = blob.type;
  else if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  // A stalled connection must end in the unreachable state, never an endless skeleton. The timer covers the body
  // read too. The caller's own abort still rethrows as an AbortError. (No AbortSignal.any: older iOS Safari lacks it.)
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs ?? REQUEST_TIMEOUT_MS);

  let response: Response;
  let payload: unknown;
  const early =
    method === 'GET' && !auth && !asBlob ? takeEarlyResponse(path, controller.signal) : undefined;
  try {
    response = early
      ? await abortable(early, controller.signal)
      : await fetch(`${BASE_URL}${path}`, {
          method,
          headers,
          body: blob ?? (body === undefined ? undefined : JSON.stringify(body)),
          signal: controller.signal,
          keepalive,
        });
    // A body that dies mid-read on an error status still has its status: read it as empty so the 401/426 handlers
    // run. On a 2xx it is unreachable. Our timeout and the caller's abort are rethrown by the check below.
    if (asBlob && response.ok) {
      payload = await response.blob();
      if (controller.signal.aborted) throw controller.signal.reason;
    } else {
      let text = '';
      try {
        text = await abortable(response.text(), controller.signal);
      } catch (readErr) {
        if (response.ok) throw readErr;
      }
      if (controller.signal.aborted) throw controller.signal.reason;
      payload = parseBody(text, response.ok);
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    // debug only: a polling screen that goes offline would otherwise log every few seconds.
    logger.debug('API unreachable', { method, path, timedOut: controller.signal.aborted });
    throw new ApiError(
      0,
      'UNREACHABLE',
      "We couldn't reach the server. Check your connection and try again.",
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }

  if (!response.ok) {
    // requestId matches the server's log line for this request. A 4xx is expected, so only 5xx is an error.
    const context = {
      method,
      path,
      status: response.status,
      requestId: response.headers.get('x-request-id'),
    };
    if (response.status >= 500) logger.error('API request failed', context);
    else logger.debug('API request rejected', context);
    if (response.status === 401 && auth && token && currentSessionEpoch() === epoch) {
      useAuthStore.getState().clearSession();
    }
    // This build is older than the server's minimum (426 CLIENT_OUTDATED): App shows the refresh banner.
    if (response.status === 426) useVersionStore.getState().markOutdated();
    if (isErrorEnvelope(payload)) {
      const { code, message, details } = payload.error;
      throw new ApiError(
        response.status,
        code,
        message,
        typeof details === 'object' && details !== null ? details : undefined,
      );
    }
    if (response.status >= 500) {
      throw new ApiError(
        response.status,
        'UNREACHABLE',
        "We couldn't reach the server. Please try again in a moment.",
      );
    }
    throw new ApiError(response.status, 'INTERNAL', 'Something went wrong.');
  }

  return payload as T;
}
