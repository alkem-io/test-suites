// spec: agents-hq/specs/038-mcp-api-key-management/spec.md (User Story 1 —
// Mint a personal MCP key and connect a client, P1)
//
// Durable regression cover for the US1 live acceptance walk: create a named
// MCP API key with the `read` operation, see the plaintext exactly once with
// a will-not-be-shown-again warning, a copy control and a connection recipe
// naming the MCP endpoint + substituted Authorization header, confirm the
// reveal panel is accessible (focus, announced warning, focusable read-only
// field, announced copy outcome), confirm the value never resurfaces after
// close/reload, confirm an expiry date is listed, and confirm submitting with
// no operation selected is refused client-side with an actionable message and
// no key created. The freshly minted key authenticating against `/rest/mcp`
// (US1-AS3) is exercised by the revoke file (US2-AS3 signs in with a key before
// revoking it); the expiry actually cutting authentication (US1-AS5, second
// half) is the server's own cover (phoenix specs/028-mcp-api-keys).
//
// PHOENIX: the keys are served natively (`viewer.apiKeys`, `mintApiKey`, `revokeApiKey`) and the phoenix client's
// Security tab sends those operations (NativeMcpApiKeys.v2.graphql). The walk runs as a throwaway user of its own,
// signed in through the form (see helpers/mcp-api-keys.helper.ts), never as the shared platform administrator.

import { test, expect } from '@playwright/test';
import {
  createKeyDialog as createDialog,
  goToSecuritySettings,
  listMcpKeyIds,
  mcpKeysHeading,
  registerMcpKeyOwner,
  revokeMintedMcpKeys,
  signInThroughForm,
  uniqueKeyName as uniqueName,
  watchMintRequests,
  type McpKeyOwner,
} from '../helpers/mcp-api-keys.helper';

test.describe(
  'MCP API keys — mint + one-time reveal (US1)',
  { tag: '@forge-acceptance' },
  () => {
    let owner: McpKeyOwner;
    // Every key this file mints is revoked again: the server caps usable keys
    // at 10 per user, so leftovers of a first attempt would block a retry's mints.
    let preexistingKeyIds: Set<string> = new Set();
    test.beforeAll(async () => {
      owner = await registerMcpKeyOwner('mcp-mint');
      preexistingKeyIds = await listMcpKeyIds(owner.actor);
    });
    test.afterAll(async () => {
      if (!owner) return;
      await revokeMintedMcpKeys(
        owner.actor,
        ['A11y Key', 'Claude Desktop', 'Ephemeral Reveal', 'Expiry Key', 'No Operation Key'],
        preexistingKeyIds
      );
    });

    test.beforeEach(async ({ page }) => {
      await signInThroughForm(page, owner.account.email);
      await goToSecuritySettings(page, owner.account.handle!);
    });

    test('US1-AS1/AS4: creating a key reveals the value exactly once with a warning, copy control and connection recipe', async ({
      page,
    }) => {
      const keyName = uniqueName('Claude Desktop');
      // Positive control for US1-AS6, which asserts the same watcher stays silent.
      const mintRequestSent = watchMintRequests(page);

      await page.getByRole('button', { name: 'Create API key' }).click();
      await createDialog(page).getByLabel('Name', { exact: true }).fill(keyName);
      await createDialog(page).locator('label:has-text("Read")').first().click();
      await createDialog(page).getByRole('button', { name: 'Create key' }).click();

      // US1-AS1 — the plaintext, the will-not-see-it-again warning, and a
      // copy control.
      await expect(
        page.getByRole('heading', { name: 'API key created' })
      ).toBeVisible();
      expect(mintRequestSent(), 'the mint mutation went out').toBe(true);
      await expect(
        page.getByText(/you will not be able to see it again/i)
      ).toBeVisible();

      const keyInput = page.locator('#mcp-api-key-reveal-value');
      const revealedValue = await keyInput.inputValue();
      expect(revealedValue).toMatch(/^mcp_/);

      const copyButton = page.getByRole('button', { name: /^copy$/i });
      await expect(copyButton).toBeVisible();

      // US1-AS4 — connection recipe names the MCP endpoint and the exact
      // Authorization header with the new key substituted in.
      await expect(page.getByText('/rest/mcp')).toBeVisible();
      await expect(
        page.getByText(`Authorization: Bearer ${revealedValue}`)
      ).toBeVisible();

      await page.getByRole('button', { name: 'Done', exact: true }).last().click();
      await expect(
        page.getByRole('heading', { name: 'API key created' })
      ).toBeHidden();

      await expect(
        page.getByText(keyName, { exact: true }).first()
      ).toBeVisible();
    });

    test('US1-AS4a: the reveal panel is keyboard/screen-reader accessible', async ({
      page,
      browserName,
    }) => {
      const keyName = uniqueName('A11y Key');
      // The case is about the announcement after a copy, so the copy itself
      // must be allowed: headless Chromium refuses clipboard writes on a
      // local http origin unless the permission is granted, and the panel
      // then announces nothing. Only Chromium knows these permission names
      // (Firefox and WebKit reject the call); there the case runs as before.
      if (browserName === 'chromium') {
        await page
          .context()
          .grantPermissions(['clipboard-read', 'clipboard-write']);
      }

      await page.getByRole('button', { name: 'Create API key' }).click();
      await createDialog(page).getByLabel('Name', { exact: true }).fill(keyName);
      await createDialog(page).locator('label:has-text("Read")').first().click();
      await createDialog(page).getByRole('button', { name: 'Create key' }).click();

      const keyInput = page.locator('#mcp-api-key-reveal-value');
      await expect(keyInput).toBeVisible();

      // Focus enters the panel on open, into the read-only, selectable value
      // field.
      await expect(keyInput).toBeFocused();
      await expect(keyInput).toHaveAttribute('readonly', '');

      // The warning is announced (role=alert / aria-live=assertive).
      const warning = page.getByText(/you will not be able to see it again/i);
      await expect(warning).toHaveAttribute('role', 'alert');

      // Copy outcome is announced via a live region, not colour alone.
      await page.getByRole('button', { name: /^copy$/i }).click();
      const announcement = page.locator('output[aria-live]');
      await expect(announcement).toHaveText(/copied/i);

      await page.getByRole('button', { name: 'Done', exact: true }).last().click();
    });

    test('US1-AS2: the revealed value disappears on close and never resurfaces on reload', async ({
      page,
    }) => {
      const keyName = uniqueName('Ephemeral Reveal');

      await page.getByRole('button', { name: 'Create API key' }).click();
      await createDialog(page).getByLabel('Name', { exact: true }).fill(keyName);
      await createDialog(page).locator('label:has-text("Read")').first().click();
      await createDialog(page).getByRole('button', { name: 'Create key' }).click();

      const revealedValue = await page
        .locator('#mcp-api-key-reveal-value')
        .inputValue();
      expect(revealedValue).toMatch(/^mcp_/);

      await page.getByRole('button', { name: 'Done', exact: true }).last().click();

      // Gone from the interface immediately after close.
      await expect(page.getByText(revealedValue)).toHaveCount(0);

      // Still gone after a full reload of the settings page — never
      // re-fetchable, never persisted by the interface (FR-026).
      await page.reload();
      await expect(mcpKeysHeading(page)).toBeVisible({ timeout: 15000 });
      await expect(page.getByText(revealedValue)).toHaveCount(0);
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);

      // The key is still listed by name — only the value is gone.
      await expect(page.getByText(keyName, { exact: true }).first()).toBeVisible();
    });

    test('US1-AS5: a chosen expiry date is listed against the new key', async ({
      page,
    }) => {
      const keyName = uniqueName('Expiry Key');

      await page.getByRole('button', { name: 'Create API key' }).click();
      await createDialog(page).getByLabel('Name', { exact: true }).fill(keyName);
      await createDialog(page).locator('label:has-text("Read")').first().click();

      await page.getByRole('button', { name: /expiry/i }).click();
      // "Today" is refused (expiry must be strictly in the future), and near the
      // end of a month few later days are left in view: go to the next month,
      // where every day is in the future, and pick one a few cells in.
      await page.getByRole('button', { name: 'Go to the Next Month' }).click();
      const enabledDays = page.getByRole('grid').getByRole('button', { disabled: false });
      await expect(enabledDays.nth(5)).toBeVisible();
      await enabledDays.nth(5).click();

      // The dialog now shows a concrete date rather than "Never expires".
      await expect(
        page.getByRole('button', { name: /never expires/i })
      ).toHaveCount(0);

      // Capture the date the picker actually selected, so the row assertion
      // below proves the chosen expiry is DISPLAYED — `not.toContainText(
      // 'Never expires')` alone would also pass if the row showed no expiry
      // at all, which is the regression most worth catching here.
      const selectedExpiry = (
        await page
          .getByRole('button', { name: /expiry \(optional\)/i })
          .innerText()
      ).trim();
      expect(selectedExpiry).not.toMatch(/never expires/i);

      await createDialog(page).getByRole('button', { name: 'Create key' }).click();
      await page.getByRole('button', { name: 'Done', exact: true }).last().click();

      const row = page
        .getByText(keyName, { exact: true })
        .first()
        .locator('xpath=ancestor::li');
      await expect(row).not.toContainText('Never expires');
      // The picker shows the long form ("October 14th, 2026"); the row renders
      // the same date in the short form ("Oct 14, 2026"). Compare the DATE,
      // not the string.
      // The trigger renders the date upper-cased ("OCTOBER 17TH, 2026"), which
      // Date.parse refuses — parse the three parts explicitly.
      const parts = /([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i.exec(selectedExpiry);
      expect(parts, `picker date "${selectedExpiry}" has month, day and year`).toBeTruthy();
      const monthIndex = [
        'january', 'february', 'march', 'april', 'may', 'june',
        'july', 'august', 'september', 'october', 'november', 'december',
      ].indexOf(parts![1].toLowerCase());
      expect(monthIndex, `month "${parts![1]}" is a month name`).toBeGreaterThanOrEqual(0);
      const chosen = new Date(Number(parts![3]), monthIndex, Number(parts![2]));
      const short = chosen.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const long = chosen.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      await expect(row).toContainText(/Expires/);
      await expect(row).toContainText(new RegExp(`${short}|${long}`, 'i'));
    });

    test('US1-AS6: submitting with no operation selected is refused client-side, with no key created', async ({
      page,
    }) => {
      const keyName = uniqueName('No Operation Key');

      const rowsBefore = await page.locator('ul[role="list"] li').count();

      // The test name claims "refused CLIENT-side", so prove it: watch for the
      // mint mutation on the wire. Without this the test also passes
      // when the client sends the mutation and the server rejects it — which
      // is a materially different (and slower, and noisier) behaviour.
      // US1-AS1 is the positive control: there the same watcher sees the mint.
      const mintRequestSent = watchMintRequests(page);

      await page.getByRole('button', { name: 'Create API key' }).click();
      await createDialog(page).getByLabel('Name', { exact: true }).fill(keyName);
      // Deliberately leave both operation checkboxes unchecked.
      await createDialog(page).getByRole('button', { name: 'Create key' }).click();

      await expect(
        page.getByText(/choose at least one operation/i)
      ).toBeVisible();
      expect(mintRequestSent()).toBe(false);

      // The dialog is still open — the mutation never fired.
      await expect(page.getByRole('dialog')).toBeVisible();

      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByText(keyName, { exact: true })).toHaveCount(0);

      const rowsAfter = await page.locator('ul[role="list"] li').count();
      expect(rowsAfter).toBe(rowsBefore);
    });
  }
);
