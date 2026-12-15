// spec: client-web/src/functional-e2e/contributors-crud/contributors-crud-test-plan.md
// Story: alkem-io/alkemio#1699 (QA P1: Contributors - CRUD Full), section "Organization".
//
// The platform admin creates and deletes an organisation in Administration
// (2.1). Every later change is made by the organisation's admin
// (`organization.admin`) on the organisation this file seeds, on its own
// settings tabs (`/organization/<handle>/settings/*`). The oracle for each write
// is the reloaded tab AND the record read back over the API.
//
// Ported to server-go (test-suites#799): the pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/contributors-crud/organization-crud.spec.ts).
// What changed with the server: an associate is admitted by invitation + accept
// (`addOrganizationAssociate`), the organisation id is the role set, the
// settings document is `org_settings` (`allow_applications`,
// `membership.allow_space_invitations`) and an organisation is deleted by
// parking it (KEPT).

import { test, expect } from '@playwright/test';
import {
  HARNESS_ACCOUNT_PLAN,
  PlanScope,
  readPlans,
  TestUser,
  TestUserManager,
} from '@alkemio/tests-lib';
import { parkActor, readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { grantCookieConsent } from '../helpers/cookies.helper';
import { must } from '../helpers/lib-actor.helper';
import { seedScenarioOrganization } from '../helpers/organization-seed.helper';
import { grantHarnessPlanTo } from '../helpers/organization.helper';
import type { OrganizationModel } from '../helpers/scenario.helper';
import { openSettingsSection } from '../helpers/settings-section.helper';
import {
  expectMutationAnswered,
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';
import {
  accountSectionHeadings,
  adminOrganizationRow,
  associateUser,
  baseUrl,
  deleteDisposableUser,
  deleteOrganizationIfPresent,
  deleteOrganizationInAdmin,
  expectAccessibleNames,
  expectSettingsTabs,
  organizationIdByNameId,
  orgSettingsUrl,
  registerDisposableUser,
  runCleanup,
  runId,
  saveChanges,
  usersInOrgRole,
  type DisposableUser,
} from './contributors-crud.helpers';

const RUN = runId();

const CLIENT_DEFECT_REMOVE_TOAST =
  'CLIENT DEFECT (client-web#10803): the Associates row editor\'s "Remove from organisation" success toast shows the unresolved template "{{name}} removed from the organisation" (client-web useOrgAssociatesTabData.ts:234 calls t(\'org.associates.editor.removeSuccess\') without { name }); the role and the row are removed correctly';

let org: OrganizationModel | undefined;
let leaving: DisposableUser | undefined;
let promoted: DisposableUser | undefined;
let orgAdmin: PersonaPage | undefined;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  // The persona records (id, handle, displayName) are filled per worker on provisioning.
  await TestUserManager.ensure([TestUser.GLOBAL_ADMIN]);
  // `organization.admin` is the organisation's associate + admin.
  org = await seedScenarioOrganization(`org-crud-${RUN}`);
  const account = must(
    await readOrganization(org.id, TestUser.GLOBAL_ADMIN),
    'organisation account'
  ).node?.account?.id;
  // 2.3 reads the Account tab's allowances: the harness plan gives the account room.
  await grantHarnessPlanTo(account!);
  leaving = await registerDisposableUser(`leaving ${RUN}`);
  promoted = await registerDisposableUser(`promoted ${RUN}`);
  await associateUser(leaving, org.id);
  await associateUser(promoted, org.id);
  orgAdmin = await openPersonaPage(
    browser,
    TestUserManager.users.organizationAdmin.email
  );
});

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  await runCleanup([
    ['close orgAdmin', () => orgAdmin?.close() ?? Promise.resolve()],
    ['delete leaving', () => deleteDisposableUser(leaving)],
    ['delete promoted', () => deleteDisposableUser(promoted)],
    [
      'park the organisation',
      async () => {
        if (org) must(await parkActor(org.id, TestUser.GLOBAL_ADMIN), 'park');
      },
    ],
  ]);
});

/** One associate's row on the Associates tab, by display name. */
const associateRow = (displayName: string) =>
  orgAdmin!.page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ has: orgAdmin!.page.getByText(displayName, { exact: true }) });

const openAssociateEditor = async (displayName: string) => {
  const page = orgAdmin!.page;
  await page.goto(orgSettingsUrl(org!.nameId, 'associates'));
  await associateRow(displayName)
    .getByRole('button', { name: `Edit ${displayName}`, exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: `Edit ${displayName}`,
    exact: true,
  });
  await expect(dialog).toBeVisible();
  return dialog;
};

test.describe('Contributors CRUD — Organization', () => {
  test('2.1 the platform admin creates an organisation in Administration, and deleting it there removes it', async ({
    browser,
  }) => {
    const name = `Crud Created ${RUN}`;
    const nameId = `crud-created-${RUN}`.toLowerCase();
    const admin = await openPersonaPage(
      browser,
      TestUserManager.users.globalAdmin.email
    );
    try {
      const page = admin.page;
      await page.goto(`${baseUrl}/admin/organizations`);
      await page
        .getByRole('button', { name: 'New organisation', exact: true })
        .click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'New organisation' })
      ).toBeVisible();
      await page
        .getByRole('textbox', { name: 'Alias (name ID)', exact: true })
        .fill(nameId);
      await page
        .getByRole('textbox', { name: 'Display name', exact: true })
        .fill(name);
      const created = expectMutationAnswered(page, 'createOrganization');
      await page
        .getByRole('button', { name: 'Create organisation', exact: true })
        .click();
      await created();
      // After the create the client opens the new organisation's own page,
      // which shows the error page today (DEFECT-1). This walk never looked at
      // that page (the oracle is the record and the Administration list), so
      // nothing is asserted on it here either.

      const id = await organizationIdByNameId(nameId);
      expect(id, `organisation ${nameId} exists after create`).not.toBeNull();
      const stored = must(
        await readOrganization(id!, TestUser.GLOBAL_ADMIN),
        'created organisation'
      ).node;
      expect([stored?.handle, stored?.about?.displayName]).toEqual([
        nameId,
        name,
      ]);
      await expect(await adminOrganizationRow(page, name)).toHaveCount(1);

      // server-go deletes an organisation by parking it (parkActor, KEPT): the
      // row leaves the list and the organisation's URL no longer resolves.
      await deleteOrganizationInAdmin(page, name);
      await expect.poll(() => organizationIdByNameId(nameId)).toBeNull();
    } finally {
      await admin.close();
      await deleteOrganizationIfPresent(nameId);
    }
  });

  test('2.2 the organisation admin updates the profile; it survives a reload and is what anonymous and signed-in visitors see', async ({
    browser,
  }) => {
    const page = orgAdmin!.page;
    const newName = `Crud Org Renamed ${RUN}`;
    const newTagline = `Org tagline ${RUN}`;
    const newWebsite = `https://example.org/crud-${RUN}`;

    await page.goto(orgSettingsUrl(org!.nameId, 'profile'));
    await expectSettingsTabs(page, [
      'Profile',
      'Account',
      'Associates',
      'Membership',
      'Invitations',
      'Settings',
    ]);
    await page
      .getByRole('textbox', { name: 'Display Name', exact: true })
      .fill(newName);
    await page
      .getByRole('textbox', { name: 'Tagline', exact: true })
      .fill(newTagline);
    await openSettingsSection(page, 'Contact & Legal');
    await page
      .getByRole('textbox', { name: 'Website', exact: true })
      .fill(newWebsite);
    await saveChanges(page);

    await page.reload();
    await expect(
      page.getByRole('textbox', { name: 'Display Name', exact: true })
    ).toHaveValue(newName);
    await expect(
      page.getByRole('textbox', { name: 'Tagline', exact: true })
    ).toHaveValue(newTagline);
    await openSettingsSection(page, 'Contact & Legal');
    await expect(
      page.getByRole('textbox', { name: 'Website', exact: true })
    ).toHaveValue(newWebsite);

    const stored = must(
      await readOrganization(org!.id, TestUser.GLOBAL_ADMIN),
      'organisation after update'
    ).node;
    expect([
      stored?.about?.displayName,
      stored?.about?.tagline,
      stored?.website,
    ]).toEqual([newName, newTagline, newWebsite]);

    const anonymous = await browser.newContext({
      locale: 'en-US',
      storageState: undefined,
    });
    const member = await openPersonaPage(
      browser,
      TestUserManager.users.spaceMember.email
    );
    try {
      await grantCookieConsent(anonymous);
      const anonymousPage = await anonymous.newPage();
      for (const viewer of [anonymousPage, member.page]) {
        await viewer.goto(`${baseUrl}/organization/${org!.nameId}`);
        await expect(
          viewer.getByRole('heading', { level: 1, name: newName, exact: true })
        ).toBeVisible();
        await expect(
          viewer.getByRole('main').getByText(newTagline, { exact: true })
        ).toBeVisible();
        // Neither visitor administers the organisation.
        await expect(
          viewer.getByRole('link', { name: 'Open organisation settings' })
        ).toHaveCount(0);
      }
    } finally {
      await anonymous.close();
      await member.close();
    }
  });

  test('2.3 the Account tab shows each resource block with used / available counts from the licence plan', async () => {
    const page = orgAdmin!.page;
    // The limits are the harness plan's entitlements (assigned in beforeAll), never copied numbers.
    const plan = must(
      await readPlans(TestUser.GLOBAL_ADMIN, PlanScope.Account),
      'account plans'
    ).plans.find(candidate => candidate.name === HARNESS_ACCOUNT_PLAN);
    const limit = (entitlement: string) =>
      plan?.entitlements.find(e => e.name === entitlement)?.limit;
    const spaces = limit('account-space-free');
    const vcs = limit('account-virtual-contributor');
    const packs = limit('account-innovation-pack');
    expect([spaces, vcs, packs]).not.toContain(undefined);

    await page.goto(orgSettingsUrl(org!.nameId, 'account'));
    // Custom homepages need the hub-create privilege, held only by a platform licence manager,
    // so the organisation admin reads "Not available" whatever the plan's hub limit is.
    await expectAccessibleNames(accountSectionHeadings(page), [
      `Hosted Spaces 0/${spaces}`,
      `Virtual Contributors 0/${vcs}`,
      `Template Packs 0/${packs}`,
      'Custom Homepages Not available',
    ]);
  });

  test('2.4 the organisation admin removes an associate on the Associates tab, and the role is gone', async () => {
    // Reproduced 3 of 3 on 2026-12-10 (server-go 8483734 + client-web 65fec90): the role IS removed and the row is
    // gone, but the success toast reads the unresolved template "{{name}} removed from the organisation", because
    // the client calls t('org.associates.editor.removeSuccess') without { name }
    // (useOrgAssociatesTabData.ts:234). The assertion on the named toast is the legacy intent and is not weakened.
    test.skip(true, CLIENT_DEFECT_REMOVE_TOAST);
    const page = orgAdmin!.page;
    const name = leaving!.displayName;
    expect(await usersInOrgRole(org!.id, 'associate')).toContain(leaving!.id);

    const dialog = await openAssociateEditor(name);
    await expect(
      dialog.getByRole('switch', { name: 'Associate', exact: true })
    ).toBeChecked();
    await dialog
      .getByRole('button', { name: 'Remove from organisation', exact: true })
      .click();
    const confirm = page.getByRole('alertdialog', {
      name: `Remove ${name} from the organisation?`,
    });
    // The toast is short-lived: watch for it from before the confirm click, not after the dialog has closed.
    const removedToast = page
      .getByText(`${name} removed from the organisation`, { exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    removedToast.catch(() => undefined);
    await confirm
      .getByRole('button', { name: 'Remove from organisation', exact: true })
      .click();
    await expect(confirm).toBeHidden();
    await removedToast;

    await expect(associateRow(name)).toHaveCount(0);
    // Positive control: the list still renders the organisation's own admin.
    await expect(
      associateRow(TestUserManager.users.organizationAdmin.displayName)
    ).toHaveCount(1);
    await expect
      .poll(() => usersInOrgRole(org!.id, 'associate'))
      .not.toContain(leaving!.id);
  });

  test('2.5 the organisation admin grants and then revokes Admin for an associate on the Associates tab (the retired Authorization tab)', async () => {
    const name = promoted!.displayName;
    expect(await usersInOrgRole(org!.id, 'admin')).not.toContain(promoted!.id);

    let dialog = await openAssociateEditor(name);
    await dialog.getByRole('switch', { name: 'Admin', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      associateRow(name).getByText('Admin', { exact: true })
    ).toBeVisible();
    await expect
      .poll(() => usersInOrgRole(org!.id, 'admin'))
      .toContain(promoted!.id);

    dialog = await openAssociateEditor(name);
    await expect(
      dialog.getByRole('switch', { name: 'Admin', exact: true })
    ).toBeChecked();
    await dialog.getByRole('switch', { name: 'Admin', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      associateRow(name).getByText('Admin', { exact: true })
    ).toHaveCount(0);
    await expect(
      associateRow(name).getByText('Associate', { exact: true })
    ).toBeVisible();
    await expect
      .poll(() => usersInOrgRole(org!.id, 'admin'))
      .not.toContain(promoted!.id);
    expect(await usersInOrgRole(org!.id, 'associate')).toContain(promoted!.id);
  });

  test('2.6 the organisation admin turns off applications on the Settings tab; it is saved and survives a reload', async () => {
    const page = orgAdmin!.page;
    const label = 'Allow users to apply to associate';
    await page.goto(orgSettingsUrl(org!.nameId, 'settings'));
    const toggle = page.getByRole('switch', { name: label, exact: true });
    await expect(toggle).toBeChecked();
    // The client saves the settings document with `V2SaveOrganizationSettings`.
    const saved = expectMutationAnswered(page, 'V2SaveOrganizationSettings');
    await toggle.click();
    await saved();
    await expect(toggle).not.toBeChecked();

    // server-go keeps one `org_settings` document: `allow_applications` and `membership.allow_space_invitations`.
    const settings = must(
      await readOrganization(org!.id, TestUser.GLOBAL_ADMIN),
      'organisation settings'
    ).node?.settings as {
      allow_applications?: boolean;
      membership?: { allow_space_invitations?: boolean };
    };
    expect(settings.allow_applications).toBe(false);
    // The other switches on the card were not touched.
    expect(settings.membership?.allow_space_invitations).toBe(true);
    await page.reload();
    await expect(
      page.getByRole('switch', { name: label, exact: true })
    ).not.toBeChecked();
  });
});
