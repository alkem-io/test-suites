// spec: client-web/src/functional-e2e/user-profile-test-plan.md
//
// Public profile resource tabs (`/user/<nameID>`, `/organization/<nameID>`):
// order (Leading first), the landing tab, tabs hidden when they would be empty,
// the "Other Resources" rename, and no Spaces under Other Resources.
//
// The tablist is asserted with ONE exact-array `toHaveText` per case. On a
// multi-element locator that retries until the count AND each text match in DOM
// order, so it proves the order, the presence of every expected tab and the
// absence of every hidden one (including the old "Resources Hosted") together.
//
// Everything is seeded per run through the API and removed again in afterAll.
// Never a platform admin as the viewer (who reads more than anyone else and
// would hide the viewer-dependent filters this feature rests on):
//   - the registered, non-privileged `non.space` persona for the VISITOR cases
//     (PT-1 … PT-6), which see the PUBLIC packs and VCs and every hub;
//   - the profile's OWNER for the full-view cases (PT-1o, PT-4o, PT-6o, and
//     their empty twins PT-2o, PT-5o): the user on their own page, and a plain
//     user who administers the organisation on its page. They sign in through
//     the shared persona session cache;
//   - the visibility-tier block seeds its own associate, admin and guest viewers.
// All Spaces are PUBLIC: the server drops Spaces the viewer cannot read from
// `rolesUser` / `rolesOrganization`.

// Ported to server-go (test-suites#799, 2026-12-10; server-go 8483734 + client-web 65fec90): the ORGANISATION and
// visibility-tier cases (PT-4, 4o, 5, 5o, 6, 6o, 7, 8, 9, 10, 11, 13) run. The pre-port bodies are in git history (git
// show d0a79b7:client-web/src/functional-e2e/user-profile/profile-resource-tabs.spec.ts). What changed with the server:
//   - the organisation hosts a Space only through its account (`seedOrganizationHostedScenario`), and a hosting
//     organisation is Member and Lead of it, so "member, not lead" is `setRoles(space, org, ['member'])`;
//   - a pack, hub or VC is created on the account with `createCatalogue` / `createAgent`, and its visibility is
//     `updateCatalogue` / `updateAgent` (`searchVisibility` PUBLIC | ACCOUNT | HIDDEN; ACCOUNT is the default);
//   - `Organization.hosted` is served on the actor face and filtered by the viewer's tier (probe P-3, 2026-12-10): an
//     anonymous or unrelated registered viewer is shown PUBLIC packs only, an associate or admin of the organisation
//     the account's packs and agents and homepages.
// The USER cases (PT-1, 1o, 2, 2o, 3) and PT-12 were skipped by that port: `User.hosted` was not served, so every user
// profile showed an "Other Resources" tab reading "This content is not available yet.". The server serves it since
// server-go#277 (server-go#214), so they run since 2026-12-16 (server-go 412258a). What changed with the server:
//   - a top-level Space admits a user only by invitation, and Lead is then set on the member; a subspace takes a direct
//     grant for a member of its parent (`addToSubspace`);
//   - a user's pack is created on the user's own account, once that account holds the harness plan.

import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import {
  addToSpaceByInvitation,
  addToSubspace,
  createAgent,
  createInnovationHub,
  createInnovationPack,
  deleteCatalogue,
  readAgentCard,
  readCatalogueView,
  readMembers,
  readRolesOf,
  registerTestUser,
  SearchVisibility,
  setRoles,
  SpaceRole,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateAgent,
  updateCatalogue,
} from '@alkemio/tests-lib';
import { createPersonaTest, ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import { signIn } from '../account-deletion/account-deletion.helpers';
import { must } from '../helpers/lib-actor.helper';
import { seedOrganizationHostedScenario } from '../helpers/organization-seed.helper';
import { addOrganizationAssociate, createTestOrganization, grantHarnessPlanTo, OrganizationRole } from '../helpers/organization.helper';
import { SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { registerWalkUser, tearDownWalk, type WalkUser } from '../organization-user-associates/organization-user-associates.helpers';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
// Registered, non-privileged visitor (platform READ_USERS via GLOBAL_REGISTERED); never mutated.
const test = createPersonaTest('non.space@alkem.io');
const RUN = UniqueIDGenerator.getID();

// The port of 2026-12-10 found two differences from the old platform (probe P-3, server-go 8483734): a visitor was shown
// no Custom Homepages, and nobody was shown a HIDDEN pack. Both are gone since server-go#277 (server-go#214, "list every
// hosted item a profile viewer may see"): PT-4h and PT-9h run since 2026-12-16 (server-go 412258a).

// ---------------------------------------------------------------------------
// Copy (bundle `crd-profilePages`, en)
// ---------------------------------------------------------------------------
const TAB = {
  user: { leading: 'Leading', memberOf: 'Member Of', other: 'Other Resources' },
  org: { leading: 'Lead Spaces', memberOf: 'All Memberships', other: 'Other Resources' },
  oldName: 'Resources Hosted',
} as const;
const EMPTY_USER_MEMBERSHIP = 'No memberships yet.';
const EMPTY_ORG_MEMBERSHIP = 'Not a member of any Space or Subspace yet.';

// Other Resources reads the viewer-scoped `hosted` field: PUBLIC packs and VCs and every hub are visible to any registered
// visitor (PT-1, PT-4, PT-6); the owner twins (PT-1o, PT-4o, PT-6o) stay as the full-view regression guard. Packs and VCs default
// to ACCOUNT, so each is arranged PUBLIC.

// ---------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------
const tablist = (page: Page): Locator => page.getByRole('tablist', { name: 'Resource sections', exact: true });
const tabs = (page: Page): Locator => tablist(page).getByRole('tab');
const tab = (page: Page, name: string): Locator => tablist(page).getByRole('tab', { name, exact: true });
const h1 = (page: Page, name: string): Locator => page.getByRole('heading', { level: 1, name, exact: true });
const h3 = (page: Page, name: string): Locator => page.getByRole('heading', { level: 3, name, exact: true });
const h4 = (page: Page, name: string): Locator => page.getByRole('heading', { level: 4, name, exact: true });
const text = (page: Page, value: string): Locator => page.getByText(value, { exact: true });

/** Opens a profile and waits for the heading: the positive control that the page rendered. */
const openProfile = async (page: Page, path: string, displayName: string): Promise<void> => {
  await page.goto(`${baseUrl}${path}`);
  await expect(h1(page, displayName)).toBeVisible({ timeout: 30_000 });
};

/** Asserts exactly one tab is selected: `selected`; every other expected tab is not. */
const expectSelected = async (page: Page, labels: readonly string[], selected: string): Promise<void> => {
  for (const label of labels) {
    await expect(tab(page, label)).toHaveAttribute('aria-selected', label === selected ? 'true' : 'false');
  }
};

/**
 * A genuinely signed-out context. `browser.newContext()` inherits the persona `storageState` that `createPersonaTest`
 * installs through `use`, so the guest must override it explicitly or it silently runs as `non.space`.
 */
const newGuestContext = (browser: Browser) =>
  browser.newContext({ locale: 'en-US', storageState: { cookies: [], origins: [] } });

/** Runs `walk` on a page signed in as `email` (a seeded user) in its own context, which is closed afterwards. */
const asViewer = async (browser: Browser, email: string, walk: (page: Page) => Promise<void>): Promise<void> => {
  const context = await browser.newContext({
    storageState: await ensurePersonaState(browser, email),
    locale: 'en-US',
  });
  try {
    await walk(await context.newPage());
  } finally {
    await context.close();
  }
};

// ---------------------------------------------------------------------------
// Seeding helpers
// ---------------------------------------------------------------------------
const spaceInput = {
  collaboration: { addTutorialCallouts: false },
  settings: { privacy: { mode: SpacePrivacyMode.Public } },
};

/** Creates a pack on `account` as the platform admin and sets its visibility (the default is ACCOUNT). */
const createPack = async (account: string, displayName: string, searchVisibility?: SearchVisibility): Promise<string> => {
  const created = must(await createInnovationPack(account, displayName, TestUser.GLOBAL_ADMIN), `create pack ${displayName}`);
  const id = created.createCatalogue.id;
  if (searchVisibility) {
    must(await updateCatalogue({ id, searchVisibility }, TestUser.GLOBAL_ADMIN), `${displayName} ${searchVisibility}`);
  }
  return id;
};

const packVisibility = async (id: string): Promise<string | null | undefined> =>
  (must(await readCatalogueView(id, TestUser.GLOBAL_ADMIN), `read pack ${id}`).node as { packSearchVisibility?: string } | null)
    ?.packSearchVisibility;

const agentVisibility = async (id: string): Promise<{ searchVisibility?: string; listed?: boolean }> => {
  const node = must(await readCatalogueView(id, TestUser.GLOBAL_ADMIN), `read agent ${id}`).node as {
    searchVisibility?: string;
    listed?: boolean;
  } | null;
  return { searchVisibility: node?.searchVisibility, listed: node?.listed };
};

/** A throwaway user with what its public profile needs: the handle of `/user/<handle>` and its own account. */
type ProfileUser = WalkUser & { handle: string; accountId: string };

const seedProfileUser = async (label: string): Promise<ProfileUser> => {
  const account = await registerTestUser({
    prefix: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: { first: label, last: RUN },
  });
  if (!account.handle) throw new Error(`user ${account.email} has no handle`);
  return {
    id: account.id,
    email: account.email,
    displayName: `${label} ${RUN}`,
    actor: { session: account.session },
    handle: account.handle,
    accountId: account.accountId,
  };
};

/** Removes the packs first (an account that owns one cannot be parked), then the users. Everything is attempted. */
const tearDownProfileUsers = async (packs: Array<string | undefined>, users: Array<ProfileUser | undefined>): Promise<void> => {
  const failures: string[] = [];
  for (const id of packs) {
    if (!id) continue;
    const res = await deleteCatalogue(id, TestUser.GLOBAL_ADMIN);
    if (res.error) failures.push(`pack ${id}: ${JSON.stringify(res.error.errors)}`);
  }
  await tearDownWalk({ users }).catch((error: Error) => failures.push(error.message));
  if (failures.length > 0) throw new Error(`fixtures could not be removed:\n  ${failures.join('\n  ')}`);
};

/** The roles an organization holds on a Space, read as the platform admin. */
const orgRolesOn = async (spaceId: string, organizationId: string): Promise<string[]> =>
  must(await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { actorType: 'organization' }), `members of ${spaceId}`).members.edges.find(
    e => e.node.actor.id === organizationId
  )?.node.roles ?? [];

/** The visitor (`non.space`) holds no role on the Space: a fixture that would show it more than a stranger is a wrong fixture. */
const expectVisitorHasNoRoleOn = async (spaceId: string): Promise<void> => {
  await TestUserManager.ensure();
  const visitor = TestUserManager.users.nonSpaceMember;
  const members = must(await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { actorType: 'user' }), `members of ${spaceId}`).members.edges;
  expect(members.map(e => e.node.actor.id), 'the visitor must not be a member of the hosted Space').not.toContain(visitor.id);
};

// ===========================================================================
// Block U — user profile
// ===========================================================================
test.describe('Public profile resource tabs — user (client-web#10179)', () => {
  let scenarioA: OrganizationWithSpaceModel | undefined; // an L0 with one L1, hosted by the platform admin
  let u1: ProfileUser | undefined; // leads the L0, owns a PUBLIC Template Pack
  let u2: ProfileUser | undefined; // member of the L0, leads the L1, owns nothing
  let u3: ProfileUser | undefined; // bare
  let packId: string | undefined;

  const PACK = `PT pack ${RUN}`;

  test.beforeAll(async () => {
    test.setTimeout(300_000);
    await TestUserManager.ensure();

    scenarioA = await TestScenarioFactory.createBaseScenario({
      name: `pt-user-${RUN}`,
      space: { ...spaceInput, subspace: { settings: spaceInput.settings } },
    });
    if (!scenarioA.scenarioSetupSucceeded) throw new Error('scenario A set up failed');
    const l0 = scenarioA.space.id;
    const l1 = scenarioA.subspace.id;

    u1 = await seedProfileUser('PT Lead');
    u2 = await seedProfileUser('PT Sublead');
    u3 = await seedProfileUser('PT Bare');

    // U1 leads the L0: a top-level Space admits a user only by invitation, and Lead is then set on the member.
    await addToSpaceByInvitation(l0, u1, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
    must(await setRoles(l0, u1.id, [SpaceRole.MEMBER, SpaceRole.LEAD], TestUser.GLOBAL_ADMIN), 'U1 lead of the L0');
    // U2 is a plain member of the L0 and leads the L1.
    await addToSpaceByInvitation(l0, u2, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
    await addToSubspace(l1, u2.id, [SpaceRole.MEMBER, SpaceRole.LEAD], TestUser.GLOBAL_ADMIN);

    // U1 gets a PUBLIC Template Pack: a new account has no room for one until it holds a plan.
    await grantHarnessPlanTo(u1.accountId);
    // The id is kept before the visibility change, so a failing change still leaves the pack to the tear-down.
    packId = await createPack(u1.accountId, PACK);
    must(await updateCatalogue({ id: packId, searchVisibility: SearchVisibility.Public }, TestUser.GLOBAL_ADMIN), `${PACK} PUBLIC`);

    // Precondition read-backs: fail fast and clearly.
    expect(await packVisibility(packId), 'U1 pack must be PUBLIC: it defaults to ACCOUNT').toBe('PUBLIC');
    expect(await readRolesOf(l0, u1.id, TestUser.GLOBAL_ADMIN), 'U1 must lead the L0').toContain(SpaceRole.LEAD);
    const u2OnL0 = await readRolesOf(l0, u2.id, TestUser.GLOBAL_ADMIN);
    expect(u2OnL0, 'U2 must be a member of the L0').toContain(SpaceRole.MEMBER);
    expect(u2OnL0, 'U2 must NOT lead the L0').not.toContain(SpaceRole.LEAD);
    expect(await readRolesOf(l1, u2.id, TestUser.GLOBAL_ADMIN), 'U2 must lead the L1').toContain(SpaceRole.LEAD);
    for (const space of [l0, l1]) {
      expect(await readRolesOf(space, u3.id, TestUser.GLOBAL_ADMIN), 'U3 must hold no role on the scenario Spaces').toEqual([]);
    }
    await expectVisitorHasNoRoleOn(l0);
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    // The scenario Space stays (run-unique names).
    await tearDownProfileUsers([packId], [u1, u2, u3]);
  });

  /** S1 on U1's profile, for any viewer who can see Other Resources. */
  const walkLeadWithPack = async (page: Page): Promise<void> => {
    const user = u1!;
    const l0Name = scenarioA!.space.about.profile.displayName;
    const labels = [TAB.user.leading, TAB.user.memberOf, TAB.user.other];

    await openProfile(page, `/user/${user.handle}`, user.displayName);

    // Order + presence + absence (incl. the old "Resources Hosted") in one oracle.
    await expect(tabs(page)).toHaveText(labels);
    await expect(tab(page, TAB.oldName)).toHaveCount(0);
    await expectSelected(page, labels, TAB.user.leading);
    await expect(text(page, l0Name)).toBeVisible();

    // Member Of is present although empty: a Space the user leads is listed only under Leading.
    await tab(page, TAB.user.memberOf).click();
    await expect(tab(page, TAB.user.memberOf)).toHaveAttribute('aria-selected', 'true');
    await expect(text(page, EMPTY_USER_MEMBERSHIP)).toBeVisible();

    await tab(page, TAB.user.other).click();
    await expect(tab(page, TAB.user.other)).toHaveAttribute('aria-selected', 'true');
    await expect(h3(page, 'Template Packs')).toBeVisible();
    await expect(h4(page, PACK)).toBeVisible();
    // Regression guard (R5): the pack is listed under its own heading, never as a Space.
    await expect(h3(page, 'Spaces')).toHaveCount(0);
  };

  test('PT-1 — a user who leads and owns a pack sees Leading, Member Of, Other Resources; lands on Leading', async ({ page }) => {
    await walkLeadWithPack(page);
  });

  test('PT-1o — the same user on their OWN profile sees Leading, Member Of, Other Resources; lands on Leading', async ({
    browser,
  }) => {
    await asViewer(browser, u1!.email, walkLeadWithPack);
  });

  /** S2 on U3's profile: Leading and Other Resources are hidden, not shown empty. */
  const walkBare = async (page: Page): Promise<void> => {
    await openProfile(page, `/user/${u3!.handle}`, u3!.displayName);
    // The tablist rendering with exactly one tab is the positive control.
    await expect(tabs(page)).toHaveText([TAB.user.memberOf]);
    await expect(tab(page, TAB.user.memberOf)).toHaveAttribute('aria-selected', 'true');
    await expect(text(page, EMPTY_USER_MEMBERSHIP)).toBeVisible();
  };

  // PT-1 is the positive twin for this same viewer.
  test('PT-2 — a user who leads nothing and owns nothing sees only Member Of, selected and empty', async ({ page }) => {
    await walkBare(page);
  });

  // AC5 for the owner's full view: PT-1o is the positive twin (the owner of a pack sees Other Resources).
  test('PT-2o — the same bare user on their OWN profile sees only Member Of: Other Resources stays hidden although this viewer could see it', async ({
    browser,
  }) => {
    await asViewer(browser, u3!.email, walkBare);
  });

  test('PT-3 — a user who leads only a subspace sees Leading and Member Of; the L1 under Leading, the L0 under Member Of', async ({
    page,
  }) => {
    const user = u2!;
    const l0Name = scenarioA!.space.about.profile.displayName;
    const l1Name = scenarioA!.subspace.about.profile.displayName;
    const labels = [TAB.user.leading, TAB.user.memberOf];

    await openProfile(page, `/user/${user.handle}`, user.displayName);

    await expect(tabs(page)).toHaveText(labels);
    await expectSelected(page, labels, TAB.user.leading);
    await expect(text(page, l1Name)).toBeVisible();

    await tab(page, TAB.user.memberOf).click();
    await expect(tab(page, TAB.user.memberOf)).toHaveAttribute('aria-selected', 'true');
    await expect(text(page, l0Name)).toBeVisible();
    await expect(text(page, EMPTY_USER_MEMBERSHIP)).toHaveCount(0);
  });
});

// ===========================================================================
// Block O — organisation profile
// ===========================================================================
test.describe('Public profile resource tabs — organisation (client-web#10179)', () => {
  let scenarioB: OrganizationWithSpaceModel | undefined; // leads (host), pack + hub
  let scenarioC: OrganizationWithSpaceModel | undefined; // member only, VC
  let orgD: { id: string; nameID: string; displayName: string } | undefined; // bare
  let orgAdmin: WalkUser | undefined; // plain user, Admin of orgs B, C and D
  const resources: { packId?: string; hubId?: string; vcId?: string } = {};

  const PACK = `PT org pack ${RUN}`;
  const HUB = `PT hub ${RUN}`;
  const VC = `PT VC ${RUN}`;

  test.beforeAll(async () => {
    test.setTimeout(300_000);
    await TestUserManager.ensure();

    // Org B: full. Its account hosts its Space (and so leads it), and owns a PUBLIC pack and a hub.
    scenarioB = await seedOrganizationHostedScenario({ name: `pt-orgfull-${RUN}`, space: spaceInput });
    const orgB = scenarioB.organization;
    expect(await orgRolesOn(scenarioB.space.id, orgB.id), 'org B (host) must lead its L0').toContain('lead');
    resources.packId = await createPack(orgB.accountId, PACK, SearchVisibility.Public);
    expect(await packVisibility(resources.packId), 'org B pack must be PUBLIC: it defaults to ACCOUNT').toBe('PUBLIC');
    const hub = must(
      await createInnovationHub(orgB.accountId, { displayName: HUB, subdomain: `pt-${RUN}`.toLowerCase() }, TestUser.GLOBAL_ADMIN),
      'create hub on org B account'
    );
    resources.hubId = hub.createCatalogue.id;

    // Org C: member, not lead, owns a PUBLIC, listed VC.
    scenarioC = await seedOrganizationHostedScenario({ name: `pt-orgvc-${RUN}`, space: spaceInput }, { lead: false });
    const orgC = scenarioC.organization;
    const rolesC = await orgRolesOn(scenarioC.space.id, orgC.id);
    expect(rolesC, 'org C must NOT lead its L0 after the host Lead was taken away').not.toContain('lead');
    expect(rolesC, 'org C must still be a member of its L0').toContain('member');
    const vc = must(await createAgent(orgC.accountId, { displayName: VC }, TestUser.GLOBAL_ADMIN), 'create VC on org C account');
    resources.vcId = vc.createAgent.node.id;
    must(
      await updateAgent({ id: resources.vcId, searchVisibility: SearchVisibility.Public, listed: true }, TestUser.GLOBAL_ADMIN),
      'org C VC PUBLIC'
    );
    expect(await agentVisibility(resources.vcId), 'org C VC must be PUBLIC: it defaults to ACCOUNT').toMatchObject({
      searchVisibility: 'PUBLIC',
    });

    // A plain user who administers orgs B, C and D: holds UPDATE on each, which is what lets the server resolve the
    // account for them. No platform privilege and no Space role of their own (a fresh user holds none).
    orgAdmin = await registerWalkUser('PT Orgadmin');

    // Org D: bare.
    const d = await createTestOrganization({ displayName: `PT bare org ${RUN}` });
    orgD = { id: d.id, nameID: d.nameID, displayName: d.displayName };
    for (const org of [orgB, orgC, orgD]) {
      await addOrganizationAssociate(org.id, orgAdmin, [OrganizationRole.ADMIN]);
    }
    expect(
      must(await readOrganization(orgD.id, TestUser.GLOBAL_ADMIN), 'org D').node?.spacesMemberOf,
      'org D must hold no Space role'
    ).toEqual([]);
    // The visitor holds no role on the hosted Spaces.
    await expectVisitorHasNoRoleOn(scenarioB.space.id);
    await expectVisitorHasNoRoleOn(scenarioC.space.id);
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    // An organization that hosts a Space cannot be parked (ACCOUNT_DELETION_BLOCKED), so B and C stay (run-unique names); org D and the
    // user go.
    await tearDownWalk({ organizations: [orgD], users: [orgAdmin] });
  });

  /** S4 on org B's profile, for any viewer who can see Other Resources. */
  const walkOrgFull = async (page: Page, options: { hub: boolean } = { hub: true }): Promise<void> => {
    const org = scenarioB!.organization;
    const l0Name = scenarioB!.space.about.profile.displayName;
    const labels = [TAB.org.leading, TAB.org.memberOf, TAB.org.other];

    await openProfile(page, `/organization/${org.nameId}`, org.profile.displayName);

    await expect(tabs(page)).toHaveText(labels);
    await expect(tab(page, TAB.oldName)).toHaveCount(0);
    await expectSelected(page, labels, TAB.org.leading);
    await expect(text(page, l0Name)).toBeVisible();

    // All Memberships is present although empty.
    await tab(page, TAB.org.memberOf).click();
    await expect(tab(page, TAB.org.memberOf)).toHaveAttribute('aria-selected', 'true');
    await expect(text(page, EMPTY_ORG_MEMBERSHIP)).toBeVisible();

    await tab(page, TAB.org.other).click();
    await expect(tab(page, TAB.org.other)).toHaveAttribute('aria-selected', 'true');
    // Positive controls first, then the absences they make meaningful.
    await expect(h3(page, 'Template Packs')).toBeVisible();
    await expect(h4(page, PACK)).toBeVisible();
    // The hub is the visitor's open question (PT-4h): only the viewers that are shown it assert it here.
    if (options.hub) {
      await expect(h3(page, 'Custom Homepages')).toBeVisible();
      await expect(h4(page, HUB)).toBeVisible();
    }
    // Regression guard: B's account HOSTS this Space, which the Other Resources tab once listed here under "Spaces".
    await expect(h3(page, 'Spaces')).toHaveCount(0);
    await expect(text(page, l0Name)).toHaveCount(0);
    // Sub-sections are conditional: no VC was seeded for B.
    await expect(h3(page, 'Virtual Contributors')).toHaveCount(0);
  };

  test('PT-4 — an organisation that leads and owns a pack and a hub sees three tabs; Other Resources holds no Spaces', async ({
    page,
  }) => {
    // Everything but the hub: whether a visitor is shown the hub is PT-4h.
    await walkOrgFull(page, { hub: false });
  });

  test('PT-4h — a registered visitor is shown the organisation hub under Custom Homepages', async ({ page }) => {
    await openProfile(page, `/organization/${scenarioB!.organization.nameId}`, scenarioB!.organization.profile.displayName);
    await tab(page, TAB.org.other).click();
    await expect(h3(page, 'Custom Homepages')).toBeVisible();
    await expect(h4(page, HUB)).toBeVisible();
  });

  test("PT-4o — the organisation's own admin sees three tabs on its profile; Other Resources holds no Spaces", async ({
    browser,
  }) => {
    await asViewer(browser, orgAdmin!.email, walkOrgFull);
  });

  test('PT-5 — an organisation with nothing sees only All Memberships, selected and empty', async ({ page }) => {
    await openProfile(page, `/organization/${orgD!.nameID}`, orgD!.displayName);

    // PT-4 and PT-6 are the positive twins for this same viewer.
    await expect(tabs(page)).toHaveText([TAB.org.memberOf]);
    await expect(tab(page, TAB.org.memberOf)).toHaveAttribute('aria-selected', 'true');
    await expect(text(page, EMPTY_ORG_MEMBERSHIP)).toBeVisible();
  });

  // AC5 for the organisation case, with the owner's full view (PT-4o / PT-6o are the positive twins).
  test("PT-5o — the bare organisation's own admin sees only All Memberships: Other Resources stays hidden although this viewer could see it", async ({
    browser,
  }) => {
    await asViewer(browser, orgAdmin!.email, async page => {
      await openProfile(page, `/organization/${orgD!.nameID}`, orgD!.displayName);
      await expect(tabs(page)).toHaveText([TAB.org.memberOf]);
      await expect(tab(page, TAB.org.memberOf)).toHaveAttribute('aria-selected', 'true');
      await expect(text(page, EMPTY_ORG_MEMBERSHIP)).toBeVisible();
    });
  });

  /** S6 on org C's profile, for any viewer who can see Other Resources. */
  const walkOrgMemberWithVc = async (page: Page): Promise<void> => {
    const org = scenarioC!.organization;
    const l0Name = scenarioC!.space.about.profile.displayName;
    const labels = [TAB.org.memberOf, TAB.org.other];

    await openProfile(page, `/organization/${org.nameId}`, org.profile.displayName);

    await expect(tabs(page)).toHaveText(labels);
    await expectSelected(page, labels, TAB.org.memberOf);
    await expect(text(page, l0Name)).toBeVisible();

    await tab(page, TAB.org.other).click();
    await expect(tab(page, TAB.org.other)).toHaveAttribute('aria-selected', 'true');
    await expect(h3(page, 'Virtual Contributors')).toBeVisible();
    await expect(text(page, VC)).toBeVisible();
    // Regression guard: C's account hosts this Space but does not lead it.
    await expect(h3(page, 'Spaces')).toHaveCount(0);
    await expect(text(page, l0Name)).toHaveCount(0);
  };

  test('PT-6 — an organisation that is a member, not a lead, and owns a VC lands on All Memberships; Other Resources shows the VC and not the hosted Space', async ({
    page,
  }) => {
    await walkOrgMemberWithVc(page);
    // The card links to the VC's profile (the server's own url for it, not a rebuilt one).
    const vcUrl = (must(await readAgentCard(resources.vcId!, TestUser.GLOBAL_ADMIN), 'VC card').node as { url?: string | null } | null)?.url;
    expect(vcUrl, 'the server knows the VC url').toBeTruthy();
    await expect(page.getByRole('link', { name: VC })).toHaveAttribute(
      'href',
      new RegExp(`${vcUrl!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
    );
  });

  test("PT-6o — the organisation's own admin lands on All Memberships; Other Resources shows the VC and not the hosted Space", async ({
    browser,
  }) => {
    await asViewer(browser, orgAdmin!.email, walkOrgMemberWithVc);
  });
});

// ===========================================================================
// Block V — visibility tiers and the guest notice (organisation profile)
// ===========================================================================
// One organisation account holds a PUBLIC, an ACCOUNT and a HIDDEN pack and an ACCOUNT VC that is listed in the store.
// Each viewer tier sees its own slice: an unrelated registered visitor PUBLIC only (the store listing does not count), an
// associate PUBLIC + ACCOUNT, an admin everything. A guest sees the sign-up notice instead of any resource, whether the
// organisation owns anything or not. Org G owns only an ACCOUNT and a HIDDEN pack, so a visitor gets no Other Resources
// tab there at all.
test.describe('Public profile resource tabs — visibility tiers', () => {
  let scenarioE: OrganizationWithSpaceModel | undefined; // org E: member only, the tier fixtures
  let associateE: WalkUser | undefined; // associate of org E only
  let adminE: WalkUser | undefined; // associate + admin of org E
  let orgF: { id: string; nameID: string; displayName: string } | undefined; // bare
  let orgG: { id: string; nameID: string; displayName: string } | undefined; // ACCOUNT + HIDDEN pack only
  let u4: ProfileUser | undefined; // owns an ACCOUNT pack on their own account, holds no Space role
  let packAccount4Id: string | undefined;
  const ids: { packs: string[]; vc?: string } = { packs: [] };

  const PACK_PUBLIC = `PT pack public ${RUN}`;
  const PACK_ACCOUNT = `PT pack account ${RUN}`;
  const PACK_HIDDEN = `PT pack hidden ${RUN}`;
  const VC_ACCOUNT = `PT VC account ${RUN}`;
  const PACK_ACCOUNT_4 = `PT pack account4 ${RUN}`;
  const PACK_ACCOUNT_G = `PT pack accountG ${RUN}`;
  const PACK_HIDDEN_G = `PT pack hiddenG ${RUN}`;

  const guestNotice = (page: Page, organization: string): Locator =>
    page.getByText(`Sign up on Alkemio to see the resources hosted by ${organization}`);

  /**
   * Records whether the guest notice for one organisation ever enters the DOM of the next document `page` loads. The
   * observer is installed before any page script runs and inspects every inserted node, so a notice rendered for a
   * single frame while the sign-in state loads is caught, although no locator could ever see it. It matches the
   * notice's sign-up link by the organisation's name in the surrounding text or its nameID in the return URL, so it does
   * not depend on the UI language. Returns a reader.
   */
  const recordGuestNotice = async (
    page: Page,
    org: { displayName: string; nameID: string }
  ): Promise<() => Promise<boolean>> => {
    await page.addInitScript(({ displayName, nameID }) => {
      const state = window as unknown as { __guestNoticeSeen?: boolean };
      state.__guestNoticeSeen = false;
      const isNotice = (link: Element): boolean =>
        (link.getAttribute('href') ?? '').includes(nameID) || !!link.parentElement?.textContent?.includes(displayName);
      const scan = (node: Node): void => {
        if (!(node instanceof Element)) return;
        const links = node.matches('a[href*="sign_up"]') ? [node] : Array.from(node.querySelectorAll('a[href*="sign_up"]'));
        if (links.some(isNotice)) state.__guestNoticeSeen = true;
      };
      new MutationObserver(records => {
        for (const record of records) record.addedNodes.forEach(scan);
      }).observe(document, { childList: true, subtree: true });
    }, org);
    return () =>
      page.evaluate(() => (window as unknown as { __guestNoticeSeen?: boolean }).__guestNoticeSeen === true);
  };

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    await TestUserManager.ensure();

    // Org E holds no lead: its Space is only the VC's body of knowledge.
    scenarioE = await seedOrganizationHostedScenario({ name: `pt-tiers-${RUN}`, space: spaceInput }, { lead: false });
    const orgE = scenarioE.organization;

    ids.packs.push(await createPack(orgE.accountId, PACK_PUBLIC, SearchVisibility.Public));
    // Left at the ACCOUNT default; read back below.
    const packAccountId = await createPack(orgE.accountId, PACK_ACCOUNT);
    ids.packs.push(packAccountId);
    const packHiddenId = await createPack(orgE.accountId, PACK_HIDDEN, SearchVisibility.Hidden);
    ids.packs.push(packHiddenId);

    const vc = must(await createAgent(orgE.accountId, { displayName: VC_ACCOUNT }, TestUser.GLOBAL_ADMIN), 'create VC on org E account');
    ids.vc = vc.createAgent.node.id;
    // Listed in the store, which must NOT make it visible to a visitor.
    must(
      await updateAgent({ id: ids.vc, searchVisibility: SearchVisibility.Account, listed: true }, TestUser.GLOBAL_ADMIN),
      'org E VC ACCOUNT + listed'
    );

    associateE = await registerWalkUser('PT Associate');
    await addOrganizationAssociate(orgE.id, associateE);
    adminE = await registerWalkUser('PT Admin E');
    await addOrganizationAssociate(orgE.id, adminE, [OrganizationRole.ADMIN]);

    // U4: a user whose only resource is a pack left at the ACCOUNT default.
    u4 = await seedProfileUser('PT Owner4');
    await grantHarnessPlanTo(u4.accountId);
    packAccount4Id = await createPack(u4.accountId, PACK_ACCOUNT_4);

    // Org F: bare.
    const f = await createTestOrganization({ displayName: `PT bare org F ${RUN}` });
    orgF = { id: f.id, nameID: f.nameID, displayName: f.displayName };

    // Org G: no Space role, and only packs a visitor may not see.
    const g = await createTestOrganization({ displayName: `PT nonpublic org G ${RUN}` });
    orgG = { id: g.id, nameID: g.nameID, displayName: g.displayName };
    const orgGAccount = must(await readOrganization(g.id, TestUser.GLOBAL_ADMIN), 'org G').node?.account?.id;
    if (!orgGAccount) throw new Error('org G has no account');
    await grantHarnessPlanTo(orgGAccount);
    // Left at the ACCOUNT default; read back below.
    const packAccountGId = await createPack(orgGAccount, PACK_ACCOUNT_G);
    const packHiddenGId = await createPack(orgGAccount, PACK_HIDDEN_G, SearchVisibility.Hidden);
    ids.packs.push(packAccountGId, packHiddenGId);

    // Precondition read-backs: fail fast and clearly.
    expect(await orgRolesOn(scenarioE.space.id, orgE.id), 'org E must NOT lead its L0').not.toContain('lead');
    expect(await orgRolesOn(scenarioE.space.id, orgE.id), 'org E must still be a member of its L0').toContain('member');
    expect(await packVisibility(ids.packs[0])).toBe('PUBLIC');
    expect(await packVisibility(packAccountId), 'a new pack must default to ACCOUNT').toBe('ACCOUNT');
    expect(await packVisibility(packHiddenId)).toBe('HIDDEN');
    expect(await agentVisibility(ids.vc), 'org E VC must be ACCOUNT and listed in the store').toMatchObject({
      searchVisibility: 'ACCOUNT',
      listed: true,
    });
    expect(await packVisibility(packAccount4Id), 'U4 pack must default to ACCOUNT').toBe('ACCOUNT');
    expect(await packVisibility(packAccountGId), 'org G pack must default to ACCOUNT').toBe('ACCOUNT');
    expect(await packVisibility(packHiddenGId)).toBe('HIDDEN');
    expect(
      must(await readOrganization(g.id, TestUser.GLOBAL_ADMIN), 'org G').node?.spacesMemberOf,
      'org G must hold no Space role'
    ).toEqual([]);
    await expectVisitorHasNoRoleOn(scenarioE.space.id);
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    // Org E hosts a Space and stays (run-unique names); F, G and the two users go. G still owns two packs, which block
    // parking: they are removed first.
    await tearDownWalk({ organizations: [orgF], users: [associateE, adminE] });
    await tearDownProfileUsers([packAccount4Id], [u4]);
  });

  /** Opens org E's profile on its Other Resources tab. */
  const openOrgEOtherResources = async (page: Page): Promise<void> => {
    const org = scenarioE!.organization;
    await openProfile(page, `/organization/${org.nameId}`, org.profile.displayName);
    await tab(page, TAB.org.other).click();
    await expect(tab(page, TAB.org.other)).toHaveAttribute('aria-selected', 'true');
  };

  /**
   * Collects the GraphQL error messages the page receives. The returned reader waits for every response body still being
   * parsed, so an error that arrives just before the assertion is not missed.
   */
  const trackGraphqlErrors = (page: Page): (() => Promise<string[]>) => {
    const errors: string[] = [];
    const pending: Promise<void>[] = [];
    page.on('response', res => {
      if (!res.url().includes('graphql')) return;
      pending.push(
        res
          .json()
          .catch(() => undefined)
          .then(body => {
            if (Array.isArray(body?.errors) && body.errors.length > 0) {
              errors.push(JSON.stringify(body.errors.map((e: { message: string }) => e.message)));
            }
          })
      );
    });
    return async () => {
      await Promise.allSettled(pending);
      return errors;
    };
  };

  /** Asserts the guest notice and its sign-up link back to `profilePath`. */
  const expectGuestNotice = async (page: Page, organization: string, profilePath: string): Promise<void> => {
    const notice = guestNotice(page, organization);
    await expect(notice).toBeVisible();
    const href = await notice.getByRole('link', { name: 'Sign up', exact: true }).getAttribute('href');
    expect(href, 'the notice must link to sign-up').toBeTruthy();
    const signUp = new URL(href!, baseUrl);
    expect(signUp.pathname).toBe('/sign_up');
    expect(decodeURI(signUp.searchParams.get('returnUrl') ?? ''), 'sign-up must return to the profile').toContain(profilePath);
    await expect(tab(page, TAB.org.memberOf)).toBeVisible();
    await expect(tab(page, TAB.org.other)).toHaveCount(0);
  };

  test('PT-7 @forge-acceptance — an unrelated registered visitor sees only the PUBLIC pack: no ACCOUNT or HIDDEN pack, no VC despite its store listing, no guest notice', async ({
    page,
  }) => {
    const org = scenarioE!.organization;
    const readErrors = trackGraphqlErrors(page);
    const noticeEverShown = await recordGuestNotice(page, { displayName: org.profile.displayName, nameID: org.nameId });
    await openProfile(page, `/organization/${org.nameId}`, org.profile.displayName);
    await expect(tabs(page)).toHaveText([TAB.org.memberOf, TAB.org.other]);

    await tab(page, TAB.org.other).click();
    await expect(tab(page, TAB.org.other)).toHaveAttribute('aria-selected', 'true');
    // Positive control first, then the absences it makes meaningful.
    await expect(h4(page, PACK_PUBLIC)).toBeVisible();
    await expect(h4(page, PACK_ACCOUNT)).toHaveCount(0);
    await expect(h4(page, PACK_HIDDEN)).toHaveCount(0);
    await expect(h3(page, 'Virtual Contributors')).toHaveCount(0);
    await expect(text(page, VC_ACCOUNT)).toHaveCount(0);
    await expect(guestNotice(page, org.profile.displayName)).toHaveCount(0);
    // US4-AS4: not even briefly while the sign-in state was still loading. PT-10 is the positive control: the same
    // recorder fires for a guest.
    expect(await noticeEverShown(), 'the guest notice must never render for a signed-in visitor').toBe(false);
    expect(await readErrors(), 'the profile must load without GraphQL errors').toEqual([]);
  });

  test('PT-8 — an associate who holds no Space role sees the PUBLIC and ACCOUNT packs and the ACCOUNT VC card, not the HIDDEN pack', async ({
    browser,
  }) => {
    await asViewer(browser, associateE!.email, async page => {
      const readErrors = trackGraphqlErrors(page);
      await openOrgEOtherResources(page);
      await expect(h4(page, PACK_PUBLIC)).toBeVisible();
      await expect(h4(page, PACK_ACCOUNT)).toBeVisible();
      await expect(h3(page, 'Virtual Contributors')).toBeVisible();
      // The card renders for a viewer who cannot open the VC itself.
      await expect(h4(page, VC_ACCOUNT)).toBeVisible();
      await expect(h4(page, PACK_HIDDEN)).toHaveCount(0);
      expect(await readErrors(), 'the profile must load without GraphQL errors').toEqual([]);
    });
  });

  test('PT-9 — an organisation admin sees the PUBLIC and ACCOUNT packs and the VC (the HIDDEN pack is PT-9h)', async ({ browser }) => {
    await asViewer(browser, adminE!.email, async page => {
      const readErrors = trackGraphqlErrors(page);
      await openOrgEOtherResources(page);
      await expect(h4(page, PACK_PUBLIC)).toBeVisible();
      await expect(h4(page, PACK_ACCOUNT)).toBeVisible();
      await expect(h3(page, 'Virtual Contributors')).toBeVisible();
      await expect(h4(page, VC_ACCOUNT)).toBeVisible();
      expect(await readErrors(), 'the profile must load without GraphQL errors').toEqual([]);
    });
  });

  test('PT-9h — an organisation admin also sees the HIDDEN pack', async ({ browser }) => {
    await asViewer(browser, adminE!.email, async page => {
      await openOrgEOtherResources(page);
      await expect(h4(page, PACK_HIDDEN)).toBeVisible();
    });
  });

  test('PT-12 — a user whose only resource is an ACCOUNT pack shows a visitor Member Of only; the owner still sees Other Resources', async ({
    page,
    browser,
  }) => {
    const user = u4!;
    // Positive twin: the owner's full view lists the pack.
    await asViewer(browser, user.email, async ownerPage => {
      await openProfile(ownerPage, `/user/${user.handle}`, user.displayName);
      await expect(tabs(ownerPage)).toHaveText([TAB.user.memberOf, TAB.user.other]);
      await tab(ownerPage, TAB.user.other).click();
      await expect(h4(ownerPage, PACK_ACCOUNT_4)).toBeVisible();
    });

    await openProfile(page, `/user/${user.handle}`, user.displayName);
    await expect(tabs(page)).toHaveText([TAB.user.memberOf]);
    await expect(tab(page, TAB.user.other)).toHaveCount(0);
  });

  test('PT-13 — an organisation whose account owns only an ACCOUNT and a HIDDEN pack shows a visitor no Other Resources tab', async ({
    page,
  }) => {
    await openProfile(page, `/organization/${orgG!.nameID}`, orgG!.displayName);
    await expect(tabs(page)).toHaveText([TAB.org.memberOf]);
    await expect(tab(page, TAB.org.other)).toHaveCount(0);
  });

  test('PT-10 @forge-acceptance — a guest sees the sign-up notice and no Other Resources, on an organisation with resources and on a bare one alike', async ({
    browser,
  }) => {
    const guest = await newGuestContext(browser);
    try {
      const page = await guest.newPage();
      const org = scenarioE!.organization;
      const orgEPath = `/organization/${org.nameId}`;
      const noticeEverShown = await recordGuestNotice(page, { displayName: org.profile.displayName, nameID: org.nameId });
      await openProfile(page, orgEPath, org.profile.displayName);
      await expectGuestNotice(page, org.profile.displayName, orgEPath);
      await expect(text(page, PACK_PUBLIC)).toHaveCount(0);
      // Nothing nonpublic is rendered inline either, outside the absent tab.
      await expect(text(page, PACK_ACCOUNT)).toHaveCount(0);
      await expect(text(page, PACK_HIDDEN)).toHaveCount(0);
      await expect(text(page, VC_ACCOUNT)).toHaveCount(0);
      // Positive control for the recorder that PT-7 and PT-11 assert stays silent.
      expect(await noticeEverShown(), 'the recorder sees the guest notice').toBe(true);

      // The notice does not reveal whether the organisation owns anything.
      const orgFPath = `/organization/${orgF!.nameID}`;
      await openProfile(page, orgFPath, orgF!.displayName);
      await expectGuestNotice(page, orgF!.displayName, orgFPath);
    } finally {
      await guest.close();
    }
  });

  test('PT-11 @forge-acceptance — the guest notice goes away once the guest signs in as an associate, and Other Resources appears', async ({
    browser,
  }) => {
    const guest = await newGuestContext(browser);
    try {
      const page = await guest.newPage();
      const org = scenarioE!.organization;
      const orgEPath = `/organization/${org.nameId}`;
      // Re-armed on every document, so after sign-in it reports the reload only.
      const noticeEverShown = await recordGuestNotice(page, { displayName: org.profile.displayName, nameID: org.nameId });
      await openProfile(page, orgEPath, org.profile.displayName);
      await expect(guestNotice(page, org.profile.displayName)).toBeVisible();

      await signIn(page, associateE!.email);
      await openProfile(page, orgEPath, org.profile.displayName);
      await expect(tab(page, TAB.org.other)).toBeVisible();
      await expect(guestNotice(page, org.profile.displayName)).toHaveCount(0);
      await tab(page, TAB.org.other).click();
      await expect(h4(page, PACK_PUBLIC)).toBeVisible();
      // US4-AS4 for the viewer who just signed in, in the same tab.
      expect(await noticeEverShown(), 'the guest notice must not flash on the signed-in reload').toBe(false);
    } finally {
      await guest.close();
    }
  });
});
