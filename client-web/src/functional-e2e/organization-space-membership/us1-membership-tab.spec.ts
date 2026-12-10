// spec: client-web/src/functional-e2e/organization-space-membership/organization-space-membership-test-plan.md
// server-api coverage: server-api/src/functional-api/roleset/organization/organization-self-removal.it-spec.ts
//
// Ported to server-go (test-suites#799) from d0a79b7
// (git show d0a79b7:client-web/src/functional-e2e/organization-space-membership/us1-membership-tab.spec.ts).
// The organization pages open again since server-go 802cf14 (DEFECT-1 is fixed). What changed with the server:
// - the scenario Space is hosted on an account, not on an organization, so the organization is seeded here
//   (`seedScenarioOrganization`: ORGANIZATION_ADMIN is its admin) and joins the Spaces by invitation + accept;
// - the Space URLs are read from the server (`url`), not rebuilt (`/challenges/<handle>` no longer holds);
// - the tab's own operation is `V2OrganizationMembershipsTab` (US1-AS9).

import { expect, type Page } from '@playwright/test';
import { readSpace, SpaceRole, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  createAuthenticatedSessionFixture,
  ensurePersonaState,
} from '../fixtures/authenticated-session.fixture';
import { must } from '../helpers/lib-actor.helper';
import { addScenarioAssociate, seedScenarioOrganization } from '../helpers/organization-seed.helper';
import {
  TestScenarioFactory,
  type OrganizationModel,
  type OrganizationWithSpaceModel,
  type TestScenarioConfig,
} from '../helpers/scenario.helper';
import { tearDownWalk } from '../organization-user-associates/organization-user-associates.helpers';
import {
  baseUrl,
  COPY,
  ensureOrgMemberOf,
  gotoMembershipTab,
  inviteAndAccept,
  makePersonaUserMember,
  membershipRow,
  membershipRows,
  membershipTabUrl,
  removeAllOrgSpaceRoles,
  removeOrgRoleIfHeld,
  summaryLine,
  viewRowLink,
} from './organization-space-membership.helpers';

/**
 * @forge-acceptance
 *
 * User Story 1 — an organization admin sees the organization's Space memberships on Organization → Settings →
 * Membership. The organization is a Member of Space S and of its Subspace S1 (S2 stays out); the persona is the
 * organization's admin.
 */

const { test, setupAuthentication, teardownAuthentication } = createAuthenticatedSessionFixture({
  storageStateName: 'org-membership-tab-admin.json',
  cleanupAfterTests: process.env.cleanupAfterTests === 'true',
});

const runSuffix = UniqueIDGenerator.getID();
const associateEmail = 'qa.user@alkem.io';

let org: OrganizationModel | undefined;
let baseScenario: OrganizationWithSpaceModel | undefined;
let leadScenario: OrganizationWithSpaceModel | undefined;
let emptyOrg: OrganizationModel | undefined;

const scenarioConfig: TestScenarioConfig = {
  name: `org-membership-us1-${runSuffix}`,
  space: {
    collaboration: { addTutorialCallouts: false },
    subspace: {
      collaboration: { addTutorialCallouts: false },
      subspace: { collaboration: { addTutorialCallouts: false } },
    },
  },
};

const spaceName = () => baseScenario!.space.about.profile.displayName;
const subspaceName = () => baseScenario!.subspace.about.profile.displayName;

const openTabWithRows = (page: Page, count: number) =>
  gotoMembershipTab(page, org!.nameId, async p => {
    await expect(membershipRows(p)).toHaveCount(count, { timeout: 10_000 });
  });

/** A Space's own `url`, read from the server as the platform admin. */
const urlOf = async (spaceId: string): Promise<string> => {
  const node = must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), `space ${spaceId}`).node as { url?: string } | null;
  if (!node?.url) throw new Error(`space ${spaceId} has no url`);
  return node.url;
};
const endsWithPath = (path: string) => new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

test.describe('Organization Membership tab — list, search, filter @forge-acceptance', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ actionTimeout: 15_000 });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    await TestUserManager.ensure();
    // ORGANIZATION_ADMIN is the organization's associate + admin.
    org = await seedScenarioOrganization(`org-membership-us1-${runSuffix}`);
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    // The persona must be able to READ S and S1, or their rows are hidden.
    await makePersonaUserMember(baseScenario.space.id, [baseScenario.subspace.id]);
    // The organization: Member of Space S and Subspace S1 (S2 stays out).
    await ensureOrgMemberOf(org.id, [baseScenario.space.id, baseScenario.subspace.id]);
    await addScenarioAssociate(org.id, TestUser.QA_USER);
    await setupAuthentication(browser, TestUserManager.users.organizationAdmin.email);
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    await teardownAuthentication();
    if (!baseScenario || !org) return; // a failed set-up leaves nothing to clean; surface that error, not a TypeError
    // The organization leaves its Spaces first (an organization with Space roles is still parkable, but its
    // memberships are what the next run's counts must not see), then it is parked.
    try {
      await removeAllOrgSpaceRoles(org.id, baseScenario.space.id);
      if (leadScenario) await removeOrgRoleIfHeld(org.id, leadScenario.space.id, SpaceRole.MEMBER);
    } finally {
      await tearDownWalk({ organizations: [org, emptyOrg] });
    }
  });

  test('OSM-AS1 tab lists the Space and Subspace memberships', async ({ page }) => {
    await openTabWithRows(page, 2);

    // The Membership tab sits between Associates and Invitations.
    const tabLabels = (await page.getByRole('tablist').getByRole('tab').allTextContents()).map(label => label.trim());
    const membershipIndex = tabLabels.indexOf(COPY.tab);
    expect(membershipIndex).toBeGreaterThan(-1);
    expect(tabLabels[membershipIndex - 1]).toBe(COPY.tabBefore);
    expect(tabLabels[membershipIndex + 1]).toBe(COPY.tabAfter);

    // The rows carry no "Space"/"Subspace" label; the kind shows in where the name links, and in the
    // Spaces/Subspaces filter (OSM-AS2). The links go where the server says the Spaces are.
    const spaceRow = membershipRow(page, spaceName());
    const subspaceRow = membershipRow(page, subspaceName());
    await expect(viewRowLink(page, spaceName())).toHaveAttribute('href', endsWithPath(await urlOf(baseScenario!.space.id)));
    await expect(viewRowLink(page, subspaceName())).toHaveAttribute(
      'href',
      endsWithPath(await urlOf(baseScenario!.subspace.id))
    );
    await expect(spaceRow.getByText(COPY.roleMember, { exact: true })).toBeVisible();
    await expect(subspaceRow.getByText(COPY.roleMember, { exact: true })).toBeVisible();
    await expect(summaryLine(page, 2, 2)).toBeVisible();
  });

  test('OSM-AS2 search narrows by name and the filter splits Spaces from Subspaces', async ({ page }) => {
    await openTabWithRows(page, 2);
    const search = page.getByPlaceholder(COPY.searchPlaceholder);

    await search.fill(subspaceName());
    await expect(membershipRows(page)).toHaveCount(1);
    await expect(membershipRow(page, subspaceName())).toBeVisible();
    await expect(summaryLine(page, 1, 2)).toBeVisible();

    await search.fill('');
    await expect(membershipRows(page)).toHaveCount(2);

    await page.getByRole('button', { name: COPY.filterSubspaces, exact: true }).click();
    await expect(membershipRows(page)).toHaveCount(1);
    await expect(membershipRow(page, subspaceName())).toBeVisible();
    await expect(page.getByRole('button', { name: COPY.filterSubspaces, exact: true })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: COPY.filterSpaces, exact: true }).click();
    await expect(membershipRows(page)).toHaveCount(1);
    await expect(membershipRow(page, spaceName())).toBeVisible();

    await page.getByRole('button', { name: COPY.filterAll, exact: true }).click();
    await expect(membershipRows(page)).toHaveCount(2);
  });

  test('OSM-AS3 nothing matches → No memberships found, Clear Filters resets', async ({ page }) => {
    await openTabWithRows(page, 2);
    const search = page.getByPlaceholder(COPY.searchPlaceholder);

    await page.getByRole('button', { name: COPY.filterSpaces, exact: true }).click();
    await search.fill(`zz-no-such-space-${runSuffix}`);
    await expect(membershipRows(page)).toHaveCount(0);
    await expect(page.getByText(COPY.filteredEmptyTitle, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: COPY.clearFilters, exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(page.getByRole('button', { name: COPY.filterAll, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(membershipRows(page)).toHaveCount(2);
    await expect(summaryLine(page, 2, 2)).toBeVisible();
  });

  test('OSM-AS6 View Space opens the Space', async ({ page }) => {
    await openTabWithRows(page, 2);

    await viewRowLink(page, spaceName()).click();

    const spaceUrl = await urlOf(baseScenario!.space.id);
    await expect(page).toHaveURL(new RegExp(`${spaceUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[/?#]|$)`));
  });

  test('OSM-AS5 Lead role shows the Lead badge', async ({ page }) => {
    // A second Space L where the organization is Member + Lead (the Lead role is carried by the invitation);
    // removed again afterwards so the later tests still see exactly S and S1.
    leadScenario = await TestScenarioFactory.createBaseScenario({
      name: `org-membership-us1l-${runSuffix}`,
      space: { collaboration: { addTutorialCallouts: false } },
    });
    const leadSpaceId = leadScenario.space.id;
    const leadName = leadScenario.space.about.profile.displayName;
    try {
      await inviteAndAccept(org!.id, leadSpaceId, [SpaceRole.LEAD]);

      await openTabWithRows(page, 3);
      await expect(membershipRow(page, leadName).getByText(COPY.roleLead, { exact: true })).toBeVisible();
      await expect(membershipRow(page, subspaceName()).getByText(COPY.roleMember, { exact: true })).toBeVisible();
    } finally {
      // Leaving removes Lead and Member together (all-or-nothing).
      await removeOrgRoleIfHeld(org!.id, leadSpaceId, SpaceRole.MEMBER);
    }
  });

  test('OSM-AS4 organization with no memberships shows only the empty caption', async ({ page }) => {
    // A fresh organization with ORGANIZATION_ADMIN as its admin and no Space role at all.
    emptyOrg = await seedScenarioOrganization(`org-membership-empty-${runSuffix}`);

    await gotoMembershipTab(page, emptyOrg.nameId, async p => {
      await expect(p.getByText(COPY.empty, { exact: true })).toBeVisible({ timeout: 10_000 });
    });
    await expect(page.getByPlaceholder(COPY.searchPlaceholder)).toHaveCount(0);
    await expect(page.getByRole('button', { name: COPY.filterAll, exact: true })).toHaveCount(0);
    await expect(page.getByText(/^Showing \d+ of \d+ memberships$/)).toHaveCount(0);
  });

  // Regression of client-web#10415 (the settings shell's "Profile" title raced the tab's own title). The issue is
  // closed and the shell sets the title per tab (CrdOrgSettingsPage.tsx:40), so the legacy `.skip` is dropped. The
  // assertion is the acceptance oracle and is not softened.
  test('OSM-AS8t the browser title names the tab (alkem-io/client-web#10415)', async ({ page }) => {
    test.setTimeout(90_000);
    await openTabWithRows(page, 2);
    await page.getByRole('tab', { name: COPY.tabAfter, exact: true }).click();
    await page.getByRole('tab', { name: COPY.tab, exact: true }).click();
    await expect(membershipRows(page)).toHaveCount(2);
    await expect(page).toHaveTitle(/Membership/);
  });

  test('OSM-AS8b breadcrumb names the tab; no raw i18n keys', async ({ page }) => {
    test.setTimeout(90_000);
    await openTabWithRows(page, 2);
    await expect(page.getByRole('navigation', { name: 'breadcrumb' }).getByText(COPY.tab, { exact: true })).toBeVisible();

    // No untranslated i18n keys leak into the page.
    await expect(page.locator('main')).not.toContainText(/\b(?:org|shell|shared)\.[A-Za-z]+\.[A-Za-z.]+/);

    // The six-language copy is deliberately NOT exercised here: switching the UI language persists `language` on the
    // shared persona's user settings, which would leak into every other spec signed in as that persona. It is
    // covered by the client-web i18n key-parity unit test plus a manual check (see the test plan).
  });

  test('OSM-AS9 skeleton while loading, never the empty caption before the rows', async ({ page }) => {
    let releaseRoles!: () => void;
    const rolesGate = new Promise<void>(resolve => {
      releaseRoles = resolve;
    });
    await page.route(/graphql/, async route => {
      const body = route.request().postData() ?? '';
      // The tab's own operation (was `OrganizationSettingsMemberships`).
      if (body.includes('"operationName":"V2OrganizationMembershipsTab"')) {
        await rolesGate;
      }
      await route.continue();
    });

    await page.goto(membershipTabUrl(baseUrl, org!.nameId));

    // While the memberships are unresolved: skeleton, and no empty caption. The CRD Skeleton primitive has no role;
    // its `data-slot` is the hook.
    await expect(page.locator('main [data-slot="skeleton"]').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(COPY.empty, { exact: true })).toHaveCount(0);

    releaseRoles();
    await expect(membershipRows(page)).toHaveCount(2, { timeout: 15_000 });
    await expect(page.getByText(COPY.empty, { exact: true })).toHaveCount(0);
    await page.unroute(/graphql/);
  });

  test('OSM-AS7 a plain associate is redirected to the public profile', async ({ browser }) => {
    const statePath = await ensurePersonaState(browser, associateEmail);
    const context = await browser.newContext({ storageState: statePath });
    try {
      const associatePage = await context.newPage();
      const orgNameId = org!.nameId;
      await associatePage.goto(membershipTabUrl(baseUrl, orgNameId));

      await expect(associatePage).toHaveURL(new RegExp(`/organization/${orgNameId}/?(?:[?#]|$)`), { timeout: 15_000 });
      await expect(associatePage.getByRole('tab', { name: COPY.tab, exact: true })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
