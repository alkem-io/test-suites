// spec: client-web/src/functional-e2e/contributors-crud/contributors-crud-test-plan.md
// Story: alkem-io/alkemio#1699 (QA P1: Contributors - CRUD Full), section "Organization".
//
// The platform admin creates and deletes an organisation in Administration
// (2.1). Every later change is made on the organisation's own settings tabs
// (`/organization/<handle>/settings/*`), which the Phoenix client cannot open
// today: 2.2 – 2.6 stay skipped on DEFECT-1 (see below).
//
// Phoenix (78226a9) serves what these walks need: `createOrganization`,
// organisation roles through invite + accept and `setRoles`, organisation
// settings, and deletion by parking (`parkActor`, SCRUB). What blocks 2.2 – 2.6
// is the client page, not the data: every `/organization/<handle>` page and
// settings tab shows the error page because the client's
// NativeOrganizationProfile query selects `can { invite }`, which Phoenix
// answers UNAVAILABLE for an organisation (the whole `node` is refused).
// Probed on the local stack 2026-12-07, client 60a2f211f: Profile, Account,
// Associates and Settings all land on "Oops! Looks like something went wrong:
// unavailable". The pre-port bodies of 2.2 – 2.6 are in git history
// (git show d0a79b7:client-web/src/functional-e2e/contributors-crud/organization-crud.spec.ts);
// port them (seedOrganization + associateUser from contributors-crud.helpers,
// helpers/organization.helper for roles) once the organisation pages render.

import { test, expect } from '@playwright/test';
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import {
  expectMutationAnswered,
  openPersonaPage,
} from '../helpers/space-access.helper';
import {
  adminOrganizationRow,
  baseUrl,
  deleteOrganizationIfPresent,
  deleteOrganizationInAdmin,
  organizationIdByNameId,
  runId,
} from './contributors-crud.helpers';

const RUN = runId();

const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

test.beforeAll(async () => {
  // The persona records (id, handle, displayName) are filled per worker on provisioning.
  await TestUserManager.ensure([TestUser.GLOBAL_ADMIN]);
});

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

      // Phoenix deletes an organisation by parking it (parkActor, SCRUB): the
      // row leaves the list and the organisation's URL no longer resolves.
      await deleteOrganizationInAdmin(page, name);
      await expect.poll(() => organizationIdByNameId(nameId)).toBeNull();
    } finally {
      await admin.close();
      await deleteOrganizationIfPresent(nameId);
    }
  });

  // 2.2 – 2.6 each open a settings tab of the organisation (Profile, Account,
  // Associates, Associates, Settings) and 2.2 also its public page as two
  // visitors: all of them are the error page today (file header).
  test.skip(`2.2 the organisation admin updates the profile; it survives a reload and is what anonymous and signed-in visitors see (${NOT_PORTED})`, async () => {});
  test.skip(`2.3 the Account tab shows each resource block with used / available counts from the licence plan (${NOT_PORTED})`, async () => {});
  test.skip(`2.4 the organisation admin removes an associate on the Associates tab, and the role is gone (${NOT_PORTED})`, async () => {});
  test.skip(`2.5 the organisation admin grants and then revokes Admin for an associate on the Associates tab (the retired Authorization tab) (${NOT_PORTED})`, async () => {});
  test.skip(`2.6 the organisation admin turns off applications on the Settings tab; it is saved and survives a reload (${NOT_PORTED})`, async () => {});
});
