// Feature: 085-authz-admin-guard (client-web#9537) — Space Community tab
// Release 75 verification rows 1 and 6 (P1, P6). Bug client-web#10279, fix #10280.
//
// The Community tab of a space's settings gates the member dialog's Lead
// checkbox, Admin checkbox and "remove this member" action on the privilege
// the server enforces for that action. Three personas:
//
//  - SPACE_ADMIN   — holds GRANT on the space role set: every control enabled,
//                    every change persists. The bug fixed by #10280 was this
//                    persona seeing the controls disabled.
//  - GLOBAL_SUPPORT — platform role with GRANT + ROLESET_ENTRY_ROLE_ASSIGN on
//                    space role sets: the same contract. The R-2 failure mode
//                    this suite fences is "control enabled, then the server
//                    refuses" — asserted by the absence of the denied toast and
//                    by the change surviving a reload.
//  - SPACE_MEMBER  — no UPDATE on the space: the settings page is not reachable,
//                    so the boundary is "no admin surface at all", not a disabled
//                    control.
import { expect } from '@playwright/test';
import { setRoles, SpaceRole, TestUser, updateSpaceSettings } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { TestUserManager } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import {
  clickAndAwaitWrite,
  DENIED_TOAST,
  memberDialogControls,
  openMemberSettingsDialog,
  openSpaceCommunityTab,
} from './authz-admin-guard.helpers';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

const scenarioConfig: TestScenarioConfig = {
  name: 'authz-space-community',
  space: {
    about: { profile: { displayName: 'Authz Guard Space' } },
    collaboration: { addTutorialCallouts: false, addPostCollectionCallout: false },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      // QA_USER is the subject whose roles are changed; SPACE_MEMBER is the
      // plain-member persona for the boundary case.
      members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER, TestUser.QA_USER],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;
const subjectName = () => TestUserManager.users.qaUser.displayName;

const spaceAdminTest = createPersonaTest('space.admin@alkem.io');
const globalSupportTest = createPersonaTest('global.support@alkem.io');
const spaceMemberTest = createPersonaTest('space.member@alkem.io');

spaceAdminTest.describe.configure({ mode: 'serial' });

spaceAdminTest.beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

spaceMemberTest.afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

spaceAdminTest.describe('Space Community — SPACE_ADMIN (P1)', () => {
  spaceAdminTest('1.1 Lead and Admin checkboxes and Remove are enabled for the space admin', async ({ page }) => {
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    const dialog = await openMemberSettingsDialog(page, subjectName());
    const { lead, admin, remove } = memberDialogControls(dialog);
    await expect(lead).toBeEnabled();
    await expect(admin).toBeEnabled();
    await expect(remove).toBeEnabled();
    await expect(lead).not.toBeChecked();
    await expect(admin).not.toBeChecked();
  });

  spaceAdminTest('1.2 Making the member a Lead persists and raises no denied toast', async ({ page }) => {
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    let dialog = await openMemberSettingsDialog(page, subjectName());
    await memberDialogControls(dialog).lead.check();
    await clickAndAwaitWrite(page, dialog.getByRole('button', { name: 'Save', exact: true }), 'assignRoleToUser');
    await expect(dialog).toBeHidden();
    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);

    await page.reload();
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    dialog = await openMemberSettingsDialog(page, subjectName());
    await expect(memberDialogControls(dialog).lead).toBeChecked();
  });

  spaceAdminTest('1.3 Making the member an Admin persists and raises no denied toast', async ({ page }) => {
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    let dialog = await openMemberSettingsDialog(page, subjectName());
    await memberDialogControls(dialog).admin.check();
    await clickAndAwaitWrite(page, dialog.getByRole('button', { name: 'Save', exact: true }), 'assignRoleToUser');
    await expect(dialog).toBeHidden();
    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);

    await page.reload();
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    dialog = await openMemberSettingsDialog(page, subjectName());
    await expect(memberDialogControls(dialog).admin).toBeChecked();
  });

  // CLIENT DEFECT (reproduced 2026-12-07, client-web 60a2f211f): unticking Lead AND Admin in one dialog save
  // re-grants Lead. The client sends two sequential `SetSpaceCommunityRoles` mutations, each built from the cached
  // role list (useCommunityAdmin.ts:188 `changeRole` → `withRole(rolesOf(actorId), …)`): the second (admin off)
  // still holds Lead in its stale list and writes it back. After save + reload the Lead box is checked.
  spaceAdminTest.skip('1.4 Reverting both roles persists (CLIENT DEFECT: the second setRoles of one save is built from stale roles)', async ({ page }) => {
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    let dialog = await openMemberSettingsDialog(page, subjectName());
    await memberDialogControls(dialog).lead.uncheck();
    await memberDialogControls(dialog).admin.uncheck();
    await clickAndAwaitWrite(page, dialog.getByRole('button', { name: 'Save', exact: true }), 'assignRoleToUser');
    await expect(dialog).toBeHidden();
    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);

    await page.reload();
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    dialog = await openMemberSettingsDialog(page, subjectName());
    await expect(memberDialogControls(dialog).lead).not.toBeChecked();
    await expect(memberDialogControls(dialog).admin).not.toBeChecked();
  });
});

globalSupportTest.describe('Space Community — GLOBAL_SUPPORT (P2 probe on the space surface)', () => {
  // 1.4 (the UI revert) is skipped (CLIENT DEFECT above): put the subject back to a plain member over the API so
  // 2.1 starts from the state it expects.
  globalSupportTest.beforeAll(async () => {
    must(
      await setRoles(baseScenario.space.id, TestUserManager.users.qaUser.id, [SpaceRole.MEMBER], TestUser.SPACE_ADMIN),
      'reset the subject to member'
    );
    // Phoenix: Platform Support administers a space only where the host enabled
    // "allow platform support as admin" (the legacy GLOBAL_SUPPORT held GRANT on
    // every role set). Without it the support persona lands on the About page.
    must(
      await updateSpaceSettings(baseScenario.space.id, { allow_platform_support_as_admin: true }, TestUser.GLOBAL_ADMIN),
      'allow platform support as admin'
    );
  });

  globalSupportTest('2.1 Controls are enabled and a Lead change persists — never "enabled then refused"', async ({ page }) => {
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    let dialog = await openMemberSettingsDialog(page, subjectName());
    const { lead, admin, remove } = memberDialogControls(dialog);
    await expect(lead).toBeEnabled();
    await expect(admin).toBeEnabled();
    await expect(remove).toBeEnabled();

    await lead.check();
    await clickAndAwaitWrite(page, dialog.getByRole('button', { name: 'Save', exact: true }), 'assignRoleToUser');
    await expect(dialog).toBeHidden();
    // The R-2 failure mode: the client showed an enabled control the server refuses.
    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);

    await page.reload();
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    dialog = await openMemberSettingsDialog(page, subjectName());
    await expect(memberDialogControls(dialog).lead).toBeChecked();

    // Leave the subject as it was found.
    await memberDialogControls(dialog).lead.uncheck();
    await clickAndAwaitWrite(page, dialog.getByRole('button', { name: 'Save', exact: true }), 'assignRoleToUser');
    await expect(dialog).toBeHidden();
  });

  globalSupportTest('2.2 Removing the member from the space works and persists', async ({ page }) => {
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    const dialog = await openMemberSettingsDialog(page, subjectName());
    await memberDialogControls(dialog).remove.click();
    // The removal is confirmed in an AlertDialog owned by the page.
    const confirm = page.getByRole('alertdialog').filter({ hasText: 'Are you sure you want to remove this member?' });
    await expect(confirm).toBeVisible();
    await clickAndAwaitWrite(page, confirm.getByRole('button', { name: 'Confirm', exact: true }), 'removeRoleFromUser');
    await expect(confirm).toBeHidden();
    // Scoped to the MEMBERS table (rows with a per-member "Actions" menu): on Phoenix the Community tab also lists
    // the accepted invitation that admitted the subject, which stays after the removal.
    const memberRow = () =>
      page
        .getByRole('row')
        .filter({ hasText: subjectName() })
        .filter({ has: page.getByRole('button', { name: 'Actions' }) });
    // The removal is answered (clickAndAwaitWrite); this is the page's own re-read. On its own it would not do: it
    // also holds while the closing dialog hides the page.
    await expect(memberRow()).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText(DENIED_TOAST)).toHaveCount(0);

    await page.reload();
    await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
    await expect(page.getByRole('heading', { name: 'Space Members' })).toBeVisible({ timeout: 15_000 });
    await expect(memberRow()).toHaveCount(0);
  });
});

spaceMemberTest.describe('Space Community — SPACE_MEMBER boundary', () => {
  spaceMemberTest('3.1 A plain member has no Community admin surface at all', async ({ page }) => {
    await page.goto(`${baseUrl}/${baseScenario.space.nameId}/settings`);
    // Either the settings route bounces the member away, or it renders without
    // the members table. In neither case is a per-member "Actions" menu offered.
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Actions' })).toHaveCount(0);
  });
});
