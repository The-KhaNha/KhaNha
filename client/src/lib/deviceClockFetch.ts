import { runtimeEnv } from './runtimeEnv';

/**
 * supabase-js's fetch, with each issued token's `expires_at` restated on this device's clock. supabase-js compares the
 * server's `expires_at` with `Date.now()`, so a phone clock an hour or more fast saw every token as expired: it
 * refreshed on every call, and one refused refresh signed the user out. Measured from `expires_in` on the device's own
 * clock instead, the token lives its real length here; the API's JWKS check still enforces the true expiry.
 *
 * Every request also gets the API's deadline (`requestTimeoutMs`): supabase-js sets none, so a sign-in or a password
 * reset that never got an answer left its page loading for good. Aborted, it fails as supabase-js's retryable fetch
 * error, which the pages show as "couldn't reach the server".
 */
export async function deviceClockFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const caller = init?.signal;
  const follow = () => controller.abort(caller?.reason);
  if (caller?.aborted) follow();
  else caller?.addEventListener('abort', follow, { once: true });
  const timer = setTimeout(
    () => controller.abort(new DOMException('The request took too long.', 'TimeoutError')),
    runtimeEnv.requestTimeoutMs,
  );
  // Raced as well as passed on: a body that stalls after its headers must hit the deadline too.
  const aborted = new Promise<never>((_resolve, reject) =>
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
      once: true,
    }),
  );
  aborted.catch(() => {});
  let response: Response;
  let text: string;
  try {
    response = await Promise.race([fetch(input, { ...init, signal: controller.signal }), aborted]);
    // Auth answers are small JSON: read whole here, inside the deadline, and handed on rebuilt.
    text = await Promise.race([response.text(), aborted]);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', follow);
  }
  const answer = (content: string) =>
    new Response(content === '' ? null : content, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  const url = input instanceof Request ? input.url : String(input);
  if (!response.ok || !new URL(url, window.location.href).pathname.endsWith('/auth/v1/token')) {
    return answer(text);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return answer(text);
  }
  if (typeof body !== 'object' || body === null) return answer(text);
  const { expires_in: expiresIn } = body as { expires_in?: unknown };
  if (typeof expiresIn !== 'number') return answer(text);
  return answer(JSON.stringify({ ...body, expires_at: Math.floor(Date.now() / 1000) + expiresIn }));
}
