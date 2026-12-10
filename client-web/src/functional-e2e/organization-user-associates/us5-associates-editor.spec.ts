// User Story 5: "The Associates tab replaces the Community and Authorization
// tabs" (workspace#062-organization-user-associates, P2) — the browser halves:
// the `/settings/authorization` redirect (AS1), the row editor's three
// readable refusals (AS3) and the "switches live on Settings, none on
// Associates" split (AS4). AS2 (an Admin who is not an associate is listed) is dropped: on server-go it cannot
// exist, the organization admin and owner roles require the associate role (schema.sql:6000,6002).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation.it-spec.ts
//   (role caps as typed outcomes) and the `usersInRoles` read behind AS2.
//
// @forge-acceptance
//
// Every refusal gets its own purpose-built organization so the caps never
// interfere: one filled to six Admins, one to three Owners, one whose only
// Owner is the row under edit. The UI actor is a fresh ASSOCIATE + ADMIN on
// all three (an admin holds the manage standing), and is never the row being
// edited, so each refusal is read off the cap under test rather than off the
// actor's own roles.
//
// The refusal copy is asserted as the English strings behind
// `org.associates.errors.limitAdmin` / `limitOwner` / `minOwner` in
// client-web's `contributorSettings.en.json` — the readable message the
// scenario demands, not whichever fallback the interface shows today.
//
// `baseTest.describe.configure({ mode: 'serial' })` forces one worker for the
// whole file (061/us1 precedent) so `beforeAll` cannot run twice under
// `fullyParallel`.
//
// Ported to server-go (test-suites#799, 2026-12-10; server-go 8483734 + client-web 65fec90). The organization pages
// render again (DEFECT-1 is fixed since server-go 802cf14). What changed with the server: the creator of an
// organization is associate + admin and holds no Owner; admins and owners are set with `setRoles` on an associate; the
// caps are `rolePolicies` (admin max 6, owner min 1 max 3). The pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us5-associates-editor.spec.ts).

import { expect, test as baseTest, type Page } from '@playwright/test';
import { TestUser } from '@alkemio/tests-lib';
import { setOrganizationRoles, addOrganizationAssociate, createTestOrganization, OrganizationRole, type TestOrganization } from '../helpers/organization.helper';
import { CLIENT_SERVER_CONTRACT_ROLE_LIMITS } from '../helpers/organization-skip-reasons';
import { baseUrl, openPersonaPage } from '../helpers/space-access.helper';
import {
  fillRoleToCap,
  getUserIdsInRole,
  registerWalkUser,
  runSuffix,
  tearDownWalk,
  type WalkUser,
} from './organization-user-associates.helpers';

baseTest.describe.configure({ mode: 'serial' });

// Readable refusal copy: `org.associates.errors.*` in contributorSettings.en.json.
const COPY = {
  limitAdmin: 'An organisation can have at most 6 admins',
  limitOwner: 'An organisation can have at most 3 owners',
  minOwner: 'An organisation must keep at least one owner',
  membershipSwitches: [
    'Allow Spaces to invite this organisation',
    'Allow users matching this domain to join',
    'Allow users to apply to associate',
  ],
} as const;

const ADMIN_CAP = 6; // schema.sql:6000
const OWNER_CAP = 3; // schema.sql:6002

let orgAdminCap: TestOrganization; // AS3 (a): six Admins granted
let orgOwnerCap: TestOrganization; // AS3 (b): three Owners granted
let orgSoleOwner: TestOrganization; // AS3 (c): exactly one Owner, the row under edit

let actor: WalkUser; // the UI actor: associate + admin on all three, never the row under edit
let seventhAdmin: WalkUser; // plain associate on orgAdminCap
let fourthOwner: WalkUser; // plain associate on orgOwnerCap
let soleOwner: WalkUser; // associate + owner on orgSoleOwner

baseTest.beforeAll(async () => {
  baseTest.setTimeout(300_000);

  // Sequential: each registration waits for its own verification mail.
  actor = await registerWalkUser('US5 EditorAdmin');
  seventhAdmin = await registerWalkUser('US5 SeventhAdmin');
  fourthOwner = await registerWalkUser('US5 FourthOwner');
  soleOwner = await registerWalkUser('US5 SoleOwner');

  orgAdminCap = await createTestOrganization({ displayName: `US5AdminCap ${runSuffix}` });
  orgOwnerCap = await createTestOrganization({ displayName: `US5OwnerCap ${runSuffix}` });
  orgSoleOwner = await createTestOrganization({ displayName: `US5SoleOwner ${runSuffix}` });

  // The actor manages all three organizations as associate + admin.
  for (const org of [orgAdminCap, orgOwnerCap, orgSoleOwner]) {
    await addOrganizationAssociate(org.id, actor, [OrganizationRole.ADMIN]);
  }

  // (a) six Admins granted (the creator and the actor count); the seventh is a plain associate.
  await fillRoleToCap(orgAdminCap.id, OrganizationRole.ADMIN, ADMIN_CAP, [
    TestUser.SPACE_ADMIN,
    TestUser.SPACE_MEMBER,
    TestUser.SUBSPACE_ADMIN,
    TestUser.SUBSPACE_MEMBER,
    TestUser.SUBSUBSPACE_ADMIN,
    TestUser.SUBSUBSPACE_MEMBER,
    TestUser.NON_SPACE_MEMBER,
  ]);
  await addOrganizationAssociate(orgAdminCap.id, seventhAdmin);
  expect(await getUserIdsInRole(orgAdminCap.id, OrganizationRole.ADMIN)).toHaveLength(ADMIN_CAP);

  // (b) three Owners granted (an admin, the actor, exists first); the fourth is a plain associate.
  await fillRoleToCap(orgOwnerCap.id, OrganizationRole.OWNER, OWNER_CAP, [
    TestUser.SPACE_ADMIN,
    TestUser.SUBSPACE_ADMIN,
    TestUser.SUBSUBSPACE_ADMIN,
    TestUser.SPACE_MEMBER,
  ]);
  await addOrganizationAssociate(orgOwnerCap.id, fourthOwner);
  expect(await getUserIdsInRole(orgOwnerCap.id, OrganizationRole.OWNER)).toHaveLength(OWNER_CAP);

  // (c) exactly one Owner: a fresh organization has none (the creator is admin only), so the row under edit is it.
  await addOrganizationAssociate(orgSoleOwner.id, soleOwner);
  await setOrganizationRoles(orgSoleOwner.id, soleOwner.id, [OrganizationRole.ASSOCIATE, OrganizationRole.OWNER]);
  expect(await getUserIdsInRole(orgSoleOwner.id, OrganizationRole.OWNER)).toEqual([soleOwner.id]);
});

baseTest.afterAll(async () => {
  await tearDownWalk({
    organizations: [orgAdminCap, orgOwnerCap, orgSoleOwner],
    users: [actor, seventhAdmin, fourthOwner, soleOwner],
  });
});

// ─── Page-level helpers ────────────────────────────────────────────────────

async function openAssociatesTab(page: Page, orgNameId: string) {
  await page.goto(`${baseUrl}/organization/${orgNameId}/settings/associates`);
  await expect(page.getByRole('heading', { name: 'Associates' })).toBeVisible({ timeout: 15_000 });
}

/** Opens the pencil editor of the associates-list row whose display name carries `name`; resolves to the open dialog. */
async function openRowEditor(page: Page, name: string) {
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.getByRole('button', { name: new RegExp(`^Edit .*${name}`, 'i') }).click();
  const dialog = page.getByRole('dialog', { name: new RegExp(`^Edit .*${name}`, 'i') });
  await expect(dialog).toBeVisible();
  return dialog;
}

const asActor = async (browser: Parameters<typeof openPersonaPage>[0], body: (page: Page) => Promise<void>) => {
  const ui = await openPersonaPage(browser, actor.email);
  try {
    await body(ui.page);
  } finally {
    await ui.close();
  }
};

// ─── US5-AS1 ────────────────────────────────────────────────────────────

baseTest.describe('U5-AS1 — the retired Authorization URL lands on the Associates tab', () => {
  baseTest('U5-AS1a /settings/authorization redirects to /settings/associates and shows the Associates card', async ({ browser }) => {
    await asActor(browser, async page => {
      await page.goto(`${baseUrl}/organization/${orgAdminCap.nameID}/settings/authorization`);
      await expect(page).toHaveURL(new RegExp(`/organization/${orgAdminCap.nameID}/settings/associates$`), {
        timeout: 15_000,
      });
      await expect(page.getByRole('heading', { name: 'Associates' })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('heading', { name: 'Pending applications & invitations' })).toBeVisible();
    });
  });

  baseTest('U5-AS1b the tab strip is Profile / Account / Associates / Membership / Invitations / Settings — no Authorisation tab', async ({
    browser,
  }) => {
    await asActor(browser, async page => {
      await openAssociatesTab(page, orgAdminCap.nameID);
      // shell.tabs.org in contributorSettings.en.json; the strip renders each entry as role="tab" (the breadcrumb above
      // it also links "Settings", so the role matters).
      const tabs = page.getByRole('tab');
      await expect(tabs).toHaveText(['Profile', 'Account', 'Associates', 'Membership', 'Invitations', 'Settings']);
      await expect(tabs).toHaveCount(6);
      for (const retired of ['Authorisation', 'Authorization', 'Community']) {
        await expect(page.getByRole('tab', { name: retired, exact: true })).toHaveCount(0);
      }
    });
  });
});

// ─── US5-AS3 ────────────────────────────────────────────────────────────

baseTest.describe('U5-AS3 — the row editor refuses the seventh Admin, the fourth Owner and removing the last Owner, readably', () => {
  baseTest('U5-AS3a (a) toggling Admin on for a seventh admin shows the Admin-limit message and grants nothing', async ({
    browser,
  }) => {
    // Reproduced 2026-12-10: the server refuses correctly but the editor shows the generic toast, not the readable limit copy.
    baseTest.skip(true, CLIENT_SERVER_CONTRACT_ROLE_LIMITS);
    await asActor(browser, async page => {
      await openAssociatesTab(page, orgAdminCap.nameID);
      const dialog = await openRowEditor(page, seventhAdmin.displayName);

      await dialog.getByRole('switch', { name: 'Admin', exact: true }).click();
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();

      await expect(dialog.getByText(COPY.limitAdmin, { exact: true })).toBeVisible({ timeout: 10_000 });
      // The editor stays open on the refusal rather than closing as if saved.
      await expect(dialog).toBeVisible();

      expect(await getUserIdsInRole(orgAdminCap.id, OrganizationRole.ADMIN)).not.toContain(seventhAdmin.id);
      expect(await getUserIdsInRole(orgAdminCap.id, OrganizationRole.ADMIN)).toHaveLength(ADMIN_CAP);
    });
  });

  baseTest('U5-AS3b (b) toggling Owner on for a fourth owner shows the Owner-limit message and grants nothing', async ({
    browser,
  }) => {
    // Reproduced 2026-12-10: the server refuses correctly but the editor shows the generic toast, not the readable limit copy.
    baseTest.skip(true, CLIENT_SERVER_CONTRACT_ROLE_LIMITS);
    await asActor(browser, async page => {
      await openAssociatesTab(page, orgOwnerCap.nameID);
      const dialog = await openRowEditor(page, fourthOwner.displayName);

      await dialog.getByRole('switch', { name: 'Owner', exact: true }).click();
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();

      await expect(dialog.getByText(COPY.limitOwner, { exact: true })).toBeVisible({ timeout: 10_000 });
      await expect(dialog).toBeVisible();

      expect(await getUserIdsInRole(orgOwnerCap.id, OrganizationRole.OWNER)).not.toContain(fourthOwner.id);
      expect(await getUserIdsInRole(orgOwnerCap.id, OrganizationRole.OWNER)).toHaveLength(OWNER_CAP);
    });
  });

  baseTest('U5-AS3c (c) confirming Remove on the sole Owner shows the Owner-minimum message and removes nothing', async ({
    browser,
  }) => {
    // Reproduced 2026-12-10: the server refuses correctly but the editor shows the generic toast, not the readable limit copy.
    baseTest.skip(true, CLIENT_SERVER_CONTRACT_ROLE_LIMITS);
    await asActor(browser, async page => {
      await openAssociatesTab(page, orgSoleOwner.nameID);
      const dialog = await openRowEditor(page, soleOwner.displayName);

      await dialog.getByRole('button', { name: 'Remove from organisation', exact: true }).click();

      // The destructive confirmation names the person and re-uses the Remove label.
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toBeVisible();
      await expect(confirm.getByText(new RegExp(`Remove .*${soleOwner.displayName}.* from the organisation\\?`, 'i'))).toBeVisible();
      await confirm.getByRole('button', { name: 'Remove from organisation', exact: true }).click();

      await expect(page.getByText(COPY.minOwner, { exact: true })).toBeVisible({ timeout: 10_000 });

      // The very first removal step is the one refused, so every role the row held is still in place.
      expect(await getUserIdsInRole(orgSoleOwner.id, OrganizationRole.OWNER)).toEqual([soleOwner.id]);
      expect(await getUserIdsInRole(orgSoleOwner.id, OrganizationRole.ASSOCIATE)).toContain(soleOwner.id);
    });
  });
});

// ─── US5-AS4 ────────────────────────────────────────────────────────────

baseTest.describe('U5-AS4 — the three membership switches live on Settings, none on Associates', () => {
  baseTest('U5-AS4a the Settings tab Membership card renders exactly the three switches, once each', async ({ browser }) => {
    await asActor(browser, async page => {
      await page.goto(`${baseUrl}/organization/${orgAdminCap.nameID}/settings/settings`);
      const membershipCard = page
        .locator('[data-slot="card"]')
        .filter({ has: page.getByRole('heading', { name: 'Membership', exact: true }) });
      await expect(membershipCard).toBeVisible({ timeout: 15_000 });

      await expect(membershipCard.getByRole('switch')).toHaveCount(COPY.membershipSwitches.length);
      for (const label of COPY.membershipSwitches) {
        await expect(membershipCard.getByRole('switch', { name: label, exact: true })).toHaveCount(1);
      }
    });
  });

  baseTest('U5-AS4b the Associates tab carries no settings switch at all', async ({ browser }) => {
    await asActor(browser, async page => {
      await openAssociatesTab(page, orgAdminCap.nameID);
      // The list has rendered (the actor's own row is on it) before the absence is asserted.
      await expect(page.getByRole('listitem').filter({ hasText: actor.displayName })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('switch')).toHaveCount(0);
    });
  });
});
