/**
 * Browserless sign-in for the rebuilt server.
 *
 * The server only trusts its own session cookie (`phoenix_session` on dev; the name is deployment
 * configuration, OIDC_sessionCookie_NAME), which the BFF sets at the end of an
 * OIDC code flow (core -> Hydra -> core login/consent -> core callback). The login step of that
 * flow accepts a live Kratos browser session, so the whole thing is plain HTTP:
 *
 *   1. Kratos browser login flow, driven as JSON  -> Kratos session cookie
 *   2. GET /api/auth/oidc/login, redirects followed by hand with a cookie jar -> server session cookie
 *
 * The result is the session cookie as a Cookie header value, to send with every GraphQL request.
 */

import { awaitMail } from './mail';

const MAX_REDIRECTS = 20;

class CookieJar {
  private readonly cookies = new Map<string, string>();

  store(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attributes.some(a => /^\s*max-age\s*=\s*(0|-\d+)\s*$/i.test(a));
      if (value === '' || expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  names(): string[] {
    return [...this.cookies.keys()];
  }

  has(name: string): boolean {
    return this.cookies.has(name);
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  /** Every cookie goes to every path: all hops stay on one origin, which `follow` enforces. */
  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

const request = async (jar: CookieJar, url: string, init: RequestInit = {}): Promise<Response> => {
  const response = await fetch(url, {
    ...init,
    redirect: 'manual',
    headers: { ...(init.headers as Record<string, string>), cookie: jar.header() },
  });
  jar.store(response);
  return response;
};

/** Follows redirects by hand so cookies set on intermediate hops are kept. Never leaves `origin`. */
const follow = async (jar: CookieJar, origin: string, start: string): Promise<string[]> => {
  const trail: string[] = [];
  let url = start;
  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    const response = await request(jar, url, { headers: { accept: 'text/html' } });
    await response.arrayBuffer();
    trail.push(`${response.status} ${new URL(url).pathname}`);
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) return trail;
    const next = new URL(location, url);
    if (next.origin !== origin) throw new Error(`sign-in redirect left ${origin}: ${next.origin}${next.pathname}`);
    url = next.toString();
  }
  throw new Error(`sign-in did not settle after ${MAX_REDIRECTS} redirects:\n${trail.join('\n')}`);
};

type KratosFlow = {
  ui: { action: string; nodes: { attributes: { name?: string; value?: unknown } }[]; messages?: { text: string }[] };
};

export const signIn = async (
  baseUrl: string,
  sessionCookie: string,
  email: string,
  password: string
): Promise<string> => {
  const origin = new URL(baseUrl).origin;
  const jar = new CookieJar();

  const flowResponse = await request(jar, `${baseUrl}/ory/kratos/public/self-service/login/browser`, {
    headers: { accept: 'application/json' },
  });
  if (!flowResponse.ok) throw new Error(`Kratos login flow: HTTP ${flowResponse.status}`);
  const flow = (await flowResponse.json()) as KratosFlow;
  const csrfToken = flow.ui.nodes.find(node => node.attributes.name === 'csrf_token')?.attributes.value;
  if (new URL(flow.ui.action).origin !== origin) throw new Error('Kratos login action is on another origin');

  const loginResponse = await request(jar, flow.ui.action, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'password', identifier: email, password, csrf_token: csrfToken }),
  });
  if (!loginResponse.ok) {
    // Never echo the response body: Kratos repeats the submitted form values in it.
    const body = (await loginResponse.json().catch(() => undefined)) as KratosFlow | undefined;
    const reason = body?.ui?.messages?.map(message => message.text).join('; ') ?? 'no message';
    throw new Error(`Kratos password login for ${email}: HTTP ${loginResponse.status} (${reason})`);
  }
  await loginResponse.arrayBuffer();

  const trail = await follow(jar, origin, `${baseUrl}/api/auth/oidc/login?returnTo=%2F`);
  if (!jar.has(sessionCookie)) {
    throw new Error(`OIDC hand-off for ${email} ended without ${sessionCookie} (cookies: ${jar.names().join(", ")}):\n${trail.join("\n")}`);
  }
  return `${sessionCookie}=${jar.get(sessionCookie)}`;
};

type KratosStep = {
  state?: string;
  session?: unknown;
  continue_with?: { action: string }[];
  ui?: {
    messages?: { text: string }[];
    nodes: { group?: string; attributes: { name?: string; value?: unknown }; messages?: { text: string }[] }[];
  };
};

/** Debug view of a Kratos answer that never includes submitted values. */
const describeStep = (status: number, step: KratosStep | undefined): string =>
  JSON.stringify({
    status,
    state: step?.state,
    session: step?.session ? 'yes' : 'no',
    continueWith: step?.continue_with?.map(item => item.action),
    messages: step?.ui?.messages?.map(message => message.text),
    fields: step?.ui?.nodes?.map(node => `${node.group}:${node.attributes.name}`),
    fieldMessages: step?.ui?.nodes?.flatMap(node =>
      (node.messages ?? []).map(message => `${node.attributes.name}: ${message.text}`)
    ),
  });

/**
 * Registers a new account through the Kratos browser registration flow, driven as JSON
 * (two posts: profile, then password). Verified against dev on 2026-12-02.
 *
 * The account cannot sign in until its address is verified: Kratos mails a link, which is read
 * from Swarmail and opened with a plain GET. There is no operation to delete a user afterwards.
 *
 * Returns a trace of the steps (no secrets) so a caller can see where a deployment differs.
 */
export const registerUser = async (
  baseUrl: string,
  mailUrl: string,
  user: { email: string; firstName: string; lastName: string; password: string }
): Promise<{ trace: string[] }> => {
  const startedMs = Date.now();
  const jar = new CookieJar();
  const trace: string[] = [];
  const flowResponse = await request(jar, `${baseUrl}/ory/kratos/public/self-service/registration/browser`, {
    headers: { accept: 'application/json' },
  });
  const flow = (await flowResponse.json()) as KratosFlow;
  const csrfToken = flow.ui.nodes.find(node => node.attributes.name === 'csrf_token')?.attributes.value;
  const traits = { email: user.email, name: { first: user.firstName, last: user.lastName }, accepted_terms: true };
  const post = async (body: Record<string, unknown>) => {
    const response = await request(jar, flow.ui.action, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ csrf_token: csrfToken, traits, ...body }),
    });
    const step = (await response.json().catch(() => undefined)) as KratosStep | undefined;
    trace.push(`${String(body.method)}: ${describeStep(response.status, step)}`);
    return step;
  };
  await post({ method: 'profile' });
  await post({ method: 'password', password: user.password });

  const mail = await awaitMail(mailUrl, { to: user.email, subject: 'verify', sinceMs: startedMs - 5_000 });
  const link = mail.links.find(candidate => candidate.includes('/self-service/verification'));
  if (!link || new URL(link).origin !== new URL(baseUrl).origin) {
    throw new Error(`verification mail for ${user.email} has no verification link on ${baseUrl}`);
  }
  const verified = await fetch(link, { redirect: 'manual' });
  trace.push(`verification link: HTTP ${verified.status}`);
  return { trace };
};
