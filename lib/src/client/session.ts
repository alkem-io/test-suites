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
