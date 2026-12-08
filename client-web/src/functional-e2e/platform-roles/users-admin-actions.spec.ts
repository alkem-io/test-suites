// workspace#027 — platform role redesign. Manual checklist C6 (can), automated:
// Platform Users Admin changes a user's login email and deletes a user from
// Administration → Users. Both act on a DISPOSABLE user registered for this
// file; nothing else is touched. (Viewing / revoking another user's MCP API
// keys is API-only by design — no admin UI exists for it.)
import { expect, test as base, type Page } from '@playwright/test';
import { deleteIdentity, registerTestUser, TestUserManager, type TestUserAccount } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { platformRoleEmail, seedPlatformRoleUsers } from './platform-role-users.helper';

// CLIENT DEFECT (DEFECT-3), reproduced 2026-12-07 (client 60a2f211f, Phoenix 78226a9): Administration → Users is
// empty for a Platform Users Admin. The page's `NativeAdminUsers` query selects `account { planAssignments { … } }`
// for every user (the licence column), which Phoenix refuses for a viewer without licence privileges:
//   {"errors":[{"message":"forbidden","path":["actors","edges",0,"node","account","planAssignments"],
//               "extensions":{"code":"FORBIDDEN"}}, … one per row]}
// The client then drops the whole list and shows "This action is not available yet." / "Showing 0 of 0", so neither
// "Change email" nor "Delete" can be reached. The same query without `planAssignments` answers all 264 users for the
// same viewer, and the page lists them for the platform admin (who also holds license-manager). Both actions exist
// natively now (`NativeAdminChangeEmail` → adminChangeEmail, `NativeAdminParkUser` → parkActor(SCRUB)), and the
// operation names below are already the native ones, so the walk can be switched on as soon as the list renders.
base.skip(true, 'CLIENT DEFECT (DEFECT-3): Administration → Users lists nothing for a Platform Users Admin — NativeAdminUsers selects account.planAssignments, Phoenix answers FORBIDDEN per row and the client shows "This action is not available yet."');

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
const victim = `pr-usersadmin-${Math.random().toString(36).slice(2, 7)}`;
const victimEmail = `${victim}@alkem.io`;
const newEmail = `${victim}-renamed@alkem.io`;

let victimAccount: TestUserAccount | undefined;
base.beforeAll(async () => {
  base.setTimeout(120_000);
  await TestUserManager.ensure();
  await seedPlatformRoleUsers();
  victimAccount = await registerTestUser({ email: victimEmail });
});

// PHOENIX GAP: no user deletion — only the victim's Kratos identity is removed; the Alkemio user stays.
base.afterAll(async () => {
  if (victimAccount) await deleteIdentity(victimAccount.identityId).catch(() => undefined);
});

const search = async (page: Page, term: string) => {
  const box = page.getByRole('main').getByRole('searchbox').or(page.getByRole('main').getByRole('textbox')).first();
  await box.fill(term);
  return page.getByRole('row').filter({ hasText: term });
};

const asUsersAdmin = createPersonaTest(platformRoleEmail('PLATFORM_USERS_ADMIN'));
asUsersAdmin.describe('PLATFORM_USERS_ADMIN on Administration → Users', () => {
  asUsersAdmin.describe.configure({ mode: 'serial' });

  asUsersAdmin('changes a login email, with reason and approver; the list shows the new address', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/users`);
    const row = await search(page, victim);
    await expect(row.first()).toBeVisible({ timeout: 20_000 });
    await row.first().getByRole('button', { name: 'Change email' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change login email' });
    await dialog.getByRole('textbox', { name: 'New login email', exact: true }).fill(newEmail);
    await dialog.getByRole('textbox', { name: 'Confirm new login email' }).fill(newEmail);
    await dialog.getByRole('textbox', { name: 'Reason for change' }).fill('027 acceptance check');
    await dialog.getByRole('textbox', { name: 'Approved by' }).fill('QA lead');
    await dialog.getByRole('textbox', { name: "Approver's role", exact: true }).fill('QA');
    const done = page.waitForResponse(
      r => r.url().includes('/graphql') && r.request().postDataJSON()?.operationName === 'NativeAdminChangeEmail'
    );
    await dialog.getByRole('button', { name: 'Change email' }).click();
    expect((await (await done).json()).errors).toBeUndefined();
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    await page.reload();
    await expect((await search(page, victim)).first()).toContainText(newEmail, { timeout: 20_000 });
  });

  asUsersAdmin('deletes the user; the list drops the row without a reload', async ({ page }) => {
    // E26 (stale list after delete) is fixed on develop: the list refetches.

    await page.goto(`${baseUrl}/admin/users`);
    const row = await search(page, victim);
    await expect(row.first()).toBeVisible({ timeout: 20_000 });
    await row.first().getByRole('button', { name: 'Delete' }).click();
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
    const done = page.waitForResponse(
      r => r.url().includes('/graphql') && r.request().postDataJSON()?.operationName === 'NativeAdminParkUser'
    );
    await confirm.getByRole('button', { name: 'Delete' }).click();
    expect((await (await done).json()).errors).toBeUndefined();
    await expect(page.getByRole('main').getByRole('status')).toContainText(/Showing 0/, { timeout: 10_000 });
    await expect(row).toHaveCount(0);
  });

  asUsersAdmin('…and the user is really gone after a reload', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/users`);
    await search(page, victim);
    await expect(page.getByRole('main').getByRole('status')).toContainText(/Showing 0/, { timeout: 20_000 });
  });
});
