import { test as base, Browser, BrowserContext, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { ensureVerifiedIdentity, loginWithPassword, testConfig } from '@alkemio/tests-lib';
import { COOKIE_CONSENT_COOKIE } from '@src/functional-e2e/helpers/cookies.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || testConfig.baseUrl;

export interface AuthenticatedSessionOptions {
  storageStateName: string;
  /** Clean up storage state file after tests complete. Default: false (keep for debugging) */
  cleanupAfterTests?: boolean;
}

let sharedContext: BrowserContext;
let sharedPage: Page;

/**
 * Per-run cache of persona (email) → storage-state file: a persona signs in at most once per worker process.
 */
const personaStatePaths = new Map<string, string>();

function personaStatePath(email: string): string {
  const slug = email.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return path.join(process.cwd(), process.env.PW_AUTH_DIR || '.auth', `persona.${slug}.json`);
}

/**
 * The first/last name an identity gets when this fixture has to register it: the local part of the address split
 * on dots, e.g. `space.member@…` → "space member".
 */
function personaName(email: string): { first: string; last: string } {
  const parts = email.split('@')[0].split('.');
  return { first: parts[0], last: parts.length > 1 ? parts.slice(1).join(' ') : parts[0] };
}

/**
 * Signs `email` in on the Phoenix stack and persists the session as a Playwright storage state.
 *
 * Phoenix authenticates the browser with the BFF session cookie set at the end of the OIDC login. The harness
 * drives that login over HTTP (@alkemio/tests-lib `loginWithPassword` — the same Hydra → Kratos → consent →
 * callback chain the login form walks) and writes the resulting cookie, plus the cookie-consent cookie, into the
 * storage state. No page renders a login form here: only the authentication suite exercises the form itself.
 *
 * A missing identity (a spec's own persona, before its `beforeAll`) is registered and verified first.
 */
export async function ensurePersonaState(
  _browser: Browser,
  email: string,
  password: string = testConfig.password
): Promise<string> {
  const statePath = personaStatePath(email);
  const cached = personaStatePaths.get(email);
  if (cached && fs.existsSync(cached)) return cached;
  // A persona file on disk is from THIS run (global-setup clears stale ones): adopt it after a worker restart.
  if (fs.existsSync(statePath)) {
    personaStatePaths.set(email, statePath);
    return statePath;
  }
  await fs.promises.mkdir(path.dirname(statePath), { recursive: true });

  const state = await ensureVerifiedIdentity(email, personaName(email), password);
  if (state !== 'existing') console.info(`[auth] ${email}: identity ${state}`);
  const session = await loginWithPassword(email, password);

  const { hostname } = new URL(baseUrl);
  const cookie = (name: string, value: string, httpOnly: boolean) => ({
    name,
    value,
    domain: hostname,
    path: '/',
    expires: -1,
    httpOnly,
    secure: false,
    sameSite: 'Lax' as const,
  });
  const storageState = {
    cookies: [
      cookie(session.cookieName, session.cookieHeader.slice(session.cookieName.length + 1), true),
      cookie(COOKIE_CONSENT_COOKIE.name, COOKIE_CONSENT_COOKIE.value, false),
    ],
    origins: [],
  };
  // Atomic write: a concurrent worker must never read a half-written file.
  const tmpPath = `${statePath}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(storageState, null, 2));
  await fs.promises.rename(tmpPath, statePath);
  personaStatePaths.set(email, statePath);
  return statePath;
}

/**
 * A Playwright `test` whose default `page` / `context` are already authenticated
 * as the given persona, by overriding the built-in `storageState` option with
 * the shared per-run session (logs in at most once per persona per run).
 *
 * Prefer this for simple specs that just need an authenticated page: Playwright
 * manages the context/page lifecycle itself (a fresh context per test), so there
 * are no shared-singleton hazards. `createAuthenticatedSessionFixture` remains
 * for specs that deliberately reuse one context/page across a serial block.
 *
 * Usage:
 * ```typescript
 * const test = createPersonaTest(TestUserManager.users.globalAdmin.email);
 * test('...', async ({ page }) => { await page.goto(...); }); // already logged in
 * ```
 */
export function createPersonaTest(email: string) {
  return base.extend({
    storageState: async ({ browser }, use) => {
      await use(await ensurePersonaState(browser, email));
    },
  });
}

/**
 * Creates a reusable authenticated session fixture that:
 * - Reuses a per-persona Kratos session (logging in at most once per user/run)
 * - Exposes the same authenticated browser context and page across all tests
 *
 * Usage:
 * ```typescript
 * import { createAuthenticatedSessionFixture } from '@src/functional-e2e/fixtures/authenticated-session.fixture';
 *
 * const test = createAuthenticatedSessionFixture({ storageStateName: 'my-test.json' });
 *
 * test.beforeAll(async ({ browser }) => {
 *   // Your test setup here
 * });
 *
 * test('my test', async ({ page }) => {
 *   // page is already authenticated
 * });
 * ```
 */
export function createAuthenticatedSessionFixture(
  options: AuthenticatedSessionOptions
) {
  const storageStatePath = path.join(
    process.cwd(),
    process.env.PW_AUTH_DIR || '.auth',
    options.storageStateName
  );

  const test = base.extend<{ context: BrowserContext; page: Page }>({
    context: async ({}, use) => {
      await use(sharedContext);
    },
    page: async ({}, use) => {
      await use(sharedPage);
    },
  });

  return {
    test,
    /**
     * Call this in your test.beforeAll to set up authentication. Logs the
     * persona in only on the first spec that needs it; subsequent specs load
     * the cached session.
     */
    setupAuthentication: async (browser: Browser, email: string) => {
      const statePath = await ensurePersonaState(browser, email);

      // Preserve the previous behaviour of exposing a per-spec storage-state
      // file (handy for debugging and honoured by cleanupAfterTests) by copying
      // the shared persona session to this fixture's named file.
      await fs.promises.mkdir(path.dirname(storageStatePath), {
        recursive: true,
      });
      await fs.promises.copyFile(statePath, storageStatePath);

      sharedContext = await browser.newContext({ storageState: statePath, locale: 'en-US' });
      sharedPage = await sharedContext.newPage();
      // Land on the authenticated home, matching the post-login state tests
      // previously received (LoginPage.login ends on /home).
      await sharedPage.goto(`${baseUrl}/home`);
    },
    /**
     * Call this in your test.afterAll to clean up
     */
    teardownAuthentication: async () => {
      await sharedContext?.close();

      // Clean up the per-spec storage state file if requested. The shared
      // persona cache file is intentionally left in place for reuse.
      if (options.cleanupAfterTests) {
        try {
          await fs.promises.unlink(storageStatePath);
        } catch {
          // Ignore if file doesn't exist
        }
      }
    },
    /**
     * Get the shared page instance (useful for additional setup)
     */
    getSharedPage: () => sharedPage,
    /**
     * Get the shared context instance
     */
    getSharedContext: () => sharedContext,
  };
}
