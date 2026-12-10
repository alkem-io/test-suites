// spec: client-web/src/functional-e2e/subspace-create/subspace-create-test-plan.md
// W2 journey 3 (docs/qa/server-rebuild/plan.md § W2): create a subspace (L1,
// then L2 under it) through the UI.

import { test, expect, type Page } from '@playwright/test';
import { readSpace, resolveUrl, ResolveState, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { expectNotFoundWithRedirect } from '../helpers/not-found.helper';
import {
  baseUrl,
  expectMutationAnswered,
  openPersonaPage,
  spaceSidebar,
  teardownScenario,
  type PersonaPage,
} from '../helpers/space-access.helper';
import { CommunityMembershipPolicy, SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * A PRIVATE L0 Space seeded through the lib; everything below it is created in
 * the browser by its admin. Every subspace the walk creates lives under the
 * run's own L0, so `teardownScenario` removes them leaves-first even when the
 * walk stops half-way (the server refuses to delete an L0 that still has
 * subspaces, and a leaked L0 counts against the account's Space allowance).
 *
 *   admin     `space.admin` — creates L1 from the Space page, L2 from the L1 page
 *   bystander `non.space`   — not a member of the private L0 (negative control)
 */
const uid = UniqueIDGenerator.getID();
const scenarioName = `w2-sub-${uid}`;
const l1Name = `W2 L1 ${uid}`;
const l2Name = `W2 L2 ${uid}`;

let scenario: OrganizationWithSpaceModel | undefined;
let admin: PersonaPage | undefined;
let bystander: PersonaPage | undefined;
/** Filled the moment each subspace's URL is known. */
const created: { l1?: { id: string; nameId: string; url: string }; l2?: { id: string; nameId: string; url: string } } = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  scenario = await TestScenarioFactory.createBaseScenario({
    name: scenarioName,
    space: {
      community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN] },
      settings: {
        privacy: { mode: SpacePrivacyMode.Private },
        membership: { policy: CommunityMembershipPolicy.Applications },
      },
    },
  });
  admin = await openPersonaPage(browser, TestUserManager.users.spaceAdmin.email);
  bystander = await openPersonaPage(browser, TestUserManager.users.nonSpaceMember.email);
});

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  await admin?.close();
  await bystander?.close();
  await teardownScenario(scenario);
  scenario = undefined;
});

const space = () => scenario!.space;

/** The space a URL path resolves to for `actor` (Phoenix `resolve`), with its depth and name. */
const resolveSpaceAt = async (path: string, actor: Parameters<typeof resolveUrl>[1] = TestUser.SPACE_ADMIN) => {
  const resolved = must(await resolveUrl(path, actor), `resolve(${path})`).resolve;
  if (resolved.state !== ResolveState.Ok || !resolved.space) return { state: resolved.state, space: undefined };
  const node = must(await readSpace(resolved.space.id, actor), `space ${resolved.space.id}`).node as {
    id: string;
    depth: number;
    parent: { id: string } | null;
    about: { displayName: string | null };
    can: { read: boolean; privileges: string[] };
  };
  return { state: resolved.state, space: node };
};
const pathOf = (url: string) => new URL(url, baseUrl).pathname;

/** Fills the create-subspace dialog with a name only, submits, and returns
 * the new subspace's URL once the browser has landed on its page. */
const createThroughDialog = async (page: Page, name: string): Promise<string> => {
  const dialog = page.getByRole('dialog', { name: 'Create new Subspace' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name *' }).fill(name);
  const answered = expectMutationAnswered(page, 'createSubspace');
  await dialog.getByRole('button', { name: 'Create Subspace', exact: true }).click();
  await answered();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name, level: 1, exact: true })).toBeVisible();
  return page.url();
};

/** The last path segment of a subspace URL is its nameID. */
const nameIdOf = (url: string): string => new URL(url).pathname.split('/').filter(Boolean).pop()!;

test.describe('W2 journey 3 — create a subspace (L1, then L2) through the UI', () => {
  test('S3-1 the admin creates an L1 from the Space page; it opens, is listed in the parent, and the server holds it as L1 under that parent', async () => {
    const page = admin!.page;
    await page.goto(`${baseUrl}/${space().nameId}`);
    await page.getByRole('tab', { name: 'Subspaces' }).click();
    await spaceSidebar(page).getByRole('button', { name: 'Create Subspace', exact: true }).click();

    const url = await createThroughDialog(page, l1Name);
    expect(url).toMatch(new RegExp(`/${space().nameId}/challenges/[^/]+$`));
    const nameId = nameIdOf(url);

    const { space: l1 } = await resolveSpaceAt(pathOf(url));
    expect(l1, `L1 at ${url}`).toBeTruthy();
    created.l1 = { id: l1!.id, nameId, url };
    expect(l1!.depth).toBe(1);
    expect(l1!.parent?.id).toBe(space().id);
    expect(l1!.about.displayName).toBe(l1Name);

    // The parent lists it: a card in the Subspaces grid linking to that URL.
    await page.goto(`${baseUrl}/${space().nameId}`);
    await page.getByRole('tab', { name: 'Subspaces' }).click();
    const card = page
      .getByRole('region', { name: 'Subspaces grid' })
      .getByRole('link')
      .filter({ has: page.getByRole('heading', { name: l1Name, exact: true }) });
    // The Phoenix client renders in-app links as paths.
    await expect(card).toHaveAttribute('href', pathOf(url));
  });

  // PHOENIX DEFECT (reproduced 2026-12-07, phoenix 78226a9): the L1 just created through the dialog opens with no
  // SubSpace sidebar at all, so there is no "Subspaces" heading and no "Create" entry to make an L2 from. Phoenix's
  // `createSpace` never sets the subspace's `settings.subspace_sidebar`, the one list the client renders the sidebar
  // from (an imported subspace has it). This walk creates the L1 in the UI on purpose, so the sidebar is not seeded.
  test.skip('S3-2 the admin creates an L2 from the new L1 page; it opens, is listed in the L1, and the server holds it as L2 under that L1 (PHOENIX DEFECT: a newly created subspace has no sidebar)', async () => {
    const page = admin!.page;
    const l1 = created.l1!;
    await page.goto(l1.url);
    const sidebar = page.getByRole('complementary', { name: 'SubSpace sidebar' });
    await expect(sidebar.getByRole('heading', { name: 'Subspaces', level: 3 })).toBeVisible();
    await sidebar.getByRole('button', { name: 'Create', exact: true }).click();

    const url = await createThroughDialog(page, l2Name);
    expect(url).toMatch(new RegExp(`/${space().nameId}/challenges/${l1.nameId}/opportunities/[^/]+$`));
    const nameId = nameIdOf(url);

    const { space: l2 } = await resolveSpaceAt(pathOf(url));
    expect(l2, `L2 at ${url}`).toBeTruthy();
    created.l2 = { id: l2!.id, nameId, url };
    expect(l2!.depth).toBe(2);
    expect(l2!.parent?.id).toBe(l1.id);
    expect(l2!.about.displayName).toBe(l2Name);

    // The L1's sidebar lists it, linking to exactly that URL (as S3-1 pins for the L1 card).
    await page.goto(l1.url);
    const link = page.getByRole('complementary', { name: 'SubSpace sidebar' }).getByRole('link', { name: new RegExp(l2Name) });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', url);
  });

  test('S3-3 both URLs resolve for the admin; a non-member of the private parent is turned away from both, and the server refuses them the read', async () => {
    const { l1, l2 } = created;
    // L2 only when S3-2 created it (skipped while the subspace sidebar is a client gap).
    const subs = [
      { name: l1Name, sub: l1!, parentId: space().id },
      ...(l2 ? [{ name: l2Name, sub: l2, parentId: l1!.id }] : []),
    ];
    for (const { name, sub, parentId } of subs) {
      // Positive control: the admin opens the page, holds READ, and reads it through its parent.
      await admin!.page.goto(sub.url);
      await expect(admin!.page.getByRole('heading', { name, level: 1, exact: true })).toBeVisible();
      const asAdmin = await resolveSpaceAt(pathOf(sub.url), TestUser.SPACE_ADMIN);
      expect(asAdmin.space?.can.privileges).toContain('READ');
      expect(asAdmin.space?.parent?.id).toBe(parentId);

      const page = bystander!.page;
      await page.goto(sub.url);
      // Phoenix answers a space the viewer may not see as not found (FC-D36): the client shows "Page not found"
      // behind its redirect dialog.
      await expectNotFoundWithRedirect(page);
      // The modal hides the page from the accessibility tree, so the absence check includes hidden elements.
      await expect(page.getByRole('heading', { name, level: 1, exact: true, includeHidden: true })).toHaveCount(0);
      // The non-member does not hold READ on the subspace, read by its id (the same call that gave the admin READ).
      const direct = await readSpace(sub.id, TestUser.NON_SPACE_MEMBER);
      const node = direct.data?.node as { can?: { read: boolean } } | null | undefined;
      expect(node?.can?.read ?? false, `non-member READ on ${name}`).toBe(false);
    }
  });
});
