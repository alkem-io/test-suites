import {
  errors,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Request,
} from '@playwright/test';
import {
  readViewer,
  registerTestUser,
  setPlatformRoles,
  testConfig,
  TestUser,
  type GraphqlActor,
} from '@alkemio/tests-lib';
// The API track's helpers, used as they are: one implementation of the Kratos
// calls, the RFC 6238 codes, the raw GraphQL documents and the throwaway
// users and organisations for both tracks.
import {
  errorCodes,
  readSecondFactorRequirement,
  readServedUser,
  type SecondFactorRequirement,
} from '../../../../server-api/src/functional-api/second-factor/_support/graphql';
import {
  deleteThrowawayUser,
  type ThrowawayUser,
} from '../../../../server-api/src/functional-api/second-factor/_support/throwaway';
import { totpCode } from '../../../../server-api/src/functional-api/second-factor/_support/totp';
import { TIERS } from '../../../config/playwright.shared';
import { grantCookieConsent } from '../helpers/cookies.helper';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import { fillSecret } from '../helpers/login.helper';
import { openSettingsSection } from '../helpers/settings-section.helper';
import { navigateToLoginPageFromMenu } from '../authentication/login-page-objects';
import { fillUpSignInPageElements } from '../identity-flows/signin-page-objects';
import {
  logoutMenuItem,
  logInHeaderLink,
  passwordField,
  signInButton,
  userMenuAvatar,
} from '../authentication/common-authentication-page-elements';

/**
 * Shared steps of the second-factor walks. Every string below is the en copy
 * of the client's own translation files (crd-auth `secondFactor.*`,
 * `secondFactorPage.*`; crd-contributorSettings `user.security.twoStep.*`;
 * crd-layout `secondFactorReminder.*`).
 */

export const baseUrl = (
  process.env.ALKEMIO_BASE_URL || 'http://localhost:3400'
).replace(/\/$/, '');

/** The harness password every throwaway identity is created with. */
export const password = testConfig.password;

export const COPY = {
  secondStepTitle: 'Two-step verification',
  codeField: 'Authentication code',
  recoveryCodeField: 'Recovery code',
  verify: 'Verify',
  useRecoveryCode: 'Use a recovery code',
  useSecurityKey: 'Use a security key',
  pageTitle: 'Set up two-step verification',
  pageRequired:
    'Your account requires two-step verification. Set up a second factor below to continue.',
  pageEnrolled: 'Your second factor is set up. Sign in again to continue.',
  pageSecondWay:
    'Your account needs a second way to pass the second step: an authenticator app, another security key, or recovery codes. Add one below, then sign in again.',
  signInAgain: 'Sign in again',
  refusalToast: 'Two-step verification is required for your account.',
  sectionTitle: 'Two-step verification',
  authenticatorTitle: 'Authenticator app',
  qrAlt: 'QR code for your authenticator app',
  codeFromApp: 'Code from the app',
  confirm: 'Confirm',
  authenticatorActive: 'Your authenticator app is active.',
  secondWayNeeded:
    'Your account needs a second way to pass the second step: an authenticator app, another security key, or recovery codes. Add one below, then sign in again.',
  secondWayAdded:
    'Your second way to pass the second step is set up. Sign in again so it counts.',
  secondWaySuggested:
    'Two-step verification is on. Now add a second way to pass the second step (an authenticator app, another security key, or recovery codes), so you can still sign in if you lose this one.',
  remove: 'Remove',
  removeAuthenticatorTitle: 'Remove the authenticator app?',
  recoveryTitle: 'Recovery codes',
  needsFactor: 'Set up an authenticator app or a security key first.',
  generate: 'Generate recovery codes',
  shownOnce:
    'Save these codes somewhere safe now. They will not be shown again.',
  copy: 'Copy codes',
  copied: 'Copied',
  savedCodes: 'I have saved these codes',
  recoveryActive: 'You have recovery codes.',
  removeRecovery: 'Remove recovery codes',
  removeRecoveryTitle: 'Remove your recovery codes?',
  securityKeysTitle: 'Passkeys and security keys',
  keyName: 'Name of the key',
  addKey: 'Add a security key',
  noKeys: 'No security keys added yet.',
  removeKey: (name: string) => `Remove ${name}`,
  removeKeyTitle: (name: string) => `Remove the security key "${name}"?`,
  reminderAction: 'Set it up',
  reminderDismiss: 'Dismiss',
  reminderPrefix: 'Use two-step verification by',
  reminderText: (deadline: string) =>
    `Use two-step verification by ${deadline}: set it up, or sign in again with it if you already have. After that date you cannot use Alkemio without it.`,
  reminderSecondWayAction: 'Add one',
  reminderSecondWayPrefix: 'Add a second way to pass the second step by',
  reminderSecondWayText: (deadline: string) =>
    `Add a second way to pass the second step by ${deadline}: an authenticator app, another security key, or recovery codes. Then sign in again. After that date you cannot use Alkemio with one way only.`,
  orgRuleSwitch: 'Require two-step verification for members',
  orgRuleTurnOffConfirm: 'Stop requiring',
} as const;

/**
 * What the server says of this browser's own sign-in, read through the
 * browser's session cookie: the requirement as the server evaluates it for
 * this session, and the methods the sign-in used.
 *
 * On server-go `satisfied` is "this sign-in passed the second step" and
 * `secondWayNeeded` is "it counted fewer than two ways to pass it" (the count
 * the server took from Kratos at the sign-in), for a member a rule covers and
 * for one no rule covers alike. So `satisfied: true, secondWayNeeded: true`
 * is a second-factor sign-in that counted one way, and `secondWayNeeded:
 * false` beside it is one that counted two. The legacy walks read the same
 * two facts from the session record in Redis (`acr`, `second_factor_ways`);
 * no store is read here.
 */
export const sessionSecondFactor = async (
  pageOrContext: Page | BrowserContext
): Promise<SecondFactorRequirement & { authMethods: string[] }> => {
  const actor = await sessionActor(pageOrContext);
  const requirement = await readSecondFactorRequirement(actor);
  expect(requirement.status).toBe(200);
  expect(errorCodes(requirement)).toEqual([]);
  const served = await readServedUser(actor);
  expect(errorCodes(served)).toEqual([]);
  return {
    ...requirement.body.data!.viewer.secondFactorRequirement,
    authMethods: served.body.data!.viewer.session.authMethods,
  };
};

/** A fresh browser session with cookie consent granted up front. */
export const freshPage = async (
  browser: Browser
): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext();
  await grantCookieConsent(context);
  return { context, page: await context.newPage() };
};

/** A user holding exactly one platform role, signed in by address on first use. */
export type RoleUser = { userId: string; actor: GraphqlActor };

/**
 * A throwaway registration granted exactly `role` by the global admin: the
 * Platform Support that resets a member, the Platform Audit Reader that reads
 * the audit trail. Remove it with `removeRoleUser`.
 */
export const seedRoleUser = async (
  role: string,
  tag: string
): Promise<RoleUser> => {
  const user = await registerTestUser({
    prefix: `sf-ui-${tag}`,
    name: { first: 'role', last: tag },
  });
  const granted = await setPlatformRoles(
    user.id,
    [role],
    TestUser.GLOBAL_ADMIN
  );
  if (granted.error) {
    throw new Error(
      `second-factor: grant ${role} failed: ${JSON.stringify(granted.error)}`
    );
  }
  return { userId: user.id, actor: { email: user.email } };
};

/** Takes the role back, then removes the user. */
export const removeRoleUser = async (
  user: RoleUser | undefined
): Promise<void> => {
  if (!user) return;
  await setPlatformRoles(user.userId, [], TestUser.GLOBAL_ADMIN);
  await deleteThrowawayUser(user);
};

/** The user's handle: the `/user/<handle>/…` segment of their own pages. */
export const handleOf = async (user: ThrowawayUser): Promise<string> => {
  const actor = must(await readViewer(user.actor), `read ${user.email}`).viewer
    .actor as { handle?: string | null } | null;
  if (!actor?.handle) {
    throw new Error(`second-factor: ${user.email} has no handle`);
  }
  return actor.handle;
};

/** The password step from the header's "Log in" link. */
export const submitPassword = async (
  page: Page,
  email: string
): Promise<void> => {
  await navigateToLoginPageFromMenu(baseUrl, page);
  await fillUpSignInPageElements(email, password, page);
  await signInButton(page).click();
};

export const secondStepHeading = (page: Page): Locator =>
  page.getByRole('heading', { name: COPY.secondStepTitle, exact: true });

/** The second step's code field (the label carries a required-field suffix). */
export const secondStepCodeField = (page: Page): Locator =>
  page.getByRole('textbox', { name: new RegExp(`^${COPY.codeField}`) });

export const secondStepRecoveryField = (page: Page): Locator =>
  page.getByRole('textbox', { name: new RegExp(`^${COPY.recoveryCodeField}`) });

/**
 * Submits one value at the second step and waits for the identity provider's
 * answer to that submission (a native form POST to the login flow).
 */
export const submitSecondStep = async (
  page: Page,
  field: Locator,
  value: string
): Promise<void> => {
  await fillSecret(field, value);
  await Promise.all([
    page.waitForResponse(
      r =>
        r.request().method() === 'POST' &&
        r.url().includes('/self-service/login')
    ),
    page.getByRole('button', { name: COPY.verify, exact: true }).click(),
  ]);
};

/**
 * Arms a waiter for the next GraphQL answer that carries the member's
 * second-factor requirement — the read the reminder renders from. Register it
 * before the navigation that triggers the read.
 */
export const requirementRead = (page: Page) =>
  page.waitForResponse(response => {
    if (!response.url().includes('graphql') || !response.ok()) return false;
    try {
      const query: unknown = response.request().postDataJSON()?.query;
      return (
        typeof query === 'string' && query.includes('secondFactorRequirement')
      );
    } catch {
      return false;
    }
  });

/** Signed in: the authenticated header, and no "Log in" link. */
export const expectSignedIn = async (page: Page): Promise<void> => {
  await expect(userMenuAvatar(page)).toBeVisible();
  await expect(
    page
      .getByRole('banner')
      .getByRole('button', { name: 'Notifications', exact: true })
  ).toBeVisible();
  await expect(logInHeaderLink(page)).toHaveCount(0);
};

export const logOut = async (page: Page): Promise<void> => {
  await userMenuAvatar(page).click();
  await logoutMenuItem(page).click();
  await expect(logInHeaderLink(page)).toBeVisible();
};

/**
 * How long an absence is held. The client has no product constant for when a
 * toast or the reminder mounts, so the window is the budget a positive check
 * of the same element would have been given: shorter, and an absence could
 * pass only because the element had not mounted yet.
 */
const ABSENCE_HOLD_MS = TIERS.long.expect;

/** Fails with `message` if `locator` becomes visible within the hold. */
export const expectStaysAbsent = async (
  locator: Locator,
  message: string
): Promise<void> => {
  const appeared = await locator
    .first()
    .waitFor({ state: 'visible', timeout: ABSENCE_HOLD_MS })
    .then(
      () => true,
      (error: unknown) => {
        if (error instanceof errors.TimeoutError) return false;
        throw error;
      }
    );
  expect(appeared, message).toBe(false);
};

/**
 * On /second-factor: one notice — `pageRequired` for a member with no second
 * factor, `pageSecondWay` for one with a single way (D55) — and the refusal
 * never reached a toast.
 */
export const expectRefusalPage = async (
  page: Page,
  notice: string = COPY.pageRequired
): Promise<void> => {
  await page.waitForURL(url => url.pathname === '/second-factor');
  await expect(
    page.getByRole('heading', { name: COPY.pageTitle, exact: true })
  ).toBeVisible();
  await expect(page.getByText(notice, { exact: true })).toHaveCount(1);
  await expectStaysAbsent(
    page.getByText(COPY.refusalToast, { exact: true }),
    'the second-factor refusal reached a toast'
  );
};

/**
 * "Sign in again" from /second-factor, with both steps. The identity provider
 * may still hold the first-step session and ask for the code alone.
 */
export const signInAgainFromRefusalPage = async (
  page: Page,
  email: string,
  secret: string
): Promise<void> => {
  await page.getByRole('link', { name: COPY.signInAgain, exact: true }).click();
  await expect(passwordField(page).or(secondStepCodeField(page))).toBeVisible();
  if (await passwordField(page).isVisible()) {
    await fillUpSignInPageElements(email, password, page);
    await signInButton(page).click();
  }
  await expect(secondStepHeading(page)).toBeVisible();
  await submitSecondStep(page, secondStepCodeField(page), totpCode(secret));
};

/** The user's own Security tab, scrolled to the two-step section. */
export const openSecurityTab = async (
  page: Page,
  handle: string
): Promise<Locator> => {
  await page.goto(
    `${baseUrl}/user/${handle}/settings/security#two-step-verification`
  );
  await openSettingsSection(page, COPY.sectionTitle);
  return block(page, COPY.authenticatorTitle);
};

/** One block of the two-step section (Authenticator app, Recovery codes…). */
export const block = (page: Page, title: string): Locator =>
  page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });

/** The key the setup form shows beside the QR code ("Key: <base32>"). */
export const shownAuthenticatorKey = async (page: Page): Promise<string> => {
  const authenticator = block(page, COPY.authenticatorTitle);
  await expect(
    authenticator.getByRole('img', { name: COPY.qrAlt, exact: true })
  ).toBeVisible();
  // first(): a strict read that matched twice would print the key.
  const keyLine = authenticator.getByText(/^Key:\s/).first();
  const secret = ((await keyLine.textContent()) ?? '')
    .replace(/^Key:\s*/, '')
    .trim();
  // A boolean, so a failure message never carries the key.
  expect(/^[A-Z2-7]+=*$/.test(secret)).toBe(true);
  return secret;
};

/**
 * Enrols the authenticator app from the setup form on screen (Security, or
 * the /second-factor page): reads the key shown beside the QR code, confirms
 * it with a computed code, and returns the key.
 */
export const enrolAuthenticatorOnPage = async (page: Page): Promise<string> => {
  const authenticator = block(page, COPY.authenticatorTitle);
  const secret = await shownAuthenticatorKey(page);
  await fillSecret(
    authenticator.getByRole('textbox', { name: COPY.codeFromApp, exact: true }),
    totpCode(secret)
  );
  await authenticator
    .getByRole('button', { name: COPY.confirm, exact: true })
    .click();
  return secret;
};

/**
 * Generates recovery codes in the two-step section on screen (Security, or
 * the /second-factor page) and confirms them; returns the codes shown. In
 * Chromium it also copies them, and sees the button say so.
 */
export const generateRecoveryCodesOnPage = async (
  page: Page,
  context: BrowserContext,
  browserName: string,
  // On /second-factor a confirmed second way makes the page "enrolled", which no
  // longer renders the enrolment UI: the caller asserts the page's enrolled copy.
  { onRefusalPage = false }: { onRefusalPage?: boolean } = {}
): Promise<string[]> => {
  const recovery = block(page, COPY.recoveryTitle);
  await recovery
    .getByRole('button', { name: COPY.generate, exact: true })
    .click();
  await expect(
    recovery.getByText(COPY.shownOnce, { exact: true })
  ).toBeVisible();
  const codes = (await recovery.getByRole('listitem').allTextContents()).map(
    c => c.trim()
  );
  expect(codes.length).toBeGreaterThan(0);
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
      origin: baseUrl,
    });
    await recovery
      .getByRole('button', { name: COPY.copy, exact: true })
      .click();
    await expect(
      recovery.getByRole('button', { name: COPY.copied, exact: true })
    ).toBeVisible();
  }
  await recovery
    .getByRole('button', { name: COPY.savedCodes, exact: true })
    .click();
  if (onRefusalPage) {
    await expect(
      page.getByText(COPY.pageEnrolled, { exact: true })
    ).toBeVisible();
    await expect(recovery).toHaveCount(0);
    return codes;
  }
  await expect(
    recovery.getByText(COPY.recoveryActive, { exact: true })
  ).toBeVisible();
  // Shown once: once confirmed, neither the notice nor the codes are on screen.
  await expect(recovery.getByText(COPY.shownOnce, { exact: true })).toHaveCount(
    0
  );
  await expect(recovery.getByRole('listitem')).toHaveCount(0);
  return codes;
};

/**
 * A CDP virtual authenticator on `page` (Chromium only): a platform
 * authenticator that holds resident keys and verifies the user without a
 * prompt, so a WebAuthn ceremony completes on its own.
 */
export const addVirtualAuthenticator = async (page: Page): Promise<void> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
};

/**
 * A GET that never throws on status. A transport error is rethrown with the
 * path and Playwright's first line only: its call log lists the request's
 * headers, which carry the session cookie or the bearer.
 */
export const getQuietly = async (
  api: APIRequestContext,
  url: string,
  headers?: Record<string, string>
): Promise<APIResponse> => {
  try {
    return await api.get(url, { headers, failOnStatusCode: false });
  } catch (error) {
    const reason = (error instanceof Error ? error.message : '').split('\n')[0];
    throw new Error(
      `second-factor: GET ${new URL(url).pathname} failed in transport: ${reason}`
    );
  }
};

/** Chromium's errors for a host the page could not reach (the walks run on Chromium). */
const UNREACHABLE = [
  'ERR_CONNECTION_REFUSED',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_CLOSED',
  'ERR_CONNECTION_TIMED_OUT',
  'ERR_TIMED_OUT',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_ADDRESS_UNREACHABLE',
];

/** The identity provider's own routes; its answers are what the walk drives. */
const IDENTITY_ROUTES = '/ory/';

/**
 * Every request of the page that failed at the network level — a host that
 * could not be reached, a refused connection — and every same-origin request
 * /second-factor sent (or its own load) that was answered 401 or 403: something
 * the refusal page needs, refused from behind the edge. A request the browser
 * aborted (a navigation cancelling an in-flight fetch) or blocked on a response
 * it did receive (ERR_BLOCKED_BY_RESPONSE: the host answered) is not such a
 * failure. The refusal that routes a session to /second-factor is a GraphQL
 * answer of 200, so it is not counted; neither is an identity provider answer.
 *
 * `sent` lists the same-origin requests seen with /second-factor as their
 * Referer: if none is, the referer is not reaching the listener and `failed`
 * proves nothing about the page's own requests.
 */
export const refusalPageRequests = (
  page: Page
): { failed: string[]; sent: string[] } => {
  const failed: string[] = [];
  const sent: string[] = [];
  const origin = new URL(baseUrl).origin;
  const watched = (url: URL) =>
    url.origin === origin && !url.pathname.startsWith(IDENTITY_ROUTES);
  // A same-origin request carries the page it was sent from as its Referer.
  const fromRefusalPage = (request: Request) => {
    const referer = request.headers().referer;
    return !!referer && new URL(referer).pathname === '/second-factor';
  };
  page.on('request', request => {
    const url = new URL(request.url());
    if (watched(url) && fromRefusalPage(request)) {
      sent.push(`${request.method()} ${url.pathname}`);
    }
  });
  page.on('requestfailed', request => {
    const reason = request.failure()?.errorText ?? '';
    if (UNREACHABLE.some(code => reason.includes(code))) {
      const url = new URL(request.url());
      failed.push(
        `${request.method()} ${url.origin}${url.pathname} (${reason})`
      );
    }
  });
  page.on('response', response => {
    if (response.status() !== 401 && response.status() !== 403) return;
    const url = new URL(response.url());
    if (!watched(url)) return;
    const request = response.request();
    if (url.pathname === '/second-factor' || fromRefusalPage(request)) {
      failed.push(`${request.method()} ${url.pathname} (${response.status()})`);
    }
  });
  return { failed, sent };
};
