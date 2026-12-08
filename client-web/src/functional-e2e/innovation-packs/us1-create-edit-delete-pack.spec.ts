// spec: client-web/src/functional-e2e/innovation-packs/innovation-packs-test-plan.md
// W2 journey 12 (docs/qa/server-rebuild/plan.md § W2), audit rows K2 / L6:
// an organisation admin creates an innovation pack on the organisation's
// Account tab (K2-1) and edits its name, description, tags, store listing and
// search visibility on the pack's settings page (K2-2); the platform admin
// then finds it in Administration › Innovation Packs with that state and
// deletes it there (L6-1). Every write is read back over the lib.
//
// The organisation is self-seeded (ACCOUNT_LICENSE_PLUS, 3 packs, with
// `organization.admin` as its Admin); the persona only acts on that
// organisation. The file is SERIAL: K2-2 edits K2-1's pack, L6-1 deletes it.
// afterAll deletes any pack left on the account. PHOENIX GAP: there is no
// organisation delete, so the organisation itself stays (run-unique handle).

import { test, expect } from '@playwright/test';
import { SearchVisibility, TestUserManager } from '@alkemio/tests-lib';
import {
  accountPackIds,
  accountSection,
  addTags,
  adminPackRow,
  baseUrl,
  chipButtons,
  createPackAsOrganizationAdmin,
  deleteAccountPacks,
  expectMutationAnswered,
  markdownEditor,
  openPersonaPage,
  orgSettingsUrl,
  packCapacity,
  packGone,
  packDescriptionPlaceholder,
  packDetails,
  replaceMarkdown,
  runCleanup,
  runId,
  seedOrganizationScenario,
  serverPack,
  tagsInput,
  type PackScenario,
  type PersonaPage,
} from './innovation-packs.helpers';

const RUN = runId();
const NAME = `W2 Pack ${RUN}`;
const DESCRIPTION = `A pack created by the W2 walk ${RUN}.`;
const NEW_NAME = `W2 Pack edited ${RUN}`;
const NEW_DESCRIPTION = `The edited description ${RUN}.`;
const TAGS = [`pack-a-${RUN}`, `pack-b-${RUN}`];

let scenario: PackScenario | undefined;
let orgAdmin: PersonaPage | undefined;
let packId = '';
let packUrl = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  await TestUserManager.ensure();
  scenario = await seedOrganizationScenario(`w2-pack-${RUN}`);
  orgAdmin = await openPersonaPage(
    browser,
    TestUserManager.users.organizationAdmin.email
  );
});

test.afterAll(async () => {
  await runCleanup([
    ['close organisation admin', () => orgAdmin?.close() ?? Promise.resolve()],
    ['delete packs', () => deleteAccountPacks(scenario?.organization)],
  ]);
});

// PHOENIX DEFECT: no organisation page renders, so the Account tab cannot be reached. The organisation route
// reads `NativeOrganizationProfile` (client OrganizationProfile.v2.graphql), which selects
// `Organization.can { privileges join apply invite message }`; Phoenix 78226a9 answers the whole `node(id)`
// UNAVAILABLE as soon as `can.invite` is selected, for every viewer (platform admin, organisation admin, a plain
// user, anonymous), and the client shows "Oops! Looks like something went wrong: unavailable". The seeded rule
// `(,invite,{INVITE},,)` of `organization` has no read context (specs/019-complete-seed/types/entity_type_config.tsv),
// and the actor face only answers rules declared for the Actor context (postgres/queries/subtree.sql type_rule).
// `can.read`, `can.update` and `can.delete` answer the same; `can.message`, `can.join`, `can.apply` are served.
// The create itself is served: K2-2 seeds its pack with the dialog's own `createCatalogue`.
test.skip('K2-1 an organisation admin creates a pack on the Account tab; it is stored with its name, description and provider, and counted (PHOENIX DEFECT: every organisation page shows "Oops! … unavailable" — node(id) answers UNAVAILABLE once Organization.can.invite is selected, which NativeOrganizationProfile does — so the Account tab never renders)', async () => {
  const page = orgAdmin!.page;
  const organization = scenario!.organization;
  expect(
    await accountPackIds(organization),
    'no pack before the create'
  ).toEqual([]);

  await page.goto(orgSettingsUrl(scenario!.organization.nameId, 'account'));
  await accountSection(page, 'Template Packs 0/3').click();
  await page.getByRole('button', { name: /^Create new pack/ }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Create Innovation Pack',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name *', exact: true }).fill(NAME);
  await replaceMarkdown(
    markdownEditor(dialog, packDescriptionPlaceholder),
    DESCRIPTION
  );
  // Create is enabled only once the description has reached the form (it is required).
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeEnabled();
  const answered = expectMutationAnswered(page, 'createCatalogue');
  await create.click();
  await answered();
  await expect(dialog).toBeHidden();

  await expect.poll(() => accountPackIds(organization)).toHaveLength(1);
  [packId] = await accountPackIds(organization);
  const stored = await serverPack(packId);
  expect(stored.profile.displayName).toBe(NAME);
  expect((stored.profile.description ?? '').trim()).toBe(DESCRIPTION);
  expect(stored.provider.id, 'the organisation provides the pack').toBe(
    scenario!.organization.id
  );
  packUrl = stored.profile.url;

  // The Account tab counts it, after a reload.
  await page.reload();
  await expect(accountSection(page, 'Template Packs 1/3')).toBeVisible();
});

test('K2-2 the organisation admin edits name, description, tags, store listing and search visibility; all are stored and survive a reload', async () => {
  // While K2-1 is skipped (PHOENIX DEFECT above) the pack is created over the API by the organisation admin,
  // with the mutation and blueprint the dialog sends. Drop this seed when K2-1 runs again.
  if (!packId) {
    ({ id: packId, url: packUrl } = await createPackAsOrganizationAdmin(
      scenario!.organization,
      NAME,
      DESCRIPTION
    ));
  }
  expect(packId, 'a pack to edit').not.toBe('');
  const page = orgAdmin!.page;
  const before = await serverPack(packId);
  expect(before.provider.id, 'the organisation provides the pack').toBe(
    scenario!.organization.id
  );
  expect([
    before.listedInStore,
    before.searchVisibility,
    before.profile.tagset?.tags,
  ]).toEqual([true, SearchVisibility.Account, []]);

  await page.goto(`${baseUrl}${packUrl}/settings`);
  const form = packDetails(page);
  await expect(
    form.getByRole('textbox', { name: 'Pack name', exact: true })
  ).toHaveValue(NAME);
  await form
    .getByRole('textbox', { name: 'Pack name', exact: true })
    .fill(NEW_NAME);
  await replaceMarkdown(
    markdownEditor(form, packDescriptionPlaceholder),
    NEW_DESCRIPTION
  );
  await addTags(tagsInput(form, 'Add a tag and press Enter'), TAGS);
  await form
    .getByRole('switch', { name: 'Listed in store', exact: true })
    .click();
  await expect(
    form.getByRole('switch', { name: 'Listed in store', exact: true })
  ).not.toBeChecked();
  await form
    .getByRole('combobox', { name: 'Search visibility', exact: true })
    .click();
  await page.getByRole('option', { name: 'Public', exact: true }).click();
  await expect(
    form.getByRole('combobox', { name: 'Search visibility', exact: true })
  ).toHaveText('Public');
  // One save, two writes on Phoenix: `updateCatalogue` (name, description, listing, visibility), then
  // `setLabels` for the tags (client useInnovationPackAdmin.ts). Both must have answered before the read-back.
  const answered = expectMutationAnswered(page, 'updateCatalogue');
  const tagsAnswered = expectMutationAnswered(page, 'setLabels');
  await form.getByRole('button', { name: 'Save changes', exact: true }).click();
  await answered();
  await tagsAnswered();

  const stored = await serverPack(packId);
  expect(stored.profile.displayName).toBe(NEW_NAME);
  expect((stored.profile.description ?? '').trim()).toBe(NEW_DESCRIPTION);
  expect([...(stored.profile.tagset?.tags ?? [])].sort()).toEqual(
    [...TAGS].sort()
  );
  expect(stored.listedInStore).toBe(false);
  expect(stored.searchVisibility).toBe(SearchVisibility.Public);

  await page.reload();
  const reloaded = packDetails(page);
  await expect(
    reloaded.getByRole('textbox', { name: 'Pack name', exact: true })
  ).toHaveValue(NEW_NAME);
  await expect(markdownEditor(reloaded, packDescriptionPlaceholder)).toHaveText(
    NEW_DESCRIPTION
  );
  for (const tag of TAGS)
    await expect(chipButtons(reloaded, tag)).toHaveCount(2);
  await expect(
    reloaded.getByRole('switch', { name: 'Listed in store', exact: true })
  ).not.toBeChecked();
  await expect(
    reloaded.getByRole('combobox', { name: 'Search visibility', exact: true })
  ).toHaveText('Public');
});

test('L6-1 the platform admin finds the pack in Administration with its stored state and deletes it; the pack is gone', async ({
  browser,
}) => {
  expect(packId, 'K2-1 must have created the pack').not.toBe('');
  const admin = await openPersonaPage(
    browser,
    TestUserManager.users.globalAdmin.email
  );
  try {
    const page = admin.page;
    const row = await adminPackRow(page, baseUrl, NEW_NAME);
    await expect(row).toHaveCount(1);
    // The row shows what K2-2 stored, and who owns it.
    await expect(row.getByText('Not listed', { exact: true })).toBeVisible();
    await expect(row.getByText('Public', { exact: true })).toBeVisible();
    await expect(
      row.getByText(scenario!.organization.profile.displayName, { exact: true })
    ).toBeVisible();

    // Gone, by three reads: the platform admin reads the pack now, its
    // account no longer lists it after the delete, and the same read then
    // finds nothing.
    expect(
      (await serverPack(packId)).id === packId,
      'the pack reads back before the delete'
    ).toBe(true);
    expect(
      await packCapacity(scenario!.organization),
      'the pack holds one of the three licence slots before the delete'
    ).toEqual({ usage: 1, limit: 3 });

    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    const confirm = page.getByRole('alertdialog', {
      name: `Delete ${NEW_NAME}?`,
    });
    const deleted = expectMutationAnswered(page, 'deleteCatalogue');
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await deleted();
    await expect(confirm).toBeHidden();
    await expect(row).toHaveCount(0);

    expect(await accountPackIds(scenario!.organization)).toEqual([]);
    expect(await packGone(packId), 'the pack no longer reads back').toBe(true);
  } finally {
    await admin.close();
  }

  // Positive control on the owner's side: the licence slot is free again. PHOENIX DEFECT (see K2-1): the
  // organisation's Account tab does not render, so its "Template Packs 0/3" heading cannot be read; the same
  // usage and limit are read as the organisation admin instead. Restore the heading check with K2-1:
  //   await page.goto(orgSettingsUrl(scenario!.organization.nameId, 'account'));
  //   await expect(accountSection(page, 'Template Packs 0/3')).toBeVisible();
  expect(await packCapacity(scenario!.organization)).toEqual({
    usage: 0,
    limit: 3,
  });
});
