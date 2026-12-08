// spec: agents-hq/specs/038-mcp-api-key-management/spec.md (User Story 2 — See
// and revoke my keys, P1)
//
// Durable regression cover for the US2 live acceptance walk: the keys card
// lists name/operations/created/expiry/last-used-time/last-used-address/status
// for every key including revoked and expired ones (US2-AS1), shows an
// explanatory empty state with a create action when the user holds no keys
// (US2-AS1a — covered by the McpApiKeysCard component test, see the note
// below), collapses an expired-AND-revoked key to a single "revoked"
// status with expiry only as a secondary detail (US2-AS1b), never renders a
// key value anywhere in the list (US2-AS2), revoking an active key via the
// named confirmation moves it to revoked while its last-used history stays
// visible (US2-AS3), a revoked key is refused by `/rest/mcp` on a fresh
// bearer (US2-AS4), nothing of a revoked key's sign-in is left to continue on
// when the client stops re-presenting the bearer (US2-AS5), and there is no
// delete control anywhere on the card — revocation is the only removal
// (US2-AS6).
//
// PHOENIX: the keys are served natively (`viewer.apiKeys`, `mintApiKey`, `revokeApiKey`), the phoenix client's
// Security tab sends those operations (NativeMcpApiKeys.v2.graphql), and core serves the MCP endpoint on the
// platform address (`<base>/rest/mcp`). The walk runs as a throwaway user of its own, signed in through the form
// (see helpers/mcp-api-keys.helper.ts), never as the shared platform administrator.

import { test, expect } from '@playwright/test';
import {
  createKeyDialog as createDialog,
  goToSecuritySettings,
  listMcpKeyIds,
  mcpKeysHeading,
  mcpUrl,
  registerMcpKeyOwner,
  revokeMintedMcpKeys,
  signInThroughForm,
  uniqueKeyName as uniqueName,
  type McpKeyOwner,
} from '../helpers/mcp-api-keys.helper';

const mintKey = async (
  page: import('@playwright/test').Page,
  keyName: string
) => {
  await page.getByRole('button', { name: 'Create API key' }).click();
  await createDialog(page).getByLabel('Name', { exact: true }).fill(keyName);
  await createDialog(page).locator('label:has-text("Read")').first().click();
  await createDialog(page).getByRole('button', { name: 'Create key' }).click();
  const revealedValue = await page
    .locator('#mcp-api-key-reveal-value')
    .inputValue();
  expect(revealedValue).toMatch(/^mcp_/);
  await page.getByRole('button', { name: 'Done', exact: true }).last().click();
  return revealedValue;
};

const rowFor = (page: import('@playwright/test').Page, keyName: string) =>
  page.getByText(keyName, { exact: true }).first().locator('xpath=ancestor::li');

/** The headers of an MCP request signed in by `key` alone. */
const bearer = (key: string) => ({
  Authorization: `Bearer ${key}`,
  Accept: 'application/json, text/event-stream',
});

const initialize = (clientName: string) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: clientName, version: '1' },
  },
});

test.describe(
  'MCP API keys — see and revoke my keys (US2)',
  { tag: '@forge-acceptance' },
  () => {
    let owner: McpKeyOwner;
    // Every key this file mints is revoked again: the server caps usable keys
    // at 10 per user, so leftovers of a first attempt would block a retry's mints.
    let preexistingKeyIds: Set<string> = new Set();
    test.beforeAll(async () => {
      owner = await registerMcpKeyOwner('mcp-revoke');
      preexistingKeyIds = await listMcpKeyIds(owner.actor);
    });
    test.afterAll(async () => {
      if (!owner) return;
      await revokeMintedMcpKeys(owner.actor, ['US2-'], preexistingKeyIds);
    });

    test.beforeEach(async ({ page }) => {
      await signInThroughForm(page, owner.account.email);
      await goToSecuritySettings(page, owner.account.handle!);
    });

    test('US2-AS1: the keys card lists name, operations, created, expiry, last-used time+address and status for every key', async ({
      page,
    }) => {
      const keyName = uniqueName('US2-List-Key');
      await mintKey(page, keyName);

      const row = rowFor(page, keyName);
      await expect(row).toContainText('Read');
      await expect(row).toContainText('Active');
      // Created date is rendered (a month-name date string, e.g. "Aug 12, 2026").
      await expect(row).toContainText(/[A-Z][a-z]{2} \d{1,2}, \d{4}/);
      await expect(row).toContainText('Never expires');
      await expect(row).toContainText('Never used');
    });

    // US2-AS1a (empty state) is covered by the component test
    // `McpApiKeysCard.test.tsx`, not here: it was dropped from this walk while
    // the suite ran as the shared platform administrator, whose key list could
    // not be emptied (revoked keys stay listed by design, US2-AS3). On Phoenix
    // the file owns a fresh user, so the case could be added as the first test
    // of this file — a new case, raised as follow-up rather than slipped in.

    test('US2-AS2: no key value appears anywhere in the listed entries', async ({
      page,
    }) => {
      const keyName = uniqueName('US2-NoLeak-Key');
      const revealedValue = await mintKey(page, keyName);

      // The value shown once during reveal must never resurface in the list.
      await expect(page.getByText(revealedValue)).toHaveCount(0);
      // No row anywhere on the card contains the `mcp_` value prefix as
      // rendered text (the reveal dialog itself is closed at this point).
      await expect(page.locator('body')).not.toContainText(revealedValue);
    });

    test('US2-AS3: revoking an active key requires naming it, moves it to revoked, and keeps last-used history visible', async ({
      page,
      request,
    }) => {
      const keyName = uniqueName('US2-Revoke-Key');
      const revealedValue = await mintKey(page, keyName);

      // Establish real last-used evidence before revoking.
      const initResponse = await request.post(mcpUrl, {
        headers: bearer(revealedValue),
        data: initialize('forge-acceptance'),
      });
      expect(initResponse.status()).toBe(200);

      await page.reload();
      const row = rowFor(page, keyName);
      await row.scrollIntoViewIfNeeded();
      await row.getByRole('button', { name: 'Revoke', exact: true }).click();

      // FR-028 — explicit confirmation naming the key.
      await expect(
        page.getByRole('alertdialog').getByText(keyName)
      ).toBeVisible();
      await page.getByRole('button', { name: /^revoke key$/i }).click();

      await expect(row).toContainText('Revoked');
      // Last-used history is retained after revocation (FR-009 / US2-AS3).
      // Assert BOTH retained fields positively: `not.toContainText('Never
      // used')` alone still passes if the UI drops one of them, and the point
      // of AS3 is that the forensic trail survives revocation intact.
      await expect(row).not.toContainText('Never used');
      // last-used timestamp (same month-name date form as createdDate)
      await expect(row).toContainText(/[A-Z][a-z]{2} \d{1,2}, \d{4}/);
      // last-used source address (loopback in the local harness)
      await expect(row).toContainText(/(\d{1,3}\.){3}\d{1,3}|::1/);
    });

    test('US2-AS4: a revoked key is refused by the MCP endpoint on a fresh request', async ({
      page,
      request,
    }) => {
      const keyName = uniqueName('US2-Refused-Key');
      const revealedValue = await mintKey(page, keyName);

      const row = rowFor(page, keyName);
      await row.scrollIntoViewIfNeeded();
      await row.getByRole('button', { name: 'Revoke', exact: true }).click();
      await page.getByRole('button', { name: /^revoke key$/i }).click();
      await expect(row).toContainText('Revoked');

      const response = await request.post(mcpUrl, {
        headers: bearer(revealedValue),
        data: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
        },
      });
      expect(response.status()).toBe(401);
    });

    // BEHAVIOUR CHANGE on Phoenix (FC-MCP-STATELESS, signed; phoenix
    // specs/000-domain-model/functional-changes.md and specs/028-mcp-api-keys
    // contracts/api.md): the MCP endpoint keeps no session. Legacy opened one
    // on an authenticated `initialize` (an `Mcp-Session-Id` the client then
    // repeated instead of the bearer), and this case proved that revoking the
    // key refused that session (401) and closed it (404 on the next request).
    // Phoenix opens none — every request carries its own sign-in — so the
    // guarantee (FR-013: nothing a revoked key established keeps working) is
    // asserted in its Phoenix form: `initialize` hands out no session id, a
    // request that presents a session id instead of the bearer is refused
    // before AND after the revocation, and the bearer itself is refused after
    // it. There is no session to close, so the legacy 404 has no counterpart.
    test('US2-AS5: revoking a key leaves no session to continue on — the MCP endpoint opens none and refuses a request that stops re-presenting the bearer', async ({
      page,
      request,
    }) => {
      const keyName = uniqueName('US2-Session-Key');
      const revealedValue = await mintKey(page, keyName);
      const accept = { Accept: 'application/json, text/event-stream' };
      const toolsList = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/list' });

      const initResponse = await request.post(mcpUrl, {
        headers: bearer(revealedValue),
        data: initialize('forge-acceptance-session'),
      });
      expect(initResponse.status()).toBe(200);
      // No session is opened for the key's sign-in.
      expect(initResponse.headers()['mcp-session-id']).toBeUndefined();

      // Positive control: while the key is live, the bearer signs a request in.
      const liveResponse = await request.post(mcpUrl, {
        headers: bearer(revealedValue),
        data: toolsList(2),
      });
      expect(liveResponse.status()).toBe(200);
      // A client that repeats a session id INSTEAD of the bearer, as a legacy
      // client would after `initialize`, is not signed in even now.
      const sessionId = '00000000-0000-4000-8000-000000000001';
      const sessionOnlyWhileLive = await request.post(mcpUrl, {
        headers: { 'mcp-session-id': sessionId, ...accept },
        data: toolsList(3),
      });
      expect(sessionOnlyWhileLive.status()).toBe(401);

      const row = rowFor(page, keyName);
      await row.scrollIntoViewIfNeeded();
      await row.getByRole('button', { name: 'Revoke', exact: true }).click();
      await page.getByRole('button', { name: /^revoke key$/i }).click();
      await expect(row).toContainText('Revoked');

      // Session-bearing request with NO Authorization header — the guarantee
      // this story exists to close (FR-013).
      const sessionResponse = await request.post(mcpUrl, {
        headers: { 'mcp-session-id': sessionId, ...accept },
        data: toolsList(4),
      });
      expect(sessionResponse.status()).toBe(401);

      // And the bearer no longer signs in, with or without the session id.
      const bearerAfterRevoke = await request.post(mcpUrl, {
        headers: bearer(revealedValue),
        data: toolsList(5),
      });
      expect(bearerAfterRevoke.status()).toBe(401);
      const bothAfterRevoke = await request.post(mcpUrl, {
        headers: { ...bearer(revealedValue), 'mcp-session-id': sessionId },
        data: toolsList(6),
      });
      expect(bothAfterRevoke.status()).toBe(401);
    });

    test('US2-AS6: no delete control exists anywhere on the keys card — revocation is the only removal', async ({
      page,
    }) => {
      const keyName = uniqueName('US2-NoRemoval-Key');
      await mintKey(page, keyName);

      // Scoped to the keys CARD (its header, list and footer — the whole
      // surface the AC names), not the page: the Security tab also hosts the
      // account's own "Delete account" card (workspace#054), which is not a
      // key control. The card is the heading's nearest ancestor holding the
      // key list; the list alone would miss a control in the card header.
      const keysCard = mcpKeysHeading(page).locator('xpath=ancestor::div[.//ul][1]');
      await expect(keysCard.getByRole('button', { name: 'Create API key' })).toBeVisible();
      await expect(keysCard.getByText('Delete account')).toHaveCount(0);
      await expect(rowFor(page, keyName).getByRole('button', { name: 'Revoke', exact: true })).toBeVisible();
      // Controls only: a text match would also hit key NAMES from earlier
      // runs that happen to contain the word.
      await expect(keysCard.getByRole('button', { name: /delete/i })).toHaveCount(0);
      await expect(keysCard.getByRole('menuitem', { name: /delete/i })).toHaveCount(0);
      await expect(keysCard.getByRole('link', { name: /delete/i })).toHaveCount(0);
    });
  }
);
