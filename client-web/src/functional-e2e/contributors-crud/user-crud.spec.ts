// spec: client-web/src/functional-e2e/contributors-crud/contributors-crud-test-plan.md
// Story: alkem-io/alkemio#1699 (QA P1: Contributors - CRUD Full), section "User".
//
// Every edit is made on a disposable user registered in beforeAll; the
// harness personas are only signed in to look. The oracle for each write is
// the reloaded tab AND the record read back over the API.

import { test, expect } from '@playwright/test';
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import {
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';
import { UserProfileSettingsPage } from '../user-profile/user-profile-settings.page';
import {
  accountSection,
  accountSectionHeadings,
  associateUser,
  baseUrl,
  deleteDisposableUser,
  deleteOrganizationIfPresent,
  deleteOrganizationInAdmin,
  expectAccessibleNames,
  expectSettingsTabs,
  organizationIdByNameId,
  readUserRecord,
  registerDisposableUser,
  runCleanup,
  runId,
  seedOrganization,
  userSettingsUrl,
  type DisposableUser,
  type TestOrganization,
} from './contributors-crud.helpers';

const RUN = runId();

/** The user settings shell, as every signed-in user sees their own. */
const USER_SETTINGS_TABS = [
  'Profile',
  'Account',
  'Membership',
  'Organisations',
  'Notifications',
  'Settings',
  'Security',
];

let organization: TestOrganization | undefined;
let user: DisposableUser | undefined;
let self: PersonaPage | undefined;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  // The persona records (id, handle, displayName) are filled per worker on provisioning.
  await TestUserManager.ensure([
    TestUser.GLOBAL_ADMIN,
    TestUser.SPACE_ADMIN,
    TestUser.ORGANIZATION_ADMIN,
    TestUser.GLOBAL_BETA_TESTER,
    TestUser.SPACE_MEMBER,
  ]);
  // A run-owned organisation the user is an Associate of (1.4, 1.7). On
  // Phoenix the platform admin creates it and invites the user, who accepts.
  organization = await seedOrganization(`Crud User Org ${RUN}`);
  user = await registerDisposableUser(`user ${RUN}`);
  await associateUser(user, organization.id);
  self = await openPersonaPage(browser, user.email);
});

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  await runCleanup([
    ['close self', () => self?.close() ?? Promise.resolve()],
    ['delete user', () => deleteDisposableUser(user)],
    ['delete organisation', () => deleteOrganizationIfPresent(organization?.nameID)],
  ]);
});

const myOrganisations = () =>
  self!.page.getByRole('main').getByRole('list').getByRole('listitem');

test.describe('Contributors CRUD — User', () => {
  test('1.2 a profile update is saved, survives a reload, and is what another signed-in user sees', async ({
    browser,
  }) => {
    const page = self!.page;
    const newName = `Crud Renamed ${RUN}`;
    const newTagline = `Tagline ${RUN}`;

    const profile = new UserProfileSettingsPage(page);
    await profile.goto(user!.nameId);
    await profile.fillField('Display Name', newName);
    await profile.openSection('About You');
    // The phoenix client labels the tagline field "Headline"; it is stored as
    // the user's `about.tagline`.
    await profile.fillField('Headline', newTagline);
    await profile.saveChanges();

    await profile.reload();
    await expect(profile.field('Display Name')).toHaveValue(newName);
    await profile.openSection('About You');
    await expect(profile.field('Headline')).toHaveValue(newTagline);

    const stored = (await readUserRecord(user!.id)).about;
    expect([stored.displayName, stored.tagline]).toEqual([newName, newTagline]);

    const viewer = await openPersonaPage(
      browser,
      TestUserManager.users.spaceMember.email
    );
    try {
      await viewer.page.goto(`${baseUrl}/user/${user!.nameId}`);
      await expect(
        viewer.page.getByRole('heading', {
          level: 1,
          name: newName,
          exact: true,
        })
      ).toBeVisible();
      await expect(
        viewer.page.getByRole('main').getByText(newTagline, { exact: true })
      ).toBeVisible();
      // The viewer is not the owner: no settings entry on someone else's profile.
      await expect(
        viewer.page.getByRole('link', { name: 'Open user settings' })
      ).toHaveCount(0);
    } finally {
      await viewer.close();
    }
  });

  test('1.3 the Account tab shows each resource block with used / available counts for an unlicensed user', async () => {
    const page = self!.page;
    await page.goto(userSettingsUrl(user!.nameId, 'account'));
    // An account without a plan reads 0/0 for hosted spaces, virtual
    // contributors and template packs (phoenix client 7a3ff3eca, as legacy).
    await expect(
      accountSection(page, 'Hosted Spaces 0/0')
    ).toBeVisible();
    await expect(
      accountSection(page, 'Virtual Contributors 0/0')
    ).toBeVisible();
    await expect(
      accountSection(page, 'Template Packs 0/0')
    ).toBeVisible();
    // Custom homepages need CREATE_INNOVATION_HUB, which only a platform
    // licence manager holds: an account owner reads "Not available".
    await expect(
      accountSection(page, 'Custom Homepages Not available')
    ).toBeVisible();
    await expectAccessibleNames(accountSectionHeadings(page), [
      'Hosted Spaces 0/0',
      'Virtual Contributors 0/0',
      'Template Packs 0/0',
      'Custom Homepages Not available',
      'Danger Zone',
    ]);
  });

  test('1.4 the Organisations tab lists exactly the organisation the user is associated with, with the Associate role and a link to it', async () => {
    const page = self!.page;
    await page.goto(userSettingsUrl(user!.nameId, 'organizations'));
    await expect(
      page.getByText('Showing 1 of 1 organisations', { exact: true })
    ).toBeVisible();
    const row = myOrganisations();
    await expect(row).toHaveCount(1);
    // Phoenix serves the organisation's url relative (`/organization/<handle>`),
    // so the link's resolved target is compared, not the attribute text.
    await expect(
      row.getByRole('link', {
        name: organization!.displayName,
        exact: true,
      })
    ).toHaveJSProperty(
      'href',
      `${baseUrl}/organization/${organization!.nameID}`
    );
    await expect(row.getByText('Associate', { exact: true })).toBeVisible();
  });

  test('1.5 toggling a notification channel saves it, and it survives a reload', async () => {
    const page = self!.page;
    const label =
      'Toggle Email notification for: Receive a notification when a Post is published in a community I am a member of';
    const postPublishedEmail = async () =>
      (await readUserRecord(user!.id)).notificationPrefs.post_published
        ?.email ?? false;
    const before = await postPublishedEmail();

    await page.goto(userSettingsUrl(user!.nameId, 'notifications'));
    await page
      .getByRole('heading', { level: 3, name: /^Space Notifications/ })
      .getByRole('button')
      .click();
    const toggle = page.getByRole('switch', { name: label, exact: true });
    await expect(toggle).toBeChecked({ checked: before });
    await toggle.click();
    await expect(toggle).toBeChecked({ checked: !before });

    await expect
      .poll(postPublishedEmail)
      .toBe(!before);
    await page.reload();
    await page
      .getByRole('heading', { level: 3, name: /^Space Notifications/ })
      .getByRole('button')
      .click();
    await expect(
      page.getByRole('switch', { name: label, exact: true })
    ).toBeChecked({
      checked: !before,
    });
  });

  test('1.6 turning off direct messages on the Settings tab saves it, and it survives a reload', async () => {
    const page = self!.page;
    const label = 'Allow other users to send me direct messages';
    await page.goto(userSettingsUrl(user!.nameId, 'settings'));
    const toggle = page.getByRole('switch', { name: label, exact: true });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();

    // Phoenix stores it as `settings.user_contact` ('any_registered' by default).
    await expect
      .poll(async () => (await readUserRecord(user!.id)).settings.user_contact)
      .not.toBe('any_registered');
    await page.reload();
    await expect(
      page.getByRole('switch', { name: label, exact: true })
    ).not.toBeChecked();
  });

  test('1.7 once the platform admin deletes an organisation, its former associate no longer lists it', async ({
    browser,
  }) => {
    const name = `Crud Doomed ${RUN}`;
    const created = await seedOrganization(name);
    const nameId = created.nameID;
    try {
      await associateUser(user!, created.id);

      // Positive control: both organisations are listed before the delete.
      const page = self!.page;
      await page.goto(userSettingsUrl(user!.nameId, 'organizations'));
      await expect(
        page.getByText('Showing 2 of 2 organisations', { exact: true })
      ).toBeVisible();
      await expect(
        myOrganisations().getByRole('link', { name, exact: true })
      ).toBeVisible();

      // Gone, by three reads: the platform admin reads the organisation now,
      // its Organisations list drops the row (`deleteOrganizationInAdmin`),
      // and the same read then finds nothing. On Phoenix the admin's Delete
      // parks the organisation (parkActor, SCRUB), after which its URL no
      // longer resolves.
      expect(
        (await organizationIdByNameId(nameId)) === created.id,
        'the organisation reads back before the delete'
      ).toBe(true);
      const admin = await openPersonaPage(
        browser,
        TestUserManager.users.globalAdmin.email
      );
      try {
        await deleteOrganizationInAdmin(admin.page, name);
      } finally {
        await admin.close();
      }
      await expect.poll(() => organizationIdByNameId(nameId)).toBeNull();

      await page.reload();
      await expect(
        page.getByText('Showing 1 of 1 organisations', { exact: true })
      ).toBeVisible();
      await expect(
        myOrganisations().getByRole('link', { name, exact: true })
      ).toHaveCount(0);
      await expect(
        myOrganisations().getByRole('link', {
          name: organization!.displayName,
          exact: true,
        })
      ).toBeVisible();
    } finally {
      await deleteOrganizationIfPresent(nameId);
    }
  });

  const roles = [
    ['Space Admin', () => TestUserManager.users.spaceAdmin],
    ['Org Admin', () => TestUserManager.users.organizationAdmin],
    ['Beta Tester', () => TestUserManager.users.betaTester],
    ['Space Member', () => TestUserManager.users.spaceMember],
  ] as const;

  for (const [role, persona] of roles) {
    test(`1.8 ${role}: their own settings open on an editable Profile tab carrying their name, behind the full tab strip`, async ({
      browser,
    }) => {
      const { email, id } = persona();
      const stored = await readUserRecord(id);
      const viewer = await openPersonaPage(browser, email);
      try {
        const profile = new UserProfileSettingsPage(viewer.page);
        await profile.goto(stored.handle);
        await expectSettingsTabs(viewer.page, USER_SETTINGS_TABS);
        await expect(profile.field('Display Name')).toHaveValue(
          stored.about.displayName
        );
        await expect(profile.field('Display Name')).toBeEditable();
        await expect(profile.field('First Name')).toBeEditable();
        await expect(profile.field('Last Name')).toBeEditable();
        // The address is changed through support only.
        await expect(profile.field('Email')).not.toBeEditable();
      } finally {
        await viewer.close();
      }
    });
  }
});
