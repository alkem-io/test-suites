import { expect, type Locator, type Page } from '@playwright/test';
import { registerTestUser, type GraphqlActor, type TestUserAccount } from '@alkemio/tests-lib';
import { readOwnApiKeys, revokeApiKey } from '@alkemio/tests-lib/domain/profile';
import { logInHeaderLink } from '../authentication/common-authentication-page-elements';
import { grantCookieConsent } from './cookies.helper';
import { must } from './lib-actor.helper';
import { fillSecret } from './login.helper';

/**
 * MCP API keys on Phoenix (workspace#038; phoenix specs/028-mcp-api-keys).
 *
 * Phoenix serves the keys natively: `viewer.apiKeys`, `mintApiKey`, `revokeApiKey` (schema actors.graphql /
 * viewer.graphql) and the MCP endpoint `POST /rest/mcp` on the platform's own address. The phoenix client's Security
 * tab sends exactly those (NativeMcpApiKeys.v2.graphql). The API calls of these helpers go through the lib
 * (`@alkemio/tests-lib/domain/profile`).
 *
 * The walks run as a throwaway user, never a persona: a key list is per user, Phoenix caps usable keys at 10 per
 * user (the eleventh mint answers CONFLICT), and nothing a walk mints can be deleted.
 */

const baseUrl = (process.env.ALKEMIO_BASE_URL || 'http://localhost:3400').replace(/\/+$/, '');

/**
 * The MCP endpoint. Phoenix core serves it on the platform address itself (`<base>/rest/mcp`, the address the reveal
 * panel's connection recipe shows). ALKEMIO_MCP_URL overrides it.
 */
export const mcpUrl = process.env.ALKEMIO_MCP_URL || `${baseUrl}/rest/mcp`;

/** A throwaway user that owns the keys of one spec file, and the lib actor that reads and revokes them. */
export type McpKeyOwner = { account: TestUserAccount; actor: GraphqlActor };

export const registerMcpKeyOwner = async (prefix: string): Promise<McpKeyOwner> => {
  const account = await registerTestUser({ prefix });
  return { account, actor: { session: account.session } };
};

/** The ids of every MCP API key `actor` holds right now. */
export async function listMcpKeyIds(actor: GraphqlActor): Promise<Set<string>> {
  const keys = must(await readOwnApiKeys(actor), 'read own API keys').viewer.apiKeys;
  return new Set(keys.map(key => key.id));
}

/** Revokes every ACTIVE key of `actor` minted by the spec (not in `preexisting`, named with one of `prefixes`). */
export async function revokeMintedMcpKeys(
  actor: GraphqlActor,
  prefixes: string[],
  preexisting: ReadonlySet<string>
): Promise<void> {
  const keys = must(await readOwnApiKeys(actor), 'read own API keys').viewer.apiKeys;
  for (const key of keys) {
    if (key.status !== 'ACTIVE' || preexisting.has(key.id)) continue;
    if (!prefixes.some(prefix => key.name.startsWith(prefix))) continue;
    must(await revokeApiKey(key.id, actor), `revoke API key ${key.name}`);
  }
}

/**
 * Signs `email` in through the real sign-in form. The Security tab needs it: its cards load a Kratos settings flow,
 * which the browser can only open with the identity provider's own session cookie. A persona storage state carries
 * the platform session alone, and the tab then shows "Your session with our sign-in provider has expired" instead
 * of the MCP API Keys card.
 */
export const signInThroughForm = async (
  page: Page,
  email: string,
  password: string = process.env.AUTH_TEST_HARNESS_PASSWORD || 'change_me'
): Promise<void> => {
  await grantCookieConsent(page.context());
  await page.goto(baseUrl);
  await logInHeaderLink(page).click();
  await page.getByRole('textbox', { name: 'E-Mail' }).fill(email);
  await fillSecret(page.getByRole('textbox', { name: 'Password' }), password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  // The URL leaves /login one tick before the session is usable: wait for a signed-in-only header control.
  await expect(
    page.getByRole('banner').getByRole('button', { name: 'Notifications', exact: true })
  ).toBeVisible({ timeout: 30_000 });
};

/** The "MCP API Keys" heading of the Security tab. */
export const mcpKeysHeading = (page: Page): Locator => page.getByRole('heading', { name: 'MCP API Keys' });

/** Opens the Security settings tab of the user `handle` and waits for the MCP API Keys card. */
export const goToSecuritySettings = async (page: Page, handle: string): Promise<void> => {
  await page.goto(`${baseUrl}/user/${handle}/settings/security`);
  await expect(mcpKeysHeading(page)).toBeVisible({ timeout: 30_000 });
};

/**
 * The "Create MCP API key" dialog. Its fields are looked up inside it: the Security page also has a "Name" field
 * for a security key (two-step verification), so a page-wide lookup is ambiguous wherever that is on.
 */
export const createKeyDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Create MCP API key' });

export const uniqueKeyName = (label: string): string =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Records whether the page sends the mint mutation (`mintApiKey`, the client's NativeMintMcpApiKey operation).
 * Returns a reader.
 */
export const watchMintRequests = (page: Page): (() => boolean) => {
  let sent = false;
  page.on('request', request => {
    if (request.method() === 'POST' && (request.postData() ?? '').includes('mintApiKey')) sent = true;
  });
  return () => sent;
};
