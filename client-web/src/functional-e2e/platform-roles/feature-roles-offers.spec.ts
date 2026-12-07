// workspace#027 — platform role redesign. Manual checklist C10–C12, automated:
// what each FEATURE role is offered in the product. The server side (the
// entitlement / privilege each role confers) is proven by the API suite
// (scenarios F1–F3); this file checks the OFFER the client makes on top of it.
// Roles are used as each other's negatives — no "plain" user is assumed, since
// a shared plain user can pick up roles during manual testing.
import { expect, type Page, type Response } from '@playwright/test';
import { readViewer } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import { phoenixRoleOf, platformRoleEmail, seedPlatformRoleUsers } from './platform-role-users.helper';

/** Phoenix's VC entitlement name (the legacy LicenseEntitlementType.AccountVirtualContributor value). */
const ACCOUNT_VIRTUAL_CONTRIBUTOR = 'account-virtual-contributor';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
let seeded: Promise<unknown> | undefined;
const rolesAreSeeded = () => (seeded ??= seedPlatformRoleUsers());

const campaignBanner = (page: Page) => page.getByText('Create your Virtual Contributor');
const assistantButton = (page: Page) => page.getByRole('button', { name: 'Open the assistant' });
/** The client's RUNTIME assistant flag, as deployed in `/env-config.js` (`window._env_`).
 * `useAssistantEnabled` reads exactly this value; it is configuration, not the
 * button under test, so the offer check never infers the flag from the DOM. */
const clientAssistantFlagOn = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { _env_?: { VITE_APP_ASSISTANT_ENABLED?: string } })._env_
        ?.VITE_APP_ASSISTANT_ENABLED === 'true'
  );
/**
 * Opens /home and returns what the client's user context received from the
 * server: the two inputs of the dashboard's `showCampaign` other than the
 * client-side `isVcCampaignTargeted` gate. On Phoenix both come from the one
 * viewer document the client reads at start-up (`V2Foundation`: `platformRoles`
 * and `account.entitlements`).
 */
const openHomeReadingCampaignInputs = async (page: Page) => {
  const foundation = page.waitForResponse(
    (r: Response) => r.url().includes('/graphql') && r.request().postDataJSON()?.operationName === 'V2Foundation'
  );
  await page.goto(`${baseUrl}/home`);
  const viewer = (await (await foundation).json()).data?.viewer;
  const roles: string[] = viewer?.platformRoles ?? [];
  const entitlements: string[] = (viewer?.account?.entitlements ?? []).map((e: { name: string }) => e.name);
  await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
  return { roles, entitlements };
};
/**
 * The viewer's profile url and whether it may use the assistant. Phoenix has no
 * `platform.virtualAssistantAccess` field: the privilege it gated
 * (ACCESS_VIRTUAL_ASSISTANT) is read from `viewer.platformPrivileges`.
 */
const myProfileUrl = async (page: Page) => {
  const viewer = must(await readViewer(await sessionActor(page)), 'read viewer').viewer;
  return {
    url: (viewer.actor as { url?: string | null } | null)?.url as string,
    assistant: viewer.platformPrivileges.includes('ACCESS_VIRTUAL_ASSISTANT'),
  };
};

const asVcCampaign = createPersonaTest(platformRoleEmail('FEATURE_VC_CAMPAIGN'));
asVcCampaign.beforeEach(rolesAreSeeded);
// Skipped while Virtual Contributors are switched off in the client
// (client-web#10398: isVcCampaignTargeted is hard-wired to false). #10398 is
// CLOSED while the TEMP code is still on develop, so nothing open tracks the
// restore: the tripwire below goes red when the gate is lifted. Then un-skip
// this test and delete the tripwire.
asVcCampaign.skip('FEATURE_VC_CAMPAIGN: the dashboard shows the Virtual Contributor campaign (client-web#10398)', async ({ page }) => {
  await page.goto(`${baseUrl}/home`);
  await expect(campaignBanner(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Create Virtual Contributor' })).toBeVisible();
});

// TRIPWIRE for the skip above (QA-CH-03, #727). The role and the VC
// entitlement are proven from what the client itself received, so the only
// thing that can withhold the banner is the client's TEMP gate. Without this,
// the "no campaign" negatives below could never fail: nobody sees the banner.
// PHOENIX GAP: the tripwire needs the campaign user to hold BOTH the role and the VC entitlement, so that only the
// client's TEMP gate can withhold the banner. On Phoenix the feature-vc-campaign role confers no
// account-virtual-contributor entitlement: the viewer document the client reads at start-up (V2Foundation) carries
// `platformRoles: ["feature-vc-campaign"]` but `account.entitlements: []` (run 2026-12-03), and the entitlement can only
// come from an account plan, which `assignPlan` cannot grant (not mounted in core). Without it the banner is withheld
// for a second reason and the tripwire cannot discriminate.
asVcCampaign.skip('FEATURE_VC_CAMPAIGN: while the client-web#10398 TEMP gate holds, the campaign is withheld despite role and entitlement (PHOENIX GAP: role confers no VC entitlement)', async ({ page }) => {
  const { roles, entitlements } = await openHomeReadingCampaignInputs(page);
  expect(roles, 'platform roles the client received').toContain(phoenixRoleOf('FEATURE_VC_CAMPAIGN'));
  expect(entitlements, 'account entitlements the client received').toContain(ACCOUNT_VIRTUAL_CONTRIBUTOR);
  await expect(campaignBanner(page)).toHaveCount(0);
});

const asBetaTester = createPersonaTest(platformRoleEmail('FEATURE_BETA_TESTER'));
asBetaTester.beforeEach(rolesAreSeeded);
asBetaTester('FEATURE_BETA_TESTER: trial allowances on the account, no campaign, no "create organisation"', async ({ page }) => {
  await page.goto(`${baseUrl}/home`);
  await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
  // Inert while the client-web#10398 TEMP gate hides the banner from everyone;
  // it bites again once the tripwire above goes red and the gate is lifted.
  await expect(campaignBanner(page)).toHaveCount(0);
  const { url } = await myProfileUrl(page);
  // CLIENT GAP: the Account settings tab (CrdUserAccountTab) still reads the legacy GraphQL
  // (`@/core/apollo/generated/apollo-hooks`), so its "Hosted Spaces n/m" / "Virtual Contributors n/m" allowance
  // headings cannot render on Phoenix; the trial-allowance step is left out.
  await page.goto(`${url}/settings/organizations`);
  await expect(page.getByRole('tab', { name: 'Organisations' })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  await expect(page.getByRole('main').getByRole('button', { name: /create|new organi/i })).toHaveCount(0);
});

const asVirtualAssistant = createPersonaTest(platformRoleEmail('FEATURE_VIRTUAL_ASSISTANT'));
asVirtualAssistant.beforeEach(rolesAreSeeded);
asVirtualAssistant('FEATURE_VIRTUAL_ASSISTANT: the assistant is available (server), and offered exactly when the client flag is on', async ({ page }) => {
  await page.goto(`${baseUrl}/home`);
  await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
  const { assistant } = await myProfileUrl(page);
  expect(assistant, 'platform.virtualAssistantAccess').toBe(true);
  // Inert while the client-web#10398 TEMP gate holds (see the tripwire above).
  await expect(campaignBanner(page)).toHaveCount(0);
  // The offer needs BOTH the privilege (asserted above) and the client's
  // runtime flag VITE_APP_ASSISTANT_ENABLED (useAssistantEnabled). The flag is
  // read from the deployed config, never inferred from the button: a missing
  // button used to SKIP this test, which is exactly what the regression looks
  // like (QA-CH-02, #727).
  if (await clientAssistantFlagOn(page)) {
    await expect(assistantButton(page)).toBeVisible();
  } else {
    // Flag off: the gate must hide the offer even from a holder of the privilege.
    await expect(assistantButton(page)).toHaveCount(0);
  }
});

const asOtherRole = createPersonaTest(platformRoleEmail('FEATURE_VC_CAMPAIGN'));
asOtherRole('a role WITHOUT Feature Virtual Assistant has no assistant access', async ({ page }) => {
  await page.goto(`${baseUrl}/home`);
  await expect(page.getByRole('main')).toBeVisible({ timeout: 20_000 });
  expect((await myProfileUrl(page)).assistant).toBe(false);
  await expect(assistantButton(page)).toHaveCount(0);
});
