// spec: client-web/src/functional-e2e/profile-editing/profile-editing-test-plan.md
// W2 journey 7 (docs/qa/server-rebuild/plan.md § W2), an organisation created
// by a non-admin user: who is offered "Create Organisation" (H1-1), the create
// dialog (H1-2), editing what the creator then owns (H2-1), and two fields
// the legacy dialog lost: the description (H1-2b, client defect R-7, which
// the Phoenix client still has: DEFECT-10) and a reference (H1-3, legacy
// server defect R-3, which Phoenix does not have).
//
// The creator is a disposable user, granted Feature Organization Creator over
// the API (the seeded `feature.orgcreator` persona would gain and lose an
// Admin role every run). The file is SERIAL: H1-1 (grant) → H1-2 (create) →
// H2-1 (edit the created organisation). H1-2b and H1-3 need only H1-1, and
// each creates its own organisation after H1-2 has counted.
//
// Phoenix (2026-12-07): organisations can be created (createOrganization) and
// the Organisations tab of User Settings is native, so H1-1 and H1-3 run.
// H1-2 and H2-1 stay skipped: both walk the organisation's own pages, which
// show the error page (DEFECT-1). H1-2b stays skipped for DEFECT-10. The
// skips sit inside the test bodies so each report row carries its reason.
// Organisations the dialog creates are left in place (run-unique names).

import { test, expect, type Locator, type Page } from '@playwright/test';
import { PlatformRole, TestUser, TestUserManager, updateActor } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { grantCookieConsent } from '../helpers/cookies.helper';
import { OrganizationRole } from '../helpers/organization.helper';
import { userIdsInRole } from '../helpers/space-access.helper';
import {
  addTags,
  baseUrl,
  cityCombobox,
  countryCombobox,
  createSectionTrigger,
  deleteDisposableUser,
  expectMutationAnswered,
  newOrganisationDialog,
  openOrganisationsTab,
  openPersonaPage,
  openSettingsSection,
  orgCapabilitiesInput,
  orgKeywordsInput,
  orgSettingsUrl,
  pickCountry,
  registerDisposableUser,
  chipButtons,
  runCleanup,
  sorted,
  unsavedChangesBar,
  uid,
  type DisposableUser,
  type PersonaPage,
} from './profile-editing.helpers';
import {
  grantPlatformRoles,
  organizationIdByHandle,
  organizationRecord,
  platformRolesOf,
} from './us3-organisation.helpers';

const RUN = uid();

let creator: DisposableUser | undefined;
let creatorPage: PersonaPage | undefined;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  await TestUserManager.ensure();
  // Recorded at once, so a half-failed beforeAll is still cleaned.
  creator = await registerDisposableUser(`orgcreator ${RUN}`);
  creatorPage = await openPersonaPage(browser, creator.email);
});

// File level, so it also runs when a failure retires the worker mid-file.
// PHOENIX GAP: organisations cannot be deleted, so the ones the walk created
// stay (run-unique names); the platform role stays with the Phoenix user.
test.afterAll(async () => {
  await runCleanup([
    ['close creator', () => creatorPage?.close() ?? Promise.resolve()],
    ['delete creator', () => deleteDisposableUser(creator)],
  ]);
});

/** The creator's platform roles, as the creator's own session reads them. */
const myPlatformRoles = (): Promise<string[]> => platformRolesOf({ email: creator!.email });

const DEFECT_1 =
  'PHOENIX DEFECT (DEFECT-1): organization pages show the error page — Organization.can.invite is answered UNAVAILABLE';

const EMPTY_STATE = "You're not associated with any organisations yet.";

/** Expands "Create Organisation", clicks "New Organisation" and returns the dialog. */
const openCreateDialog = async (page: Page) => {
  await openSettingsSection(page, 'Create Organisation');
  await page
    .getByRole('button', { name: 'New Organisation', exact: true })
    .click();
  const dialog = newOrganisationDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
};

/** Opens the "New organisation" dialog and types the name ID and display name. */
const startCreate = async (page: Page, nameId: string, name: string) => {
  await openOrganisationsTab(page, creator!.nameId);
  const dialog = await openCreateDialog(page);
  await dialog.getByRole('textbox', { name: 'Alias (name ID)' }).fill(nameId);
  await dialog.getByRole('textbox', { name: 'Display name' }).fill(name);
  return dialog;
};

/**
 * Clicks Create, fails on a server refusal, and waits for the route of the new organisation's page (the dialog
 * navigates to the created organisation's `url`). Only the route: what that page shows is H1-2's to assert.
 */
const submitCreate = async (page: Page, dialog: Locator, nameId: string) => {
  const created = expectMutationAnswered(page, 'createOrganization');
  await dialog
    .getByRole('button', { name: 'Create organisation', exact: true })
    .click();
  await created();
  await page.waitForURL(`**/organization/${nameId}`);
};

const nameIdOf = (suffix: string) => `w2-${suffix}-${RUN}`;
const NAME_ID_1 = nameIdOf('org');
const NAME_ID_2 = nameIdOf('org2');
const NAME_ID_3 = nameIdOf('org3');
const NAME_1 = `W2 Org ${RUN}`;
const NAME_2 = `W2 Org Two ${RUN}`;
const NAME_3 = `W2 Org Three ${RUN}`;

test.describe('W2 journey 7 — an organisation created from User Settings', () => {
  test('H1-1 only a user holding Feature Organization Creator is offered "Create Organisation"', async () => {
    const page = creatorPage!.page;

    // Precondition: a plain registered user holds no platform role (Phoenix has no REGISTERED role to list).
    expect(await myPlatformRoles()).toEqual([]);

    await openOrganisationsTab(page, creator!.nameId);
    // Positive control: the tab rendered its server answer (the empty state)
    // in the same render in which the section is absent.
    await expect(page.getByText(EMPTY_STATE, { exact: true })).toBeVisible();
    await expect(createSectionTrigger(page)).toHaveCount(0);

    await grantPlatformRoles(creator!.id, [PlatformRole.FEATURE_ORGANIZATION_CREATOR]);
    expect(await myPlatformRoles()).toContain(PlatformRole.FEATURE_ORGANIZATION_CREATOR);

    // The client reads platform privileges once per page load.
    await page.reload();
    await expect(page.getByText(EMPTY_STATE, { exact: true })).toBeVisible();
    await expect(createSectionTrigger(page)).toBeVisible();
    await openSettingsSection(page, 'Create Organisation');
    await expect(
      page.getByRole('button', { name: 'New Organisation', exact: true })
    ).toBeVisible();
  });

  // PHOENIX DEFECT (DEFECT-1). Run on the local stack 2026-12-07 with the skip lifted: the dialog's
  // createOrganization was answered without errors, the "Organisation created." toast showed and the browser went
  // to /organization/<name ID>; that page then showed "Oops! Looks like something went wrong: unavailable"
  // (NativeOrganizationProfile → UNAVAILABLE), so the organisation's h1 and its "Open organisation settings" link
  // never rendered. The server-side half of this case (fields stored, creator Associate + Admin) was green. The
  // walk is not cut down to that half: what the creator is shown after Create is what it is for.
  test('H1-2 the user creates an organisation in the dialog; every field is stored and the creator administers it', async () => {
    test.skip(true, DEFECT_1);
    const page = creatorPage!.page;
    const tagline = `Org tagline ${RUN}`;
    const website = `https://example.org/w2-${RUN}`;

    // No description is typed here: the dialog loses it at times (DEFECT-10). That check is H1-2b.
    const dialog = await startCreate(page, NAME_ID_1, NAME_1);
    await dialog.getByRole('textbox', { name: 'Tagline' }).fill(tagline);
    await dialog.getByRole('textbox', { name: 'Website' }).fill(website);
    await submitCreate(page, dialog, NAME_ID_1);

    await expect(
      page.getByText('Organisation created.', { exact: true })
    ).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('heading', { level: 1, name: NAME_1, exact: true })
    ).toBeVisible();
    // The positive admin signal (organization-crud 2.2 asserts it absent for visitors).
    await expect(
      page.getByRole('link', { name: 'Open organisation settings' })
    ).toBeVisible();

    const id = await organizationIdByHandle(NAME_ID_1);
    expect(id).not.toBeNull();
    const org = await organizationRecord(id!);
    expect([
      org.handle,
      org.about.displayName,
      org.about.tagline,
      org.website,
    ]).toEqual([NAME_ID_1, NAME_1, tagline, website]);

    // The server makes the creator Associate AND Admin.
    for (const role of [OrganizationRole.ADMIN, OrganizationRole.ASSOCIATE]) {
      expect(
        await userIdsInRole(id!, role),
        `creator holds ${role}`
      ).toContain(creator!.id);
    }

    await openOrganisationsTab(page, creator!.nameId);
    await expect(
      page.getByText('Showing 1 of 1 organisations', { exact: true })
    ).toBeVisible();
    await expect(
      page
        .getByRole('main')
        .getByRole('list')
        .getByRole('listitem')
        .getByRole('link', { name: NAME_1, exact: true })
    ).toBeVisible();
  });

  // PHOENIX DEFECT (DEFECT-1): the walk edits on /organization/<name ID>/settings/profile and reads the public
  // profile anonymously; both show the error page. It also needs H1-2's organisation. The body below is the legacy
  // walk with Phoenix reads; it has NOT been run on Phoenix (the settings tab cannot be opened), so its locators
  // and the save's change count are still to be confirmed when DEFECT-1 is fixed.
  test('H2-1 the creator edits description, location, keywords and capabilities; stored, reloaded, seen anonymously', async ({
    browser,
  }) => {
    test.skip(true, DEFECT_1);
    const page = creatorPage!.page;
    const desc = `ORG DESC ${RUN}`;
    const desc2 = `ORG DESC EDITED ${RUN}`;
    const k1 = `okw-a-${RUN}`;
    const k2 = `okw-b-${RUN}`;
    const c1 = `ocap-a-${RUN}`;

    const id = await organizationIdByHandle(NAME_ID_1);
    expect(id, `H1-2 created ${NAME_ID_1}`).not.toBeNull();
    // H1-2 types no description, so give the organisation one through the
    // lib: "the old text is replaced" needs an old text.
    must(
      await updateActor(id!, { about: { description: desc } }, TestUser.GLOBAL_ADMIN),
      'seed description'
    );
    const before = await organizationRecord(id!);
    expect(before.about.description?.trim()).toBe(desc);
    expect(before.tags).toEqual([]);
    expect(before.capabilities).toEqual([]);

    await page.goto(orgSettingsUrl(NAME_ID_1, 'profile'));
    await openSettingsSection(page, 'About');
    const description = page.getByRole('textbox', {
      name: 'Formatting toolbar',
    });
    await expect(description).toContainText(desc);

    await description.fill(desc2);
    await cityCombobox(page).fill('Rotterdam');
    await cityCombobox(page).press('Escape');
    await pickCountry(page, 'Netherlands');
    await addTags(orgKeywordsInput(page), [k1, k2]);
    await addTags(orgCapabilitiesInput(page), [c1]);

    // description, city, country, keywords and capabilities.
    const bar = unsavedChangesBar(page);
    await expect(bar.getByText('5 unsaved changes', { exact: true })).toBeVisible();
    const saved = expectMutationAnswered(page, 'updateActor');
    await bar.getByRole('button', { name: 'Save changes', exact: true }).click();
    await saved();
    await expect(page.getByText('Changes saved', { exact: true })).toBeVisible();
    await expect(bar).toBeHidden();

    await page.reload();
    await openSettingsSection(page, 'About');
    await expect(description).toContainText(desc2);
    await expect(cityCombobox(page)).toHaveValue('Rotterdam');
    await expect(countryCombobox(page)).toContainText('Netherlands');
    for (const tag of [k1, k2, c1]) {
      await expect(chipButtons(page, tag)).toHaveCount(2);
    }

    const after = await organizationRecord(id!);
    // The old text is replaced: exactly the new paragraph is stored.
    expect(after.about.description?.trim()).toBe(desc2);
    expect(after.about.description).toContain(desc2);
    expect(after.about.description).not.toContain(desc);
    expect(after.about.location).toMatchObject({
      city: 'Rotterdam',
      country: 'NL',
    });
    // Cross-wiring guard: keywords never land in capabilities, or the reverse.
    expect(sorted(after.tags)).toEqual(sorted([k1, k2]));
    expect(after.capabilities).toEqual([c1]);

    const anonymous = await browser.newContext({ locale: 'en-US' });
    try {
      await grantCookieConsent(anonymous);
      const visitor = await anonymous.newPage();
      await visitor.goto(`${baseUrl}/organization/${NAME_ID_1}`);
      await expect(
        visitor.getByRole('heading', { level: 1, name: NAME_1, exact: true })
      ).toBeVisible();
      await expect(visitor.getByRole('main').getByText(desc2)).toBeVisible();
      const chips = (heading: string) =>
        visitor
          .getByRole('listitem')
          .filter({
            has: visitor.getByRole('heading', {
              level: 3,
              name: heading,
              exact: true,
            }),
          })
          .getByRole('list')
          .getByRole('listitem');
      await expect(chips('Keywords')).toHaveText(after.tags);
      await expect(chips('Capabilities')).toHaveText(after.capabilities);
    } finally {
      await anonymous.close();
    }
  });

  // CLIENT DEFECT (DEFECT-10; the legacy record R-7 of the test plan, still unfiled, reproduced on the Phoenix
  // client 60a2f211f, local stack 2026-12-07). Intermittent: with the skip lifted this case was red in 2 of 6 runs
  // of this file. In a red run the browser's own createOrganization carried
  // `blueprint.nodes[0].profile = {"display_name":"W2 Org Three <run>","description":""}` and the server stored
  // `about.description = ""`; in a green run it carried `"description":"ORG DESC CREATE <run>\n"`. Cause, unchanged
  // from legacy: the dialog's MarkdownEditor hands its value to the form only after `htmlToMarkdown()` resolves
  // (src/crd/forms/markdown/useMarkdownEditorState.ts › `htmlToMarkdown(ed.getHTML()).then(…)`), so a Create clicked
  // before then sends the form's empty description. Every other field of the dialog is H1-2. Skipped, never
  // `test.fail`: drop the skip when the client keeps the description.
  test("H1-2b a description typed in the create dialog is kept (reproduced client defect R-7, unfiled: the description is lost when Create is clicked before the editor's async markdown conversion resolves)", async () => {
    test.skip(
      true,
      "CLIENT DEFECT (DEFECT-10): the create dialog sends an empty description when Create is clicked before the editor's async markdown conversion resolves (intermittent; legacy record R-7)"
    );
    const page = creatorPage!.page;
    const desc = `ORG DESC CREATE ${RUN}`;

    const dialog = await startCreate(page, NAME_ID_3, NAME_3);
    await dialog
      .getByRole('textbox', { name: 'Formatting toolbar' })
      .fill(desc);
    await submitCreate(page, dialog, NAME_ID_3);

    const id = await organizationIdByHandle(NAME_ID_3);
    expect(id).not.toBeNull();
    expect((await organizationRecord(id!)).about.description?.trim()).toBe(
      desc
    );
  });

  // The legacy server replaced a reference typed in the dialog with its three default social links (record R-3 of
  // the test plan), and the case was skipped for it. Phoenix stores the dialog's reference as the organisation's
  // one link (role `reference`) and adds no default links, so the legacy positive control (the default bsky /
  // github / linkedin rows) is replaced by an exact match of the whole list.
  test('H1-3 a reference entered in the create dialog is kept', async () => {
    const page = creatorPage!.page;
    const refName = `Charter ${RUN}`;
    const refUri = `https://example.org/charter-${RUN}`;

    const dialog = await startCreate(page, NAME_ID_2, NAME_2);
    await dialog.getByRole('button', { name: 'Add another reference' }).click();
    await dialog.getByRole('textbox', { name: 'Title' }).fill(refName);
    await dialog.getByRole('textbox', { name: 'URL' }).fill(refUri);

    await submitCreate(page, dialog, NAME_ID_2);

    const id = await organizationIdByHandle(NAME_ID_2);
    expect(id).not.toBeNull();
    const links = (await organizationRecord(id!)).links;
    expect(links).toEqual([
      expect.objectContaining({ role: 'reference', title: refName, uri: refUri }),
    ]);
  });
});
