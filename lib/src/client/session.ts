import { testConfig } from '../config/config';

/**
 * A signed-in browser session on Phoenix: the cookie the BFF sets at the end of the OIDC login.
 *
 * Phoenix serves no bearer login for the harness: core refuses to start with non-interactive login
 * enabled, and a Kratos API-flow session token is not accepted as a bearer (401 UNAUTHENTICATED). The only
 * way in is the browser login, which the harness drives over plain HTTP with manual redirects:
 *
 *   GET /api/auth/oidc/login → Hydra → core /api/oidc/login → Kratos browser login flow (/login?flow=…)
 *   GET  {kratos}/self-service/login/flows?id=…           → csrf_token + ui.action
 *   POST ui.action (password form)                          → core login accept → Hydra → core consent
 *        → Hydra → /api/auth/oidc/callback                  → Set-Cookie: <session cookie>
 *
 * The same chain as phoenix/bench/oidc-witness/witness.py. The session cookie's name is deployment
 * configuration (`alkemio_session` on the dev stack, `phoenix_local_session` on the local one), so the harness
 * takes whatever cookie the callback sets.
 */
export type Session = {
  email: string;
  /** Ready to send as the `Cookie` request header. */
  cookieHeader: string;
  cookieName: string;
};

class CookieJar {
  private readonly cookies = new Map<string, string>();

  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /** Stores every Set-Cookie of a response; returns the names it set. */
  take(response: Response): string[] {
    const names: string[] = [];
    for (const raw of response.headers.getSetCookie()) {
      const [pair] = raw.split(';');
      const i = pair.indexOf('=');
      if (i < 0) continue;
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (value === '' || /max-age=0/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
        names.push(name);
      }
    }
    return names;
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }
}

const isRedirect = (status: number) => status >= 300 && status < 400;

export class LoginError extends Error {}

/**
 * Signs `email` in through the BFF and returns its session cookie. A transient failure of the redirect chain
 * (seen under load: the callback sets no cookie) is retried up to twice; a refused password or an unverified
 * address fails at once.
 */
export const loginWithPassword = async (
  email: string,
  password: string = testConfig.password,
): Promise<Session> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await loginOnce(email, password);
    } catch (e) {
      lastError = e;
      const message = String((e as Error)?.message ?? e);
      if (/refused by Kratos|not verified/.test(message)) throw e;
      await new Promise(resolve => setTimeout(resolve, 500 * attempt));
    }
  }
  throw lastError;
};

/**
 * One sign-in attempt, no retry. For the test that pins "a new user's first sign-in is accepted at once"; everything
 * else uses `loginWithPassword`.
 */
export const loginWithPasswordOnce = (email: string, password: string = testConfig.password): Promise<Session> =>
  loginOnce(email, password);

/** How long a new user's first sign-in may be refused before `firstLoginWithPassword` gives up. */
const FIRST_SIGN_IN_WAIT_MS = 30_000;

/**
 * The first sign-in of a user that was registered and verified a moment ago.
 *
 * On server-go a new identity reaches the platform through a background step (identity capture). Until it has run for
 * this identity the sign-in is refused ("subject has no linked actor") and ends on `/login?app_signin=failed` with no
 * session cookie: the product defect of server-go#164. With the stack idle the step takes a few milliseconds; while
 * several test files run side by side it falls behind in waves (measured 2026-12-15 on develop 56a32a3: 27 of 501 new
 * users waited 1 to 4 seconds, 4 of them longer than the three attempts of `loginWithPassword`). This helper waits
 * for exactly that refusal, up to 30 seconds, so the defect does not fail every test that merely needs a new user. A
 * user whose registration gives up here stays on the platform with default settings, forum e-mail included. The rule
 * itself is pinned by one test (create-user.it-spec.ts, skipped while #164 is open). Remove the wait when #164 is
 * fixed.
 */
export const firstLoginWithPassword = async (email: string, password: string = testConfig.password): Promise<Session> => {
  const deadline = Date.now() + FIRST_SIGN_IN_WAIT_MS;
  for (;;) {
    try {
      return await loginWithPassword(email, password);
    } catch (e) {
      const refusedForNow = /set no session cookie/.test(String((e as Error)?.message ?? e));
      if (!refusedForNow || Date.now() > deadline) throw e;
    }
  }
};

const loginOnce = async (email: string, password: string): Promise<Session> => {
  const jar = new CookieJar();
  const send = async (url: string, init: RequestInit = {}) => {
    const response = await fetch(url, {
      ...init,
      redirect: 'manual',
      headers: { ...(init.headers as Record<string, string>), cookie: jar.header() },
    });
    return { response, set: jar.take(response) };
  };

  // 1. To the Kratos browser login flow.
  let url = `${testConfig.baseUrl}/api/auth/oidc/login`;
  let flowId: string | null = null;
  for (let hop = 0; hop < 15 && !flowId; hop++) {
    const { response } = await send(url);
    if (!isRedirect(response.status)) {
      throw new LoginError(
        `login of ${email}: expected a redirect from ${url}, got ${response.status}`,
      );
    }
    url = new URL(response.headers.get('location') as string, url).toString();
    flowId = new URL(url).searchParams.get('flow');
  }
  if (!flowId) throw new LoginError(`login of ${email}: no Kratos login flow reached`);

  // 2. The flow's form.
  const { response: flowResponse } = await send(
    `${testConfig.kratosPublicUrl}/self-service/login/flows?id=${flowId}`,
    { headers: { accept: 'application/json' } },
  );
  const flow = (await flowResponse.json()) as {
    ui: { action: string; nodes: { attributes: { name?: string; value?: string } }[] };
  };
  const csrf = flow.ui.nodes.find(n => n.attributes.name === 'csrf_token')?.attributes.value;
  if (!csrf) throw new LoginError(`login of ${email}: the login flow carries no csrf_token`);

  // 3. Submit the password and follow the chain to the BFF callback.
  let next: { url: string; init: RequestInit } | undefined = {
    url: flow.ui.action,
    init: {
      method: 'POST',
      body: new URLSearchParams({ method: 'password', identifier: email, password, csrf_token: csrf }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
    },
  };
  let sessionCookie: string | undefined;
  const hops: string[] = [];
  for (let hop = 0; hop < 20 && next; hop++) {
    const { response, set } = await send(next.url, next.init);
    hops.push(`${response.status} ${next.url.split('?')[0]}`);
    if (new URL(next.url).pathname === '/api/auth/oidc/callback') {
      sessionCookie = set.find(name => !name.startsWith('ory_') && !name.startsWith('csrf_token'));
    }
    if (!isRedirect(response.status)) {
      if (response.status >= 400) {
        const body = await response.text();
        throw new LoginError(
          `login of ${email} failed at ${next.url.split('?')[0]}: ${response.status} ${body.slice(0, 300)}`,
        );
      }
      break;
    }
    const location = new URL(response.headers.get('location') as string, next.url);
    if (location.pathname === '/verify') {
      throw new LoginError(`login of ${email} refused: the address is not verified (Kratos require_verified_address)`);
    }
    // The Kratos UI page again means the password was refused: the flow carries the reason.
    if (location.pathname === '/login' && location.searchParams.get('flow')) {
      const again = await send(
        `${testConfig.kratosPublicUrl}/self-service/login/flows?id=${location.searchParams.get('flow')}`,
        { headers: { accept: 'application/json' } },
      );
      const messages = JSON.stringify(((await again.response.json()) as any)?.ui?.messages ?? []);
      throw new LoginError(`login of ${email} refused by Kratos: ${messages}`);
    }
    next = { url: location.toString(), init: {} };
  }
  if (!sessionCookie) {
    throw new LoginError(`login of ${email}: the BFF callback set no session cookie (chain: ${hops.join(' → ')})`);
  }
  return {
    email,
    cookieName: sessionCookie,
    cookieHeader: `${sessionCookie}=${jar.get(sessionCookie)}`,
  };
};

/** Ends a session at the BFF (best effort). */
export const logout = async (session: Session): Promise<void> => {
  await fetch(`${testConfig.baseUrl}/api/auth/oidc/logout`, {
    redirect: 'manual',
    headers: { cookie: session.cookieHeader },
  }).catch(() => undefined);
};
