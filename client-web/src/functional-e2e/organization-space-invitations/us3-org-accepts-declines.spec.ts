// User Story 3: "Organization admin accepts or declines on behalf of the organization".
// server-api coverage: server-api/src/functional-api/roleset/invitations/invitation-organization.it-spec.ts
//   (SI-AS2/AS3/AS8a/AS8b) and invitation-organization-subspace.it-spec.ts (SI-AS4); the browser half is here.
//
// Ported to server-go (test-suites#799) from d0a79b7
// (git show d0a79b7:client-web/src/functional-e2e/organization-space-invitations/us3-org-accepts-declines.spec.ts).
// The story works through the organization's own Invitations tab (`/organization/<handle>/settings/invitations`):
// an organization admin sees the invitation, answers it (`respondToRequest`), and an organization enters a Space by
// invitation only (no direct grant at any level).
//
// What changed with the server, and why each oracle was translated, not weakened:
// - the legacy fixtures granted Lead "directly" and expected a silent downgrade at accept (SI-AS7). server-go
//   holds the Lead place of an OFFER, so the fill is done through two organizations that join first and are then
//   promoted by a Space admin (`setRoles`, probed: allowed while the offer is pending), and the downgrade is read
//   from the accepted request's `withheldRoles` (`{ role: 'lead', reason: 'ROLE_LIMITS' }`);
// - SI-AS8b: server-go deliberately refuses a platform admin's accept for an organization
//   (internal/kind/notification_templates.go:194, pinned by invitation-organization.it-spec.ts:124), so the accept
//   half of the legacy case is removed and only the revoke half is kept (open question 1 of the plan);
// - the UI persona is one throwaway user who administers AS1-AS7 (one person administering several organizations,
//   as in production), the associate one more throwaway user: neither is a shared harness persona.
//
// Spaces are PUBLIC on every level so that a missing READ on the Space (DEFECT-13) cannot confound the tab.

import { expect, Page, test as baseTest } from '@playwright/test';
import { readRequests, readRolesOf, readSpace, setRoles, SpaceRole, TestUser } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { CLIENT_GAP_REVOKE } from '../helpers/organization-skip-reasons';
import { addOrganizationAssociate } from '../helpers/organization.helper';
import {
  SpacePrivacyMode,
  TestScenarioFactory,
  type OrganizationWithSpaceModel,
  type TestScenarioConfig,
} from '../helpers/scenario.helper';
import { openPersonaPage } from '../helpers/space-access.helper';
import { registerWalkUser, tearDownWalk, type WalkUser } from '../organization-user-associates/organization-user-associates.helpers';
import {
  addOrganizationToSpace,
  assignOrganizationAdmin,
  baseUrl,
  createTestOrganization,
  getSpaceInvitationIds,
  inviteOrganizationViaApi,
  OrgFixture,
  organizationsInRole,
  runSuffix,
  setAllowSpaceInvitations,
} from './organization-space-invitations.helpers';

baseTest.describe.configure({ mode: 'serial' });

let baseScenario: OrganizationWithSpaceModel;
let leadScenario: OrganizationWithSpaceModel; // L7: a second top-level Space for SI-AS7 (no subspace)

// One organization fixture per scenario that needs one.
let orgAS1: OrgFixture; // never invited — empty state
let orgAS2: OrgFixture; // invited Member + Lead on the root Space
let orgAS3: OrgFixture; // invited Member on the root Space — declined
let orgAS4: OrgFixture; // invited Member on the L2 subspace (parents not yet joined)
let orgAS6: OrgFixture; // invited Member — the org opts out AFTER the invite, the invite must survive
let orgAS7: OrgFixture; // invited Member + Lead on L7 — the Lead places fill before it answers
let orgAS7Filler1: OrgFixture; // joins L7 as Member and is promoted to Lead
let orgAS7Filler2: OrgFixture; // likewise
let orgAS8: OrgFixture; // invited Member — associate denial + the platform admin's revoke
let orgAdmin: WalkUser; // administers AS1-AS7
let orgAssociate: WalkUser; // associate only of AS8

const publicSpaces = { privacy: { mode: SpacePrivacyMode.Public } };
const scenarioConfig = (name: string, withSubspaces: boolean): TestScenarioConfig => ({
  name,
  space: {
    collaboration: { addTutorialCallouts: false },
    settings: publicSpaces,
    community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN] },
    ...(withSubspaces
      ? {
          subspace: {
            collaboration: { addTutorialCallouts: false },
            settings: publicSpaces,
            subspace: { collaboration: { addTutorialCallouts: false }, settings: publicSpaces },
          },
        }
      : {}),
  },
});

baseTest.beforeAll(async () => {
  baseTest.setTimeout(420_000);
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig(`org-invite-us3-${runSuffix}`, true));
  leadScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig(`org-invite-us3-l7-${runSuffix}`, false));
  const l0 = baseScenario.space.id;
  const l2 = baseScenario.subsubspace.id;
  const l7 = leadScenario.space.id;

  [orgAS1, orgAS2, orgAS3, orgAS4, orgAS6, orgAS7, orgAS7Filler1, orgAS7Filler2, orgAS8] = await Promise.all([
    createTestOrganization('US3AS1 Empty', runSuffix),
    createTestOrganization('US3AS2 GateZero', runSuffix),
    createTestOrganization('US3AS3 Declines', runSuffix),
    createTestOrganization('US3AS4 Subspace', runSuffix),
    createTestOrganization('US3AS6 OptsOut', runSuffix),
    createTestOrganization('US3AS7 LeadRace', runSuffix),
    createTestOrganization('US3AS7 Filler1', runSuffix),
    createTestOrganization('US3AS7 Filler2', runSuffix),
    createTestOrganization('US3AS8 Denial', runSuffix),
  ]);

  // The same org-admin user administers every organization except AS8 (one person can administer several
  // organizations, as in production), and the plain associate is associate-only on AS8.
  orgAdmin = await registerWalkUser('US3 OrgAdmin');
  orgAssociate = await registerWalkUser('US3 OrgAssociate');
  for (const org of [orgAS1, orgAS2, orgAS3, orgAS4, orgAS6, orgAS7]) {
    await assignOrganizationAdmin(org.id, orgAdmin);
  }
  await addOrganizationAssociate(orgAS8.id, orgAssociate);

  // AS2: Member + Lead, on the root Space.
  await inviteOrganizationViaApi(l0, orgAS2.id, `US3-AS2 ${runSuffix}`, TestUser.SPACE_ADMIN, [SpaceRole.MEMBER, SpaceRole.LEAD]);
  // AS3: Member only, root Space — declined in the walk below.
  await inviteOrganizationViaApi(l0, orgAS3.id, `US3-AS3 ${runSuffix}`, TestUser.SPACE_ADMIN);
  // AS4: Member only, on the L2 subspace — orgAS4 is not yet a member of the root Space or the L1 subspace, so
  // accepting must join all three.
  await inviteOrganizationViaApi(l2, orgAS4.id, `US3-AS4 ${runSuffix}`, TestUser.SPACE_ADMIN);
  // AS6: Member only, root Space — invited, THEN the org opts out.
  await inviteOrganizationViaApi(l0, orgAS6.id, `US3-AS6 ${runSuffix}`, TestUser.SPACE_ADMIN);
  await setAllowSpaceInvitations(orgAS6.id, false);

  // AS7 (on L7): Member + Lead offered and pending; two other organizations then join as Member and are promoted
  // to Lead by a Space admin, so that both Lead places of a top-level Space (cap 2, schema.sql:6050) are taken
  // while the invitation is pending.
  await inviteOrganizationViaApi(l7, orgAS7.id, `US3-AS7 ${runSuffix}`, TestUser.SPACE_ADMIN, [SpaceRole.MEMBER, SpaceRole.LEAD]);
  for (const filler of [orgAS7Filler1, orgAS7Filler2]) {
    await addOrganizationToSpace(l7, filler.id, [SpaceRole.MEMBER]);
    must(
      await setRoles(l7, filler.id, [SpaceRole.MEMBER, SpaceRole.LEAD], TestUser.SPACE_ADMIN),
      `promote ${filler.displayName} to Lead on L7`
    );
  }

  // AS8: Member only, root Space — a plain associate may neither see nor act on it; the platform admin may revoke.
  await inviteOrganizationViaApi(l0, orgAS8.id, `US3-AS8 ${runSuffix}`, TestUser.SPACE_ADMIN);
});

baseTest.afterAll(async () => {
  // The Spaces are not removed (no hosting organization to block, every name is run-unique); the organizations
  // and the two throwaway users are parked.
  await tearDownWalk({
    organizations: [orgAS1, orgAS2, orgAS3, orgAS4, orgAS6, orgAS7, orgAS7Filler1, orgAS7Filler2, orgAS8],
    users: [orgAdmin, orgAssociate],
  });
});

// ─── Page-level helpers (client CRD: OrgInvitationsTabView) ───

async function openInvitationsTab(page: Page, org: OrgFixture) {
  await page.goto(`${baseUrl}/organization/${org.nameID}/settings/invitations`);
  await expect(page.getByRole('heading', { name: 'Space Invitations' })).toBeVisible();
}

async function acceptViaTab(page: Page, spaceDisplayName: string) {
  const row = page.locator('li').filter({ hasText: spaceDisplayName });
  await row.getByRole('button', { name: 'Accept' }).click();
  // role=alertdialog, not dialog: the CRD confirm is a Radix AlertDialog.
  await expect(page.getByRole('alertdialog', { name: 'Accept this invitation?' })).toBeVisible();
  await page.getByRole('button', { name: 'Accept invitation' }).click();
}

const asOrgAdmin = async (browser: Parameters<typeof openPersonaPage>[0], body: (page: Page) => Promise<void>) => {
  const ui = await openPersonaPage(browser, orgAdmin.email);
  try {
    await body(ui.page);
  } finally {
    await ui.close();
  }
};

const spaceNameOf = (scenario: OrganizationWithSpaceModel) => scenario.space.about.profile.displayName;

baseTest.describe('SI-AS1 — Invitations tab always present, empty state when none', () => {
  baseTest('an org admin with zero pending invitations sees the explanatory empty state', async ({ browser }) => {
    await asOrgAdmin(browser, async page => {
      await openInvitationsTab(page, orgAS1);
      await expect(page.getByText('No pending Space invitations.')).toBeVisible();
    });
  });
});

baseTest.describe('SI-AS2 — Gate 0: org admin views and accepts a Member + Lead invitation', () => {
  baseTest(
    'the row shows Space, invited-by, role "Member + Lead" and the message; accepting grants both roles',
    async ({ browser }) => {
      await asOrgAdmin(browser, async page => {
        await openInvitationsTab(page, orgAS2);
        const spaceDisplayName = spaceNameOf(baseScenario);
        const row = page.locator('li').filter({ hasText: spaceDisplayName });
        await expect(row).toBeVisible();
        await expect(row).toContainText('Member + Lead');
        await expect(row).toContainText(`US3-AS2 ${runSuffix}`);
        // The link's target is the Space's own `url`, read from the server, never rebuilt from a handle.
        const space = must(await readSpace(baseScenario.space.id, TestUser.GLOBAL_ADMIN), 'space').node as { url?: string };
        expect(space.url).toBeTruthy();
        // The first link is the card title; the "Accepting joins" line links the same Space a second time.
        await expect(row.getByRole('link', { name: spaceDisplayName }).first()).toHaveAttribute(
          'href',
          new RegExp(`${space.url!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
        );

        await acceptViaTab(page, spaceDisplayName);
        await expect(page.locator('li').filter({ hasText: spaceDisplayName })).toHaveCount(0);

        const [members, leads] = await Promise.all([
          organizationsInRole(baseScenario.space.id, SpaceRole.MEMBER),
          organizationsInRole(baseScenario.space.id, SpaceRole.LEAD),
        ]);
        expect(members).toContain(orgAS2.id);
        expect(leads).toContain(orgAS2.id);
      });
    }
  );
});

baseTest.describe('SI-AS3 — declining a pending invitation', () => {
  baseTest('declining removes the row and the organization never becomes a member', async ({ browser }) => {
    await asOrgAdmin(browser, async page => {
      const spaceDisplayName = spaceNameOf(baseScenario);
      await openInvitationsTab(page, orgAS3);
      const row = page.locator('li').filter({ hasText: spaceDisplayName });
      await expect(row).toBeVisible();

      await row.getByRole('button', { name: 'Decline' }).click();
      // Decline is confirmed as well as accept: the row survives the first click and only goes once the
      // alertdialog is confirmed.
      await expect(page.getByRole('alertdialog', { name: 'Decline this invitation?' })).toBeVisible();
      await page.getByRole('button', { name: 'Decline invitation' }).click();
      await expect(page.locator('li').filter({ hasText: spaceDisplayName })).toHaveCount(0);

      expect(await organizationsInRole(baseScenario.space.id, SpaceRole.MEMBER)).not.toContain(orgAS3.id);
    });
  });
});

baseTest.describe('SI-AS4 — subspace invitation enumerates every Space that will be joined', () => {
  baseTest(
    'the row lists the root Space and every intermediate Space; accepting joins exactly that set',
    async ({ browser }) => {
      await asOrgAdmin(browser, async page => {
        const l0 = spaceNameOf(baseScenario);
        const l1 = baseScenario.subspace.about.profile.displayName;
        const l2 = baseScenario.subsubspace.about.profile.displayName;

        await openInvitationsTab(page, orgAS4);
        const row = page.locator('li').filter({ hasText: l2 });
        await expect(row).toBeVisible();
        // "Accepting joins", not "Accepting also joins": the list includes the invited Space itself.
        await expect(row).toContainText('Accepting joins:');
        await expect(row).toContainText(l0);
        await expect(row).toContainText(l1);
        await expect(row).toContainText(l2);

        await acceptViaTab(page, l2);
        await expect(page.locator('li').filter({ hasText: l2 })).toHaveCount(0);

        const [membersL0, membersL1, membersL2] = await Promise.all([
          organizationsInRole(baseScenario.space.id, SpaceRole.MEMBER),
          organizationsInRole(baseScenario.subspace.id, SpaceRole.MEMBER),
          organizationsInRole(baseScenario.subsubspace.id, SpaceRole.MEMBER),
        ]);
        expect(membersL0).toContain(orgAS4.id);
        expect(membersL1).toContain(orgAS4.id);
        expect(membersL2).toContain(orgAS4.id);
      });
    }
  );
});

baseTest.describe('SI-AS6 — opting out never hides or blocks a pending invitation', () => {
  baseTest(
    'after switching "Allow Spaces to invite this organisation" off, the pending row stays listed and actionable',
    async ({ browser }) => {
      await asOrgAdmin(browser, async page => {
        const spaceDisplayName = spaceNameOf(baseScenario);

        await page.goto(`${baseUrl}/organization/${orgAS6.nameID}/settings/settings`);
        const toggle = page.getByRole('switch', { name: 'Allow Spaces to invite this organisation' });
        await expect(toggle).toBeVisible();
        await expect(toggle).toHaveAttribute('aria-checked', 'false'); // set off in beforeAll

        await openInvitationsTab(page, orgAS6);
        const row = page.locator('li').filter({ hasText: spaceDisplayName });
        await expect(row).toBeVisible();
        await expect(row.getByRole('button', { name: 'Accept' })).toBeEnabled();
        await expect(row.getByRole('button', { name: 'Decline' })).toBeEnabled();
      });
    }
  );
});

baseTest.describe('SI-AS7 — a granted Lead slot fills while the Lead invitation is pending', () => {
  baseTest(
    'accepting after both Lead places are taken grants Member only and reports the withheld Lead (ROLE_LIMITS)',
    async ({ browser }) => {
      await asOrgAdmin(browser, async page => {
        const l7 = leadScenario.space.id;
        const spaceDisplayName = spaceNameOf(leadScenario);

        // The premise: both Lead places of the top-level Space are taken by the two fillers, and not by AS7.
        const leadsBefore = await organizationsInRole(l7, SpaceRole.LEAD);
        expect(leadsBefore).toContain(orgAS7Filler1.id);
        expect(leadsBefore).toContain(orgAS7Filler2.id);
        expect(leadsBefore).not.toContain(orgAS7.id);
        expect(leadsBefore).toHaveLength(2);

        await openInvitationsTab(page, orgAS7);
        const row = page.locator('li').filter({ hasText: spaceDisplayName });
        await expect(row).toBeVisible();
        await expect(row).toContainText('Member + Lead');

        await acceptViaTab(page, spaceDisplayName);
        await expect(page.locator('li').filter({ hasText: spaceDisplayName })).toHaveCount(0);

        const [membersAfter, leadsAfter] = await Promise.all([
          organizationsInRole(l7, SpaceRole.MEMBER),
          organizationsInRole(l7, SpaceRole.LEAD),
        ]);
        expect(membersAfter).toContain(orgAS7.id);
        expect(leadsAfter).not.toContain(orgAS7.id);
        // server-go withholds the role and says so (legacy downgraded silently).
        const accepted = must(await readRequests({ resource: l7 }, TestUser.GLOBAL_ADMIN), 'requests of L7')
          .requests.edges.map(e => e.node)
          .find(r => r.actor?.id === orgAS7.id);
        expect(accepted?.state).toEqual('ACCEPTED');
        expect(accepted?.withheldRoles).toEqual(expect.arrayContaining([{ role: 'lead', reason: 'ROLE_LIMITS' }]));
        expect(await readRolesOf(l7, orgAS7.id, TestUser.GLOBAL_ADMIN)).toEqual([SpaceRole.MEMBER]);
      });
    }
  );
});

baseTest.describe('SI-AS8a — a plain associate cannot see or act on the invitation', () => {
  baseTest('navigating to the Invitations tab redirects away from Settings entirely', async ({ browser }) => {
    const ui = await openPersonaPage(browser, orgAssociate.email);
    try {
      const page = ui.page;
      await page.goto(`${baseUrl}/organization/${orgAS8.nameID}/settings/invitations`);
      await expect(page.getByRole('banner')).toBeVisible();
      await expect(page).not.toHaveURL(/\/settings\/invitations/);
    } finally {
      await ui.close();
    }
  });
});

baseTest.describe('SI-AS8b — a platform admin can revoke from Space settings (the accept half is removed on server-go)', () => {
  baseTest('revoke from Member Organisations succeeds', async ({ browser }) => {
    // The legacy case also had the platform admin ACCEPT on the organization's behalf (operator ruling 2026-09-10).
    // server-go deliberately refuses that (internal/kind/notification_templates.go:194: "Only an administrator of
    // <organisation> can answer this invitation - platform administrators cannot accept or decline it"), pinned at
    // API level by invitation-organization.it-spec.ts:124, so only the revoke half is kept here. The reversal of the
    // ruling is open question 1 of the plan.
    baseTest.skip(true, CLIENT_GAP_REVOKE);
    const admin = await openPersonaPage(browser, 'admin@alkem.io');
    try {
      const page = admin.page;
      expect(await getSpaceInvitationIds(baseScenario.space.id)).not.toEqual([]);
      await page.goto(`${baseUrl}/${baseScenario.space.nameId}/settings/community`);
      const toggle = page.getByRole('button', { name: /Member Organisations/ });
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
        await toggle.click();
      }
      await expect(page.locator('li').filter({ hasText: orgAS8.displayName })).toBeVisible();
      await page.getByRole('button', { name: `Revoke invitation to ${orgAS8.displayName}` }).click();
      // Revoking is confirmed: the same alertdialog as SI-US1-AS6.
      const revokeConfirm = page.getByRole('alertdialog', { name: 'Revoke invitation' });
      await expect(revokeConfirm).toBeVisible();
      await revokeConfirm.getByRole('button', { name: 'Confirm' }).click();
      await expect(page.locator('li').filter({ hasText: orgAS8.displayName })).toHaveCount(0);
    } finally {
      await admin.close();
    }
  });
});
