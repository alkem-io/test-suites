import { testConfig, type Session } from '@alkemio/tests-lib';
import { CookieJar } from './kratos';
import { totpCode } from './totp';

/**
 * Platform sessions for the second-factor suite. Phoenix serves no bearer for the harness and no way to fabricate a
 * session: every session here is a real sign-in through the BFF (`/api/auth/oidc/login` → Hydra → the Kratos browser
 * login → `/api/auth/oidc/callback`), with the second step answered when Kratos asks for it. What the session knows
 * about the sign-in (its `acr`, the ways to pass the second step the account held) is therefore what the server
 * itself read, never a statement of the harness.
 */
export type SecondStepAnswer = { totpSecret: string } | { recoveryCode: string };

export type SignIn = {
  email: string;
  password?: string;
  /** How to answer the second step when Kratos asks for it. */
  second?: SecondStepAnswer;
};

export class SignInRefused extends Error {}

const isRedirect = (status: number) => status >= 300 && status < 400;

const SIGN_IN_ATTEMPTS = 3;
const MAX_PASSWORD_STEPS = 5;

/**
 * Signs in through the BFF and returns the session cookie. A chain that ends with no cookie (seen under load) is
 * retried; a refusal by Kratos, a second step that is owed with no answer given, or a login lockout fails at once.
 */
export const signIn = async (who: SignIn): Promise<Session> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= SIGN_IN_ATTEMPTS; attempt++) {
    try {
      return await signInOnce(who);
    } catch (e) {
      if (e instanceof SignInRefused) throw e;
      lastError = e;
    }
  }
  throw lastError;
};

const signInOnce = async (who: SignIn): Promise<Session> => {
  const jar = new CookieJar();
  const get = async (url: string, accept = 'text/html') => {
    const response = await fetch(url, { redirect: 'manual', headers: { cookie: jar.header(), accept } });
    return { response, set: jar.take(response.headers) };
  };
  const post = async (url: string, form: Record<string, string>) => {
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        cookie: jar.header(),
        accept: 'text/html',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(form),
    });
    return { response, set: jar.take(response.headers) };
  };

  // A flow answered once and shown again is a refusal. A NEW flow after an accepted password is Kratos asking again
  // (`refresh=true`): core sends the browser there when the sign-in is not later than a cutoff on the account (a
  // support reset in the same second), and the member signs in again.
  const answered = new Set<string>();
  let passwords = 0;
  const hops: string[] = [];
  let url = `${testConfig.baseUrl}/api/auth/oidc/login`;
  let sessionCookie: string | undefined;
  for (let hop = 0; hop < 40; hop++) {
    const current = new URL(url);
    // The Kratos UI page: read the flow and answer the step it asks for.
    if (current.origin === new URL(testConfig.baseUrl).origin && current.pathname === '/login') {
      if (current.searchParams.get('lockout')) {
        throw new SignInRefused(`sign-in of ${who.email}: the login proxy locked the runner out`);
      }
      const flowId = current.searchParams.get('flow');
      if (!flowId) throw new Error(`sign-in of ${who.email}: the login page carries no flow`);
      const { response: flowResponse } = await get(
        `${testConfig.kratosPublicUrl}/self-service/login/flows?id=${flowId}`,
        'application/json'
      );
      const flow = (await flowResponse.json()) as {
        requested_aal?: string;
        ui?: { action: string; messages?: { id: number; text: string }[]; nodes: any[] };
      };
      if (!flow.ui) throw new Error(`sign-in of ${who.email}: the login flow could not be read (${flowResponse.status})`);
      const csrf = flow.ui.nodes.find(n => n.attributes?.name === 'csrf_token')?.attributes?.value ?? '';
      // Messages only: the flow's nodes may carry what the member typed.
      const messages = [...(flow.ui.messages ?? []), ...flow.ui.nodes.flatMap(n => n.messages ?? [])]
        .map(m => `${m.id}:${m.text}`)
        .join('; ');
      let form: Record<string, string>;
      if (flow.requested_aal === 'aal2') {
        if (answered.has(flowId)) {
          throw new SignInRefused(`sign-in of ${who.email}: Kratos refused the second step: ${messages}`);
        }
        if (!who.second) {
          throw new SignInRefused(`sign-in of ${who.email}: Kratos asks for the second step and none was given`);
        }
        form =
          'totpSecret' in who.second
            ? { method: 'totp', totp_code: totpCode(who.second.totpSecret), csrf_token: csrf }
            : { method: 'lookup_secret', lookup_secret: who.second.recoveryCode, csrf_token: csrf };
      } else {
        if (answered.has(flowId)) {
          throw new SignInRefused(`sign-in of ${who.email}: Kratos refused the password: ${messages}`);
        }
        if (++passwords > MAX_PASSWORD_STEPS) {
          throw new Error(`sign-in of ${who.email}: Kratos asked for the password ${passwords} times: ${messages}`);
        }
        form = {
          method: 'password',
          identifier: who.email,
          password: who.password ?? testConfig.password,
          csrf_token: csrf,
        };
      }
      answered.add(flowId);
      const { response } = await post(flow.ui.action, form);
      hops.push(`${response.status} POST ${new URL(flow.ui.action).pathname}`);
      if (!isRedirect(response.status)) {
        throw new Error(`sign-in of ${who.email}: the login submission answered ${response.status}`);
      }
      url = new URL(response.headers.get('location') as string, flow.ui.action).toString();
      continue;
    }
    if (current.pathname === '/verify') {
      throw new SignInRefused(`sign-in of ${who.email}: the address is not verified`);
    }
    const { response, set } = await get(url);
    hops.push(`${response.status} ${current.pathname}`);
    if (current.pathname === '/api/auth/oidc/callback') {
      sessionCookie = set.find(name => !name.startsWith('ory_') && !name.startsWith('csrf_token'));
    }
    if (!isRedirect(response.status)) {
      if (response.status >= 400) {
        throw new Error(`sign-in of ${who.email} failed at ${current.pathname}: ${response.status}`);
      }
      break;
    }
    url = new URL(response.headers.get('location') as string, url).toString();
  }
  if (!sessionCookie) {
    throw new Error(`sign-in of ${who.email}: the BFF callback set no session cookie (chain: ${hops.join(' → ')})`);
  }
  return { email: who.email, cookieName: sessionCookie, cookieHeader: `${sessionCookie}=${jar.get(sessionCookie)}` };
};

export type RestAnswer = { status: number; body: any; headers: Headers };

/** A GET on the gateway with the session's cookie; never follows a redirect. */
export const restGet = async (path: string, cookieHeader?: string): Promise<RestAnswer> => {
  let response: Response;
  try {
    response = await fetch(`${testConfig.baseUrl}${path}`, {
      redirect: 'manual',
      headers: { accept: 'application/json', ...(cookieHeader ? { cookie: cookieHeader } : {}) },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    // The request carries the session cookie: name the call, never the request.
    throw new Error(`second-factor: GET ${path} failed in transport: ${(e as Error)?.name ?? 'unknown error'}`);
  }
  const text = await response.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: response.headers };
};

/**
 * What the BFF answers for the session: `/api/auth/oidc/id-token-hint` is the web client's signed-in probe (200 with
 * the ID token and whether a second factor is required, 401 for no session).
 */
export const readMySessionRaw = (session: { cookieHeader: string }): Promise<RestAnswer> =>
  restGet('/api/auth/oidc/id-token-hint', session.cookieHeader);

/** Ends the session at the BFF: its record is destroyed and the cookie cleared. */
export const signOut = async (session: { cookieHeader: string }): Promise<number> => {
  const response = await fetch(`${testConfig.baseUrl}/api/auth/oidc/logout`, {
    redirect: 'manual',
    headers: { cookie: session.cookieHeader },
  });
  return response.status;
};
