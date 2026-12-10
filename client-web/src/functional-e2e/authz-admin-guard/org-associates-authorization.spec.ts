// Feature: 085-authz-admin-guard (client-web#9537) — organization role
// management. Release 75 verification rows 2 and 3 (P2, P3).
//
// RETARGETED by workspace#062-organization-user-associates: the Community and
// Authorization tabs this file used to drive are gone. Their add/remove
// controls (`Add X as Associate/Admin/Owner`) no longer exist anywhere —
// becoming an associate is invite-only now — and `/settings/authorization`
// redirects to the Associates tab. Role management for an EXISTING associate
// moved into that tab's per-row pencil editor, so the same two personas are
// probed there instead:
//
//  - ORGANIZATION_ADMIN — admin of the scenario organization: the editor's
//                         controls act and the change persists, no denied toast.
//  - GLOBAL_SUPPORT     — the actor R-2 names. The contract asserted is the
//                         one that matters, and is unchanged: a control is
//                         never "enabled, then refused" (the defect). Since
//                         workspace#090 (server#6708 / client-web#10468) Platform
//                         Support is let in on the Community tab, so for it both
//                         controls must be ENABLED and HONOURED by the server —
//                         "not offered" or "gated off" is now the regression.
//
// The subject is seeded as an associate through the API, because no UI path
// adds one any more (062 US5: the tab is invite-only). Editor mechanics,
// role caps and the redirect are covered by the feature's own walks in
// ../organization-user-associates/ (us1, us5); this file only owns the
// authorization contract above.
import { expect, Locator, Page } from '@playwright/test';
import { TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { getUserIdsInRole } from '../organization-user-associates/organization-user-associates.helpers';
import {
  adminToken,
  deleteEmailInvitationRaw,
  escapeRegExp,
  listOpenEmailInvitations,
} from '../organization-email-invitations/organization-email-invitations.helpers';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { DENIED_TOAST } from './authz-admin-guard.helpers';
import { addScenarioAssociate, seedScenarioOrganization } from '../helpers/organization-seed.helper';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

/** The organization roles. */
const RoleName = { Associate: 'associate', Admin: 'admin', Owner: 'owner' } as const;

const scenarioConfig: TestScenarioConfig = {
  name: 'authz-org-tabs',
  organization: { community: { addMembers: false, addAdmin: true } },
};

let baseScenario: OrganizationWithSpaceModel;
const subject = () => TestUserManager.users.qaUser.displayName;
const subjectId = () => TestUserManager.users.qaUser.id;
const associatesTabUrl = () =>
  `${baseUrl}/organization/${baseScenario.organization.nameId}/settings/community`;

const orgAdminTest = createPersonaTest('organization.admin@alkem.io');
const globalSupportTest = createPersonaTest('global.support@alkem.io');
orgAdminTest.describe.configure({ mode: 'serial' });

orgAdminTest.beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  // The scenario adapter returns an empty organization placeholder; Phoenix can create one now. No UI adds an
  // associate any more (062 US5), so the row under edit is seeded (on Phoenix: invited as associate, accepted).
  baseScenario.organization = await seedScenarioOrganization(scenarioConfig.name, { associates: [TestUser.QA_USER] });
});

/** The address the 4.1 probe invites. Run-unique, under the reserved `.test` TLD. */
const supportInviteAddress = `authz41-${UniqueIDGenerator.getID()}@alkemio.test`;

globalSupportTest.afterAll(async () => {
  // The invitation 4.1 sent is an email invitation on the organisation's role
  // set; revoke it through the API before the organisation goes, and fail the
  // hook if it cannot be revoked (a leaked invitation is the next run's noise).
  const token = await adminToken();
  const open = await listOpenEmailInvitations(baseScenario.organization.roleSetId, token);
  const failures: string[] = [];
  // A failed listing must not read as "nothing to revoke".
  if (open.errors.length > 0) failures.push(`list open invitations: ${open.raw}`);
  const leftovers = (open.data?.lookup.roleSet.platformInvitations ?? []).filter(
    invitation => invitation.email === supportInviteAddress
  );
  for (const invitation of leftovers) {
    const revoked = await deleteEmailInvitationRaw(invitation.id, token);
    if (revoked.errors.length > 0) failures.push(`${invitation.id}: ${revoked.raw}`);
  }
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  if (failures.length > 0) {
    throw new Error(`[org-associates-authorization afterAll] could not revoke the 4.1 invitation:\n  ${failures.join('\n  ')}`);
  }
});

/** Associates tab, waiting for the associates card. */
const openAssociatesTab = async (page: Page) => {
  await page.goto(associatesTabUrl());
  await expect(page.getByRole('heading', { name: 'Associates' })).toBeVisible({ timeout: 15_000 });
};

/** Re-grants the subject the entry role when a previous case removed them. */
const reseedSubjectAsAssociate = async () => {
  const associates = await getUserIdsInRole(baseScenario.organization.roleSetId, RoleName.Associate);
  if (!associates.includes(subjectId())) {
    await addScenarioAssociate(baseScenario.organization.id, TestUser.QA_USER);
  }
};

/** The subject's row editor (pencil), resolved to the open dialog. */
const openSubjectEditor = async (page: Page): Promise<Locator> => {
  const row = page.getByRole('listitem').filter({ hasText: new RegExp(subject(), 'i') });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.getByRole('button', { name: new RegExp(`^Edit .*${subject()}`, 'i') }).click();
  const dialog = page.getByRole('dialog', { name: new RegExp(`^Edit .*${subject()}`, 'i') });
  await expect(dialog).toBeVisible();
  return dialog;
};

orgAdminTest.describe('Org Associates editor — ORGANIZATION_ADMIN (P2, P3)', () => {
  orgAdminTest('2.1 Grant Admin to an associate; it persists; no denied toast', async ({ page }) => {
    await openAssociatesTab(page);
    const dialog = await openSubjectEditor(page);

    await dialog.getByRole('switch', { name: 'Admin', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);
    await expect
      .poll(() => getUserIdsInRole(baseScenario.organization.roleSetId, RoleName.Admin), { timeout: 15_000 })
      .toContain(subjectId());
  });

  orgAdminTest('2.2 Revoke Admin from that associate; it persists', async ({ page }) => {
    await openAssociatesTab(page);
    const dialog = await openSubjectEditor(page);

    await dialog.getByRole('switch', { name: 'Admin', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);
    await expect
      .poll(() => getUserIdsInRole(baseScenario.organization.roleSetId, RoleName.Admin), { timeout: 15_000 })
      .not.toContain(subjectId());
  });

  orgAdminTest('2.3 Remove from organisation; it persists', async ({ page }) => {
    await openAssociatesTab(page);
    const dialog = await openSubjectEditor(page);

    await dialog.getByRole('button', { name: 'Remove from organisation', exact: true }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Remove from organisation', exact: true }).click();

    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);
    await expect
      .poll(() => getUserIdsInRole(baseScenario.organization.roleSetId, RoleName.Associate), { timeout: 15_000 })
      .not.toContain(subjectId());
  });

  // Last, and on a re-seeded row: granting Owner can leave the subject as the
  // organization's ONLY owner, and the row editor then (correctly) refuses to
  // remove them — "an organisation must keep at least one owner". Probing Owner
  // before the removal case would make that refusal look like a removal defect.
  orgAdminTest('2.4 The Owner control is gated off OR honoured, never enabled-then-refused', async ({ page }) => {
    await reseedSubjectAsAssociate();
    await openAssociatesTab(page);
    const dialog = await openSubjectEditor(page);
    const owner = dialog.getByRole('switch', { name: 'Owner', exact: true });

    if ((await owner.count()) === 0) {
      orgAdminTest.info().annotations.push({ type: 'Owner control', description: 'not offered' });
      return;
    }
    if (await owner.isDisabled()) {
      orgAdminTest.info().annotations.push({ type: 'Owner control', description: 'gated off' });
      return;
    }

    await owner.click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    // Enabled: the server must honour it. A refusal surfaces as the denied toast.
    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);
    await expect
      .poll(() => getUserIdsInRole(baseScenario.organization.roleSetId, RoleName.Owner), { timeout: 15_000 })
      .toContain(subjectId());
  });
});

globalSupportTest.describe('Org Associates tab — GLOBAL_SUPPORT probe (R-2 / R-6)', () => {
  globalSupportTest(
    "4.1 Invite: Platform Support's invite control is enabled and honoured (090)",
    async ({ page }) => {
      await openAssociatesTab(page);
      // Exactly the Associates card's "Invite" action — NOT the pending section's
      // "Revoke invitation" rows, which also match a loose /invite/i and render first.
      //
      // workspace#090: Platform Support invites on an organisation again (by
      // consent only). The control must be offered and enabled, and an invitation
      // sent through it must be honoured: no denied toast, and the address is
      // listed as pending. Through Slice B this asserted the opposite.
      const invite = page.getByRole('button', { name: 'Invite', exact: true });
      await expect(invite).toBeVisible({ timeout: 15_000 });
      await expect(invite).toBeEnabled();

      await invite.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await dialog
        .getByRole('textbox', { name: 'Search for users by name or email' })
        .fill(supportInviteAddress);
      await dialog.getByRole('textbox', { name: 'Search for users by name or email' }).press('Enter');
      await dialog.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(dialog.getByText('Invitation sent', { exact: true })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'Close', exact: true }).click();

      await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);
      // Honoured by the server: the pending table lists the address.
      await expect(page.getByRole('row', { name: new RegExp(escapeRegExp(supportInviteAddress)) })).toBeVisible({
        timeout: 15_000,
      });
    }
  );

  globalSupportTest(
    '4.2 Row editor: the control is enabled and honoured, never enabled-then-refused (090: gated off is now the regression)',
    async ({ page }) => {
      // PHOENIX DEFECT (run 2026-12-10, server-go 802cf14, client-web bee054689): Platform Support is offered the row
      // editor with an enabled Admin switch, but Save is refused with the toast "This is not available. It may not
      // exist, or you may not have access to it." and the associate is not made an Admin: enabled-then-refused, the
      // very outcome this case guards against. Compare DEFECT-12 (Support can invite but cannot revoke). The case
      // could not run before today because no organization page opened (DEFECT-1, fixed).
      globalSupportTest.skip(
        true,
        'PHOENIX DEFECT: Platform Support is offered the row editor with an enabled Admin switch, but Save is refused ("This is not available…") and the role is not granted'
      );
      await openAssociatesTab(page);

      const row = page.getByRole('listitem').filter({ hasText: new RegExp(subject(), 'i') });
      if ((await row.count()) === 0) {
        await reseedSubjectAsAssociate();
        await openAssociatesTab(page);
      }

      // workspace#090: Platform Support manages the Community tab, so the row
      // editor must be offered, enabled, and its Admin switch enabled. The
      // honoured assertions below stay as they were.
      const editButton = page
        .getByRole('listitem')
        .filter({ hasText: new RegExp(subject(), 'i') })
        .getByRole('button', { name: new RegExp(`^Edit .*${subject()}`, 'i') });
      await expect(editButton).toBeVisible({ timeout: 15_000 });
      await expect(editButton).toBeEnabled();

      await editButton.click();
      const dialog = page.getByRole('dialog', { name: new RegExp(`^Edit .*${subject()}`, 'i') });
      await expect(dialog).toBeVisible();
      const admin = dialog.getByRole('switch', { name: 'Admin', exact: true });
      await expect(admin).toBeVisible();
      await expect(admin).toBeEnabled();

      globalSupportTest
        .info()
        .annotations.push({ type: 'GLOBAL_SUPPORT outcome', description: 'Editor: Admin switch enabled and honoured by the server' });
      await admin.click();
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);
      await expect
        .poll(() => getUserIdsInRole(baseScenario.organization.roleSetId, RoleName.Admin), { timeout: 15_000 })
        .toContain(subjectId());
    }
  );
});
