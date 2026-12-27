// What every journey shares. No locator here reads copy: routes, form semantics and the `journey-*` test ids only, so
// renaming a button or restyling a screen does not fail a journey (docs/TESTING.md "Staging journeys").
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

export const STORE_SLUG = process.env.JOURNEY_STORE_SLUG || 'campus-cafe';

/** A skip would let the run finish green without testing anything, so a missing secret fails it. */
export function account(who: 'CUSTOMER' | 'STAFF' | 'MANAGER') {
  const email = process.env[`JOURNEY_${who}_EMAIL`];
  const password = process.env[`JOURNEY_${who}_PASSWORD`];
  if (!email || !password)
    throw new Error(
      `JOURNEY_${who}_EMAIL and JOURNEY_${who}_PASSWORD must both be set (the staging Environment).`,
    );
  return { email, password };
}

/** Collects CSP violations and page errors from every page of the context; `problems` must end empty. */
export async function watchContext(context: BrowserContext, problems: string[]) {
  await context.exposeFunction('reportCspViolation', (v: string) => problems.push(v));
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { reportCspViolation: (v: string) => void }).reportCspViolation(
        `CSP: ${e.effectiveDirective} ${e.blockedURI} on ${location.pathname}`,
      );
    });
  });
  context.on('weberror', (e) => problems.push(`Page error: ${e.error().message}`));
}

/** The page must already be on /login, or be about to be sent there (a section host keeps its own sign-in). */
export async function signIn(page: Page, who: Parameters<typeof account>[0]) {
  const { email, password } = account(who);
  await expect(page).toHaveURL(/\/login/);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page, `${who} could not sign in`).not.toHaveURL(/\/login/);
}

/**
 * Calls the API as the signed-in user of `page`, with the token and the client version the app itself sends (the API
 * answers 426 to a request below its `min_client_version`, and to one with none). Call before the navigation that
 * makes the app's first signed-in request.
 */
export function apiClient(page: Page) {
  let token: string | undefined;
  let origin: string | undefined;
  let version: string | undefined;
  page.on('request', (request) => {
    const url = new URL(request.url());
    const headers = request.headers();
    const auth = headers['authorization'];
    if (auth && url.pathname.startsWith('/api/'))
      [token, origin, version] = [auth, url.origin, headers['x-client-version']];
  });
  /** Any answer, whatever its status: for cleanup, and for steps that judge the status themselves. */
  const send = async (method: string, path: string, data?: unknown) => {
    await expect.poll(() => token, { message: 'no signed-in API request seen' }).toBeTruthy();
    const response = await page.request.fetch(`${origin}/api${path}`, {
      method,
      headers: { authorization: token!, ...(version && { 'x-client-version': version }) },
      data,
    });
    const text = await response.text();
    return {
      status: response.status(),
      body: (text.startsWith('{') ? JSON.parse(text) : null) as unknown,
    };
  };
  const ok = async <T>(method: string, path: string, data?: unknown) => {
    const { status, body } = await send(method, path, data);
    expect(status, `${method} ${path}`).toBeLessThan(300);
    return { status, body: body as T };
  };
  return {
    send,
    get: async <T>(path: string) => (await ok<T>('GET', path)).body,
    post: <T = unknown>(path: string, data: unknown = {}) => ok<T>('POST', path, data),
    patch: <T = unknown>(path: string, data: unknown) => ok<T>('PATCH', path, data),
    delete: (path: string) => ok('DELETE', path),
  };
}
export type Api = ReturnType<typeof apiClient>;

/**
 * For cleanup: `send`, retried a few times on a transport failure, 429 or 5xx. Never throws; status 0 means no answer
 * came.
 */
export async function sendRetrying(api: Api, method: string, path: string, data?: unknown) {
  let answer = { status: 0, body: null as unknown };
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    answer = await api.send(method, path, data).catch(() => ({ status: 0, body: null }));
    if (answer.status && answer.status !== 429 && answer.status < 500) break;
  }
  return answer;
}

/** Records what a cleanup left behind on staging, in the report and the run's log: never a failure of its own. */
export function notCleaned(description: string) {
  test.info().annotations.push({ type: 'not-cleaned', description });
  process.stderr.write(`Not cleaned up: ${description}\n`);
}

/** A signed-in person in a browser of their own. */
export async function openSession(
  browser: Browser,
  who: Parameters<typeof account>[0],
  problems: string[],
) {
  const context = await browser.newContext();
  await watchContext(context, problems);
  const page = await context.newPage();
  const api = apiClient(page);
  await page.goto(who === 'CUSTOMER' ? '/login' : '/staff');
  await signIn(page, who);
  return { context, page, api };
}

export const storeId = async (api: Api) =>
  (await api.get<{ store: { id: string } }>(`/stores/${STORE_SLUG}`)).store.id;

/** Records why part of a journey did not run (a flag that is off, data staging lacks): never a failure. */
export function skipped(description: string) {
  test.info().annotations.push({ type: 'skipped-step', description });
}
