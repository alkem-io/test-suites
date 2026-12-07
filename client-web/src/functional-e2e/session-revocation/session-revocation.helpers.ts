// plan: client-web/src/functional-e2e/session-revocation/session-revocation-test-plan.md
//       (scenarios from docs/qa/6315-session-revocation-test-plan.md, Stream B)
//
// Helpers for the session-revocation walks: what happens to a signed-in
// browser session when its account is ended (on Phoenix: its sign-in
// identity is removed — see `endAccount`).
//
// W2 Tier 0 item 2 (docs/qa/server-rebuild/client-net-audit/README.md § 4):
// every oracle here is a GraphQL outcome read through `@alkemio/tests-lib`, or
// what the user sees in the browser. Nothing depends on a Kratos `error_code`,
// on the session cookie's name or wire format, on the anonymous actor's id, or
// on the BFF's `id-token-hint` route (which the client resolves on the identity
// subdomain, not the app origin).
//
// The credential under test is the browser context's cookie jar, snapshotted
// as a lib actor (`sessionActor`). A snapshot taken before the deletion and
// replayed afterwards is the "stale session" — whatever the server names its
// cookies. The lib sends it on its own HTTP client, so a probe never changes
// the browser's jar; only the browser's own requests do.

import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { deleteIdentity, registerTestUser, testConfig, type GraphqlActor, type TestUserAccount, probeViewer } from '@alkemio/tests-lib';
import { loginViaCrd } from '../helpers/login.helper';
import { sessionActor } from '../helpers/lib-actor.helper';

export const baseUrl = (
  process.env.ALKEMIO_BASE_URL || 'http://localhost:3400'
).replace(/\/$/, '');

export const password = process.env.AUTH_TEST_HARNESS_PASSWORD || 'change_me';

/**
 * Substrings that must never appear on the wire once a session is revoked
 * (FR-021 / SC-006, response slice). Generic token names only: an absence
 * check on a server-internal key name would pass vacuously once it is renamed.
 */
export const TOKEN_MATERIAL_MARKERS = [
  'id_token',
  'access_token',
  'refresh_token',
];

// --------------------------------------------------------------------------
// The credential and what the server makes of it
// --------------------------------------------------------------------------

/**
 * The browser context's credential as it is NOW, as a lib actor. Taken before
 * an account is ended and replayed after it, it is the stale session.
 */
export const credentialOf = (context: BrowserContext): Promise<GraphqlActor> =>
  sessionActor(context);

export interface WhoAmI {
  status: number;
  /** The user the server attached to this credential, or null for none. */
  userId: string | null;
  /** The GraphQL errors, if any. */
  errors: { message?: string; extensions?: { code?: string } }[];
  /** Whether `viewer` resolved at all (it does for an anonymous visitor). */
  meResolved: boolean;
  /** The serialised body, for leak scans and byte comparisons. */
  raw: string;
}

/**
 * `viewer { id session { authenticated } }` on the session GraphQL endpoint,
 * sent with exactly the actor's Cookie header (none for `{ cookieHeader: '' }`).
 * Raw fetch, not the lib's `execute`: the status and the byte-exact body are
 * part of what is asserted. An anonymous viewer resolves with
 * `authenticated: false` and the nil id — reported as no user.
 */
export const whoAmI = async (actor: GraphqlActor): Promise<WhoAmI> => {
  // Raw status + body from the lib's probe (sends exactly the actor's Cookie header; none for `{ cookieHeader: '' }`).
  const { status, body: raw } = await probeViewer(actor);
  const response = { status };
  let body:
    | {
        data?: {
          viewer?: { id: string; session: { authenticated: boolean } } | null;
        } | null;
        errors?: WhoAmI['errors'];
      }
    | undefined;
  try {
    body = JSON.parse(raw);
  } catch {
    body = undefined;
  }
  const viewer = body?.data?.viewer;
  return {
    status: response.status,
    userId: viewer?.session.authenticated ? viewer.id : null,
    errors: body?.errors ?? [],
    meResolved: Boolean(viewer),
    raw,
  };
};

/** The credential is accepted and resolves to exactly this user. */
export const expectResolvesTo = (who: WhoAmI, userId: string, what: string) => {
  expect(who.status, `${what}: HTTP status`).toBe(200);
  expect(who.errors, `${what}: GraphQL errors`).toEqual([]);
  expect(who.userId, `${what}: the user behind the session`).toBe(userId);
};

/**
 * The credential is REFUSED: an HTTP 401 with a GraphQL error and nothing
 * resolved. This is the server#6315 property — an ended session is loudly
 * refused, never silently served as an anonymous visitor.
 */
export const expectRefused = (who: WhoAmI, what: string) => {
  expect(who.status, `${what}: must not be a silent 200`).not.toBe(200);
  expect(who.status, `${what}: HTTP status`).toBe(401);
  expect(who.errors.length, `${what}: GraphQL errors`).toBeGreaterThan(0);
  expect(who.meResolved, `${what}: \`viewer\` must not resolve`).toBe(false);
  expect(who.userId, `${what}: no user`).toBeNull();
};

/**
 * Whatever the server does with this credential, it is not this user and not
 * a server error: refused (401), or an anonymous visitor (200, no user).
 */
export const expectNotTheUser = (who: WhoAmI, userId: string, what: string) => {
  expect(who.status, `${what}: no server error`).toBeLessThan(500);
  expect([200, 401], `${what}: HTTP status`).toContain(who.status);
  expect(who.userId, `${what}: must not resolve to the user`).not.toBe(userId);
  if (who.status === 200) {
    expect(who.errors, `${what}: anonymous read has no errors`).toEqual([]);
    expect(who.userId, `${what}: anonymous`).toBeNull();
  }
};

// --------------------------------------------------------------------------
// Disposable subjects — these walks end their subject's account, so a shared
// persona is never acceptable.
// --------------------------------------------------------------------------

export interface DisposableUser {
  email: string;
  firstName: string;
  lastName: string;
  /** Alkemio user (actor) id. */
  userId: string;
  /** The Kratos identity behind it. */
  identityId: string;
}

/**
 * A verified, disposable user: Kratos self-service registration + its own
 * verification mail (`registerTestUser`); core captures the Alkemio user.
 */
export const provisionDisposableUser = async (
  label = 'srb'
): Promise<DisposableUser> => {
  const firstName = `Srb${label.replace(/[^a-z]/gi, '')}`;
  const lastName = 'Revocation';
  const account: TestUserAccount = await registerTestUser({
    prefix: `srb-${label}`,
    name: { first: firstName, last: lastName },
  });
  return {
    email: account.email,
    firstName,
    lastName,
    userId: account.id,
    identityId: account.identityId,
  };
};

/**
 * A fresh identity for an address whose previous identity was ended (SRB-E2):
 * registered and verified again, so the same email can sign in.
 */
export const reregister = async (subject: DisposableUser): Promise<DisposableUser> => {
  const account = await registerTestUser({
    email: subject.email,
    name: { first: subject.firstName, last: subject.lastName },
  });
  return { ...subject, userId: account.id, identityId: account.identityId };
};

// --------------------------------------------------------------------------
// Ending an account
// --------------------------------------------------------------------------

/**
 * Ends the subject's account out of band, without touching its browser
 * sessions (which are what is measured).
 *
 * PHOENIX GAP: Phoenix has no user deletion mutation (the legacy
 * `deleteUser(deleteIdentity)` the server#6315 walks drove). The only
 * account-ending path is removing the sign-in identity through the Kratos
 * admin API; Phoenix's BFF refuses every session of a removed identity on the
 * next request (401 UNAUTHENTICATED — probed 2026-12-03). These walks
 * therefore measure revocation on identity removal; the Alkemio user row
 * stays behind.
 */
export const endAccount = (subject: DisposableUser): Promise<void> =>
  deleteIdentity(subject.identityId);

/**
 * Waits until the server refuses `actor` (at most `timeoutMs`). Phoenix
 * propagates an identity removal to the BFF asynchronously: the first request
 * right after the Kratos delete can still resolve to the user, ~250 ms later
 * it is refused (measured 2026-12-03, 4/4 runs). The legacy `deleteUser`
 * awaited the revocation inside the mutation; identity removal does not, so
 * the walks wait for the cut-over and then assert as before.
 */
export const waitUntilRefused = async (
  actor: GraphqlActor,
  timeoutMs = 10_000
): Promise<void> => {
  await expect
    .poll(async () => (await whoAmI(actor)).status, {
      message: 'the ended session is refused',
      timeout: timeoutMs,
      intervals: [100, 250, 500, 1000],
    })
    .toBe(401);
};

/** Teardown: remove the sign-in identity (idempotent — a 404 is fine). */
export const endAccountIfPresent = async (
  subject?: DisposableUser
): Promise<void> => {
  if (subject) await deleteIdentity(subject.identityId);
};

// --------------------------------------------------------------------------
// Browser sessions
// --------------------------------------------------------------------------

export interface LoggedInSession {
  context: BrowserContext;
  page: Page;
}

/** The banner control only a signed-in visitor gets. */
export const notificationsButton = (page: Page) =>
  page
    .getByRole('banner')
    .getByRole('button', { name: 'Notifications', exact: true });

export const logInHeaderLink = (page: Page) =>
  page.getByRole('link', { name: 'Log in', exact: true });

/**
 * Sign an email in through the real SPA form in its OWN browser context, so
 * each call is a distinct server session (SRB-E1 needs three). Never the
 * persona storage-state cache: it is keyed by email and these subjects get
 * deleted. Waits for the signed-in banner, not for a URL.
 */
export const openLoggedInSession = async (
  browser: Browser,
  email: string
): Promise<LoggedInSession> => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginViaCrd(page, email, password, baseUrl);
  await expect(notificationsButton(page)).toBeVisible();
  return { context, page };
};

/** Close every context. Leaked contexts hold live sessions. */
export const closeSessions = async (
  ...sessions: (LoggedInSession | undefined)[]
): Promise<void> => {
  for (const session of sessions) {
    await session?.context.close();
  }
};

/**
 * The cookies that carry a signed-in session on the server
 * origin: the HttpOnly cookies a signed-in context holds there. Derived, not
 * hard-coded, so SRB-N2 forges whatever the server under test actually uses.
 */
export const sessionCookies = async (
  context: BrowserContext
): Promise<{ name: string; value: string }[]> =>
  (await context.cookies(baseUrl)).filter(
    cookie => cookie.httpOnly
  );
