// User Story 1 (workspace#090, server#6692 / server#6708 / client-web#10468):
// "Platform Support repairs an organisation that lost all its admins".
//
// The walk a Platform Support user takes on an orphaned organisation: open the
// organisation, reach its settings from the profile (the link is offered to
// Support), land on the Community tab as the only tab, invite a user offering
// Admin, and see that user arrive as Associate + Admin once they accept.
//
// The API half (every gate, every audit row, accept-time honouring) is in
// server-api/src/functional-api/roleset/associates/support-org-community-*.it-spec.ts.
// This file covers what only the browser shows: the settings link, the
// community-only shell, the invite dialog, the pending row and the member row.
//
// Serial: the three persona blocks are one journey (invite -> accept -> see).
// Mail: the invitee is registered through the real sign-up flow, so run with
// one worker (the shared MailSlurper inbox).
//
// Ported to server-go (test-suites#799) and kept skipped, with full bodies: W-01a/b/c all depend on repairing an
// orphaned organisation by Platform Support. The organisation pages render again (DEFECT-1 is fixed since server-go
// 802cf14), but the repair itself is unreachable (see SUPPORT_REPAIR): an invitation offering Admin is refused
// NOT_ALLOWED (DEFECT-2), and Platform Support cannot promote an associate to Admin afterwards (server-api
// support-org-community-scope.it-spec.ts "today: promoting, removing, approving and revoking are refused for Support").
// W-02 (us3-community-only-shell.spec.ts) runs the shell checks that W-01a starts with.
// The pre-port file is in git history (git show d0a79b7:client-web/src/functional-e2e/support-org-community-admin/us1-support-repairs-orphan.spec.ts).

import { expect, test as baseTest } from '@playwright/test';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { SUPPORT_REPAIR } from '../helpers/organization-skip-reasons';
import { openPersonaPage } from '../helpers/space-access.helper';
import {
  organizationRolesOf,
  registerWalkUser,
  runSuffix,
  tearDownWalk,
  type WalkUser,
} from '../organization-user-associates/organization-user-associates.helpers';
import {
  assertSupportIsSupportOnly,
  baseUrl,
  createOrphanOrganization,
  openCommunityTab,
  rolesOn,
  SUPPORT_EMAIL,
  settingsUrl,
} from './support-org-community-admin.helpers';

baseTest.describe.configure({ mode: 'serial' });

let orphan: { id: string; nameID: string; displayName: string } | undefined;
let invitee: WalkUser | undefined;

const supportTest = createPersonaTest(SUPPORT_EMAIL);

// Everything is seeded inside W-01a, after its skip: a set-up that throws (an invitation offering Admin cannot be
// made today) would turn a skip into a red.
const seed = async () => {
  await assertSupportIsSupportOnly();
  invitee = await registerWalkUser('US090 Invitee');
  orphan = await createOrphanOrganization('SupOrphan', runSuffix);
};

baseTest.afterAll(async () => {
  await tearDownWalk({ organizations: [orphan], users: [invitee] });
});

supportTest.describe('W-01 — Support repairs an orphaned organisation: reach the tab and invite', () => {
  supportTest(
    'W-01a from the profile the settings link is offered; it lands on the Community tab as the only tab, empty, with Invite enabled; inviting a user offering Admin shows the pending row',
    async ({ page }) => {
      supportTest.skip(true, SUPPORT_REPAIR);
      supportTest.setTimeout(240_000);
      // W-02 (us3-community-only-shell.spec.ts) runs the shell checks that this case starts with.
      await seed();

      // FR-020: the settings link is offered to Platform Support.
      await page.goto(`${baseUrl}/organization/${orphan!.nameID}`);
      const settingsLink = page.getByRole('link', { name: 'Open organisation settings' });
      await expect(settingsLink).toBeVisible({ timeout: 20_000 });
      await settingsLink.click();

      // FR-019/FR-022: the Community tab, alone, with no extra affordance.
      await expect(page).toHaveURL(new RegExp(`/organization/${orphan!.nameID}/settings/associates$`));
      await expect(page.getByRole('heading', { name: 'Pending applications & invitations' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByRole('tab')).toHaveCount(1);
      await expect(page.getByRole('tab', { name: 'Associates' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('heading', { name: 'Associates', level: 4 })).toBeVisible();
      await expect(page.getByText('No associates yet.', { exact: true })).toBeVisible();
      const invite = page.getByRole('button', { name: 'Invite', exact: true });
      await expect(invite).toBeEnabled();

      // Invite the registered user, offering Admin.
      await invite.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText(`Invite associates to "${orphan!.displayName}"`)).toBeVisible();
      await dialog.getByRole('textbox', { name: 'Search for users by name or email' }).fill(invitee!.displayName);
      await dialog.getByRole('button', { name: invitee!.displayName }).click();
      await dialog.getByRole('button', { name: 'Choose roles for the invitees' }).click();
      await page.getByRole('checkbox', { name: 'Admin' }).check();
      await dialog.getByRole('button', { name: 'Choose roles for the invitees' }).click(); // close the popover
      await dialog.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(dialog.getByText('Invitation sent', { exact: true })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'Close', exact: true }).click();

      // The pending table shows the invitee with the offered role.
      const row = page.getByRole('row', { name: new RegExp(invitee!.displayName) });
      await expect(row).toBeVisible({ timeout: 15_000 });
      await expect(row).toContainText('Associate + Admin');
      await expect(page.getByRole('button', { name: /^Invited \(1\)$/ })).toBeVisible();
    }
  );
});

baseTest.describe('W-01 — the invitee accepts', () => {
  baseTest('W-01b the invitee responds to the invitation from the organisation profile and accepts', async ({ browser }) => {
    baseTest.skip(true, SUPPORT_REPAIR);
    baseTest.setTimeout(120_000);
    const ui = await openPersonaPage(browser, invitee!.email);
    try {
      const page = ui.page;
      await page.goto(`${baseUrl}/organization/${orphan!.nameID}`);
      const respond = page.getByRole('button', { name: 'Respond to invitation' });
      await expect(respond).toBeVisible({ timeout: 20_000 });
      await respond.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('Associate + Admin');
      await dialog.getByRole('button', { name: 'Accept', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Respond to invitation' })).toHaveCount(0, { timeout: 20_000 });
    } finally {
      await ui.close();
    }
  });
});

supportTest.describe('W-01 — Support sees the repaired organisation', () => {
  supportTest('W-01c reloading the Community tab lists the invitee as Associate + Admin, and the server agrees', async ({ page }) => {
    supportTest.skip(true, SUPPORT_REPAIR);
    await openCommunityTab(page, orphan!);
    const member = page.getByRole('listitem').filter({ hasText: invitee!.displayName });
    await expect(member).toBeVisible({ timeout: 15_000 });
    await expect(member).toContainText('Associate');
    await expect(member).toContainText('Admin');
    await expect(page.getByText('No associates yet.', { exact: true })).toHaveCount(0);

    // The server's record, so the screen cannot lie: in both roles.
    const held = await rolesOn(orphan!.id);
    expect(held.associate).toContain(invitee!.id);
    expect(held.admin).toContain(invitee!.id);
    expect(await organizationRolesOf(orphan!.id, invitee!.id)).toEqual(['admin', 'associate']);
    // And the page we were on is still the Community tab.
    await expect(page).toHaveURL(settingsUrl(orphan!, '/associates'));
  });
});
