// story: client-web#10344 "Spaces callout: allow selecting other spaces from
// the same account in custom selection" (server#6667 + client-web#10430,
// workspace#084-spaces-callout-account-scope).
//
// The browser half of the feature's verification, persisted: the forge walks
// (US1 10/10, US2 3/3) ran once against the author's stack and were never
// committed. The account BOUNDARY is split: what the browser can reach is
// here — the stale path after an account transfer (US5-AS8: the card drops,
// the editor marks the entry "No longer available", the save omits it) and
// the create-dialog gate that keeps the SPACES framing from a member
// (US5-AS9). The server-only half — a foreign-account id REJECTED on create
// and on update (AC4), which no picker can send — stays in the API spec
// test-suites#675 `callout/spaces-selection-account-scope.it-spec.ts`.
//
// Fixture (spec §US2 "Independent Test", one account = the scenario
// organisation's): host L0 A (PUBLIC) with A1 → A1a; sibling L0 B (PRIVATE,
// the host admin is a member) with B1 (PUBLIC, named like A1 to force the
// chip's "in <parent>" context); L0 C (PRIVATE, the host admin is NOT a
// member — the candidate the picker must withhold), and B2 (PRIVATE under B;
// the host admin becomes its member only inside US5-AS6, which proves that
// membership of the private L0 alone does not reach its private subspaces).
// Four callouts on A: `pick` (AUTO, the admin curates it in the browser),
// `mixed` {A1a, B, B1}, `withheld` {B, B1} and `priv` (AUTO, curated to {B2}
// in US5-AS6). Three viewers: the host admin (member of A and B), a member of
// A only, and an anonymous visitor. US5-AS7 adds A2 (PRIVATE under A), a
// `matrix` post selecting {A1, A2, B, B1, B2}, and three more viewers: an
// admin of BOTH A and B, a member of B only, and a registered non-member.

import {
  type Browser,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  HARNESS_ACCOUNT_PLAN,
  addToSpaceByInvitation,
  addToSubspace,
  assignPlan,
  readPlans,
  SpaceRole,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateSpaceSettings,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import {
  readAccountSpaceCandidates,
  readSpacesPost,
  transferToAccount,
} from '@alkemio/tests-lib/domain/subspaces-post';
import {
  createPersonaTest,
  ensurePersonaState,
} from '../fixtures/authenticated-session.fixture';
import { grantCookieConsent } from '../helpers/cookies.helper';
import { must } from '../helpers/lib-actor.helper';
import { createTestOrganization } from '../helpers/organization.helper';
import {
  FIXTURE_ADMIN,
  createFixtureSpace,
  createSpacesPost as createSpacesPostOn,
  findArticleByName,
  readSpacesPostSettings,
} from './subspaces-callout.helpers';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

/*
 * Phoenix port (2026-12-07). Same walk, new carriers:
 * - the account is a run-owned organisation's (created through the API, given the harness account plan so it can
 *   host four top-level spaces); every space and post is created by the platform admin;
 * - a Subspaces post is a post of kind `spaces`: its selection mode is `SpacesContent.settings.selection.mode` and
 *   the selected spaces are the post's `item` references, which Phoenix serves only as the spaces the reader may
 *   READ plus `hasHiddenSpaces`. So "the stored selection" is read as the platform admin, who reads every space of
 *   the fixture (`selectionOf`), and a viewer's cards are that viewer's own read (`renderedIdsFor`);
 * - the picker's candidate set is `spaces(filter: { accountOf: <host> })`, the query the client sends;
 * - a top-level space admits a member by invitation + accept, a subspace by a direct grant to a member of its
 *   parent; an account transfer is `transfer(id, account)`;
 * - nothing can be deleted, so the fixture stays on the stack under run-unique names.
 */
const SpacePrivacyMode = { Public: 'PUBLIC', Private: 'PRIVATE' } as const;
type SpacePrivacyMode = (typeof SpacePrivacyMode)[keyof typeof SpacePrivacyMode];
const GLOBAL: GraphqlActor = FIXTURE_ADMIN;

const ADMIN = 'space.admin@alkem.io';
const MEMBER = 'space.member@alkem.io';
const test = createPersonaTest(ADMIN);
const uid = UniqueIDGenerator.getID();
const shortId = (label: string) => `${label}${uid}`.toLowerCase().slice(0, 24);

// Copy (bundle crd-space, en)
const COPY = {
  manualSwitch: /^(Pick spaces manually|Manual selection)$/,
  search: 'Search spaces in this account',
  clearSearch: 'Clear search',
  hostBadge: 'Post is here',
  inHostTree: 'In this space',
  level: { space: 'Space', subspace: 'Subspace', subsubspace: 'Sub-subspace' },
  path: (level: string, path: string) => `${level} in ${path}`,
  chipsEmpty: 'No spaces picked yet. Search below to add some.',
  selected: (n: number) =>
    n === 1 ? '1 space selected' : `${n} spaces selected`,
  clearSelection: 'Clear selection',
  notice:
    "Some spaces in this overview are not shown because you don't have access to them.",
  save: 'Save',
  // A selected id the candidate set no longer resolves (bundle key
  // forms.selection.noLongerAvailable); the chip never prints the raw id.
  unresolved: 'No longer available',
  // Create Post dialog: the framing radiogroup, its overflow menu and the chips.
  addPost: 'Add Post',
  framingGroup: 'Add to Post',
  moreMenu: 'More to add',
  framing: {
    whiteboard: 'Whiteboard',
    poll: 'Poll',
    subspaces: 'Subspaces',
    contributors: 'Contributors',
    form: 'Form',
  },
} as const;

// B1 reuses A1's name on purpose (US3-AS4).
const NAMES = {
  A: `Acct host A ${uid}`,
  A1: `Community of practice ${uid}`,
  A1a: `Deep A1a ${uid}`,
  B: `Acct sibling B ${uid}`,
  B1: `Community of practice ${uid}`,
  C: `Acct closed C ${uid}`,
  D: `Acct departing D ${uid}`,
  B2: `Closed B2 ${uid}`,
  A2: `Closed A2 ${uid}`,
  pick: `Portfolio pick ${uid}`,
  mixed: `Portfolio mixed ${uid}`,
  withheld: `Portfolio withheld ${uid}`,
  auto: `Portfolio auto ${uid}`,
  priv: `Portfolio private B2 ${uid}`,
  matrix: `Portfolio matrix ${uid}`,
  departing: `Portfolio departing ${uid}`,
};

let accountId = '';
let hostHandle = '';
const ids = {
  A: '',
  A1: '',
  A1a: '',
  A2: '',
  B: '',
  B1: '',
  B2: '',
  C: '',
  D: '',
};
const callouts = {
  pick: '',
  mixed: '',
  withheld: '',
  auto: '',
  priv: '',
  matrix: '',
  departing: '',
};
// Viewers added in US5-AS7 (harness personas; no role on A or B until then).
const BOTH_ADMIN = 'subspace.admin@alkem.io';
const B_MEMBER = 'subspace.member@alkem.io';
const NON_MEMBER = 'non.space@alkem.io';
// The browser legs sign in by e-mail; the API legs act as the same persona.
const PERSONA: Record<string, TestUser> = {
  [ADMIN]: TestUser.SPACE_ADMIN,
  [MEMBER]: TestUser.SPACE_MEMBER,
  [BOTH_ADMIN]: TestUser.SUBSPACE_ADMIN,
  [B_MEMBER]: TestUser.SUBSPACE_MEMBER,
  [NON_MEMBER]: TestUser.NON_SPACE_MEMBER,
};
let spaceAdminId = '';

// ---------------------------------------------------------------------------
// API helpers (global admin)
// ---------------------------------------------------------------------------
const createL0 = async (
  displayName: string,
  handle: string,
  privacy: SpacePrivacyMode
): Promise<{ id: string }> =>
  createFixtureSpace({ account: accountId }, { handle, displayName, privacy });

const createL1 = async (
  parentId: string,
  displayName: string,
  handle: string,
  privacy: SpacePrivacyMode
): Promise<{ id: string }> =>
  createFixtureSpace({ parent: parentId }, { handle, displayName, privacy });

const createSpacesPost = async (
  displayName: string,
  selection?: { mode: 'AUTO' | 'CUSTOM'; selectedIds: string[] }
): Promise<string> => createSpacesPostOn(ids.A, displayName, { selection });

/** The stored selection, read as the platform admin, who reads every space of the fixture. */
const selectionOf = async (
  calloutId: string
): Promise<{ mode: string; selectedIds: string[] }> => {
  const read = await readSpacesPostSettings(calloutId, GLOBAL);
  expect(
    read.hasHiddenSpaces,
    'the platform admin must read every selected space, or this is not the whole selection'
  ).toBe(false);
  return read.selection;
};

/** Top-level space: invitation + accept (Phoenix admits no direct grant there); roles merge with those held. */
const grantL0Roles = async (
  email: string,
  spaceId: string,
  roles: SpaceRole[]
): Promise<void> => {
  const persona = PERSONA[email];
  const user = await TestUserManager.user(persona);
  await addToSpaceByInvitation(
    spaceId,
    { id: user.id, actor: persona },
    roles,
    GLOBAL
  );
};

const renderedIdsFor = async (
  calloutId: string,
  as: GraphqlActor
): Promise<{ ids: string[]; hidden: boolean }> => {
  const read = await readSpacesPostSettings(calloutId, as);
  return { ids: read.servedIds, hidden: read.hasHiddenSpaces };
};

/** The picker's candidate set for a post on A, as `actor` (every page; an error fails the walk). */
const candidateIds = async (actor: GraphqlActor): Promise<string[]> => {
  const out: string[] = [];
  let after: string | undefined;
  do {
    const page = must(
      await readAccountSpaceCandidates(ids.A, actor, after),
      'account space candidates'
    ).spaces;
    out.push(...page.edges.map(e => e.node.id));
    after = page.pageInfo.hasNextPage
      ? (page.pageInfo.endCursor ?? undefined)
      : undefined;
  } while (after);
  return out;
};

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------
const dialog = (page: Page): Locator => page.getByRole('dialog');
/**
 * The post's own block: the innermost element holding both its "Open <title>"
 * link and its collection (a card, or the hidden-spaces notice when nothing
 * renders). Anchoring on the heading alone lands on the heading's wrapper.
 */
const postBlock = (page: Page, title: string): Locator =>
  page
    .locator('div')
    .filter({
      has: page.getByRole('link', { name: `Open ${title}`, exact: true }),
    })
    .filter({
      has: page
        .locator('article')
        .or(page.getByText(COPY.notice, { exact: true })),
    })
    .last();
const esc = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Candidate row = the button whose accessible name reads
 * "<initials> <name> <level sub-line> [badges]". Anchored on the name AND the
 * sub-line so "Space" never matches "Subspace" and a parent's name in a
 * child's path never matches the parent's row.
 */
const row = (page: Page, name: string, subLine?: string): Locator =>
  dialog(page).getByRole('button', {
    name: new RegExp(`^\\S+ ${esc(name)} ${subLine ? esc(subLine) : ''}`),
  });
const chip = (page: Page, removeLabel: string): Locator =>
  dialog(page)
    .getByRole('listitem')
    .filter({
      has: page.getByRole('button', { name: removeLabel, exact: true }),
    });

/**
 * Edit through the post's detail dialog ("Open <title>" → settings → Edit): the
 * path a Space admin has (the feed's inline Settings button is the global
 * admin's). The edit form opens over the detail dialog, so `dialog(page)` is
 * only ever chained to a child locator, never asserted on its own.
 */
const openEdit = async (page: Page, title: string): Promise<void> => {
  await openSpace(page, title);
  await page.getByRole('link', { name: `Open ${title}` }).click();
  await dialog(page).getByRole('button', { name: 'settings' }).click();
  await page.getByRole('menuitem', { name: /edit/i }).click();
  await expect(
    dialog(page).getByRole('switch', { name: COPY.manualSwitch })
  ).toBeVisible({ timeout: 15_000 });
};

const viewAs = async (
  browser: Browser,
  email: string | null,
  walk: (page: Page) => Promise<void>
): Promise<void> => {
  // Playwright Test folds the config's context options (incl. the persona's
  // storage state) into `browser.newContext`, so the visitor must be given an
  // explicitly EMPTY state or it inherits the admin's session.
  const context = await browser.newContext({
    storageState: email
      ? await ensurePersonaState(browser, email)
      : { cookies: [], origins: [] },
    locale: 'en-US',
  });
  try {
    if (!email) await grantCookieConsent(context);
    await walk(await context.newPage());
  } finally {
    await context.close();
  }
};

/**
 * The feed mounts a post's content once its wrapper has been in view for half
 * a second (`LazyCalloutItem` holds a skeleton until `useCalloutInView` fires:
 * `delay: 500`, `trackVisibility`, `triggerOnce`), so a post further down is
 * not in the DOM after navigation. Jumping to the end of a long feed (End key,
 * `scrollIntoView`) is not enough: for an anonymous visitor the posts skipped
 * over stay skeletons for good, as a slow wheel scroll from the top is the only
 * motion that mounted every post in a seven-post feed (measured 2026-10-22).
 * So reveal the way a reader does — wheel down one step per poll tick, with
 * the pointer over the feed, until the heading exists. The tick is at least
 * the mount delay: Playwright's default poll cadence starts at 100 and 250 ms,
 * which could scroll a short post out of view before it ever mounts.
 */
const revealPost = async (page: Page, title: string): Promise<Locator> => {
  const heading = page.getByRole('heading', { name: title, exact: true });
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.mouse.move(viewport.width * 0.55, viewport.height * 0.5);
  await expect
    .poll(
      async () => {
        if ((await heading.count()) === 0) await page.mouse.wheel(0, 350);
        return heading.count();
      },
      { timeout: 60_000, intervals: [600] }
    )
    .toBeGreaterThan(0);
  await heading.scrollIntoViewIfNeeded();
  await expect(heading).toBeVisible();
  return postBlock(page, title);
};

const openSpace = async (page: Page, title: string): Promise<Locator> => {
  await page.goto(`${baseUrl}/${hostHandle}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  return revealPost(page, title);
};

test.describe
  .serial('US5 — Spaces from the whole account in Manual selection (client-web#10344)', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    // The account: a run-owned organisation's, so "the whole account" is exactly this fixture.
    const organization = await createTestOrganization({
      displayName: `acct-scope-ui-${uid}`,
    });
    accountId =
      must(await readOrganization(organization.id, GLOBAL), 'organization')
        .node?.account?.id ?? '';
    expect(accountId, 'the organisation has an account').not.toBe('');
    // A new account has no space slots (createSpace answers ENTITLEMENT); the
    // harness plan gives it room for the four top-level spaces of this walk.
    const plan = must(await readPlans(GLOBAL), 'plans').plans.find(
      p => p.name === HARNESS_ACCOUNT_PLAN
    );
    expect(plan, `plan ${HARNESS_ACCOUNT_PLAN}`).toBeDefined();
    must(
      await assignPlan({ plan: plan!.id, target: accountId }, GLOBAL),
      'assign the harness plan'
    );

    hostHandle = shortId('accta');
    ids.A = (await createL0(NAMES.A, hostHandle, SpacePrivacyMode.Public)).id;
    // US5-AS9's precondition: a member may create posts on A, so the create
    // dialog is reachable for them and the Subspaces chip's absence is the
    // gate, not a closed door.
    must(
      await updateSpaceSettings(ids.A, { allow_callouts: true }, GLOBAL),
      'members may create posts on A'
    );
    await grantL0Roles(ADMIN, ids.A, [SpaceRole.MEMBER, SpaceRole.ADMIN]);
    await grantL0Roles(MEMBER, ids.A, [SpaceRole.MEMBER]);
    spaceAdminId = (await TestUserManager.user(TestUser.SPACE_ADMIN)).id;
    ids.A1 = (
      await createL1(
        ids.A,
        NAMES.A1,
        shortId('accta1'),
        SpacePrivacyMode.Public
      )
    ).id;
    ids.A1a = (
      await createL1(
        ids.A1,
        NAMES.A1a,
        shortId('accta1a'),
        SpacePrivacyMode.Public
      )
    ).id;
    for (const sub of [ids.A1, ids.A1a])
      await addToSubspace(sub, spaceAdminId, [SpaceRole.ADMIN], GLOBAL);

    ids.B = (
      await createL0(NAMES.B, shortId('acctb'), SpacePrivacyMode.Private)
    ).id;
    await grantL0Roles(ADMIN, ids.B, [SpaceRole.MEMBER]);
    ids.B1 = (
      await createL1(
        ids.B,
        NAMES.B1,
        shortId('acctb1'),
        SpacePrivacyMode.Public
      )
    ).id;
    // B2: private under private B. The admin is a member of B, NOT of B2, so
    // B2 is the one row of B's tree the admin cannot read (until US5-AS6).
    ids.B2 = (
      await createL1(
        ids.B,
        NAMES.B2,
        shortId('acctb2'),
        SpacePrivacyMode.Private
      )
    ).id;
    ids.C = (
      await createL0(NAMES.C, shortId('acctc'), SpacePrivacyMode.Private)
    ).id;
    // D is the account's FOURTH top-level space (the one US5-AS8 transfers away).
    ids.D = (
      await createL0(NAMES.D, shortId('acctd'), SpacePrivacyMode.Public)
    ).id;

    callouts.pick = await createSpacesPost(NAMES.pick);
    callouts.mixed = await createSpacesPost(NAMES.mixed, {
      mode: 'CUSTOM',
      selectedIds: [ids.A1a, ids.B, ids.B1],
    });
    callouts.withheld = await createSpacesPost(NAMES.withheld, {
      mode: 'CUSTOM',
      selectedIds: [ids.B, ids.B1],
    });
    callouts.auto = await createSpacesPost(NAMES.auto);
    callouts.priv = await createSpacesPost(NAMES.priv);
    callouts.departing = await createSpacesPost(NAMES.departing, {
      mode: 'CUSTOM',
      selectedIds: [ids.A1a, ids.D],
    });

    // Precondition read-backs: the privilege shape the whole file rests on.
    expect(
      (await renderedIdsFor(callouts.mixed, TestUser.SPACE_ADMIN)).ids.sort()
    ).toEqual([ids.A1a, ids.B, ids.B1].sort());
    const asMember = await renderedIdsFor(
      callouts.mixed,
      TestUser.SPACE_MEMBER
    );
    expect(
      asMember,
      'member of A only must see A1a and be told something is hidden'
    ).toEqual({ ids: [ids.A1a], hidden: true });
    expect(
      (await renderedIdsFor(callouts.mixed, TestUser.SPACE_ADMIN)).ids,
      'B2 is not selected anywhere yet; its existence must not surface'
    ).not.toContain(ids.B2);
  });

  // PHOENIX GAP: spaces and organisations cannot be deleted; the run-unique fixture stays on the stack.

  test('US5-AS1 — the picker lists the whole account with level + path, badges the host and its tree, withholds C, searches, clears with Escape; the saved pick renders exactly B, B1 and A1a', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openEdit(page, NAMES.pick);
    const sw = dialog(page).getByRole('switch', { name: COPY.manualSwitch });
    await sw.click();
    await expect(sw).toBeChecked();
    await expect(
      dialog(page).getByText(COPY.chipsEmpty, { exact: true })
    ).toBeVisible();

    // Empty query: everything the admin can read, with level and ancestor path (US3-AS1/AS2).
    const host = row(page, NAMES.A, COPY.level.space);
    await expect(host).toBeVisible({ timeout: 15_000 });
    await expect(host.getByText(COPY.hostBadge, { exact: true })).toBeVisible();
    await expect(
      row(page, NAMES.A1, COPY.path(COPY.level.subspace, NAMES.A))
    ).toBeVisible();
    await expect(
      row(page, NAMES.A1, COPY.path(COPY.level.subspace, NAMES.A)).getByText(
        COPY.inHostTree,
        { exact: true }
      )
    ).toBeVisible();
    await expect(
      row(
        page,
        NAMES.A1a,
        COPY.path(COPY.level.subsubspace, `${NAMES.A} › ${NAMES.A1}`)
      )
    ).toBeVisible();
    await expect(row(page, NAMES.B, COPY.level.space)).toBeVisible();
    await expect(
      row(page, NAMES.B, COPY.level.space).getByText(COPY.inHostTree, {
        exact: true,
      })
    ).toHaveCount(0);
    await expect(
      row(page, NAMES.B1, COPY.path(COPY.level.subspace, NAMES.B))
    ).toBeVisible();
    // C is in the account but the admin cannot read it: never offered (US2-AS7).
    await expect(dialog(page).getByText(NAMES.C)).toHaveCount(0);

    // Search narrows to name matches (US1-AS3); the clear affordance restores the full list (US3-AS6).
    const search = dialog(page).getByRole('textbox', { name: COPY.search });
    await search.fill('sibling B');
    await expect(row(page, NAMES.B, COPY.level.space)).toBeVisible();
    await expect(row(page, NAMES.A1a)).toHaveCount(0);
    await dialog(page)
      .getByRole('button', { name: COPY.clearSearch, exact: true })
      .click();
    await expect(search).toHaveValue('');
    await expect(row(page, NAMES.A1a)).toBeVisible();

    // Pick B, B1 (its name clashes with A1 → chip carries "in B"), A1a (US3-AS4/AS5).
    await row(page, NAMES.B, COPY.level.space).click();
    await row(page, NAMES.B1, COPY.path(COPY.level.subspace, NAMES.B)).click();
    await row(page, NAMES.A1a).click();
    await expect(chip(page, `Remove ${NAMES.B}`)).toBeVisible();
    await expect(chip(page, `Remove ${NAMES.B1}, in ${NAMES.B}`)).toBeVisible();
    await expect(chip(page, `Remove ${NAMES.A1a}`)).toBeVisible();
    await expect(
      dialog(page).getByText(COPY.selected(3), { exact: true })
    ).toBeVisible();
    await expect(
      dialog(page).getByRole('button', {
        name: COPY.clearSelection,
        exact: true,
      })
    ).toBeVisible();

    await dialog(page)
      .getByRole('button', { name: COPY.save, exact: true })
      .click();
    await expect(
      dialog(page).getByRole('switch', { name: COPY.manualSwitch })
    ).toHaveCount(0, { timeout: 15_000 });
    expect(await selectionOf(callouts.pick)).toEqual({
      mode: 'CUSTOM',
      selectedIds: expect.arrayContaining([ids.B, ids.B1, ids.A1a]),
    });
    expect((await selectionOf(callouts.pick)).selectedIds).toHaveLength(3);

    // The post renders exactly the pick: the admin's own direct subspace A1 is NOT there (US1-AS1).
    const block = await openSpace(page, NAMES.pick);
    await findArticleByName(block, NAMES.B);
    await findArticleByName(block, NAMES.A1a);
    // B1 and A1 share a name: B1's card is the one that is not A1 — count the shared heading once.
    await expect(
      block.locator('article').filter({
        has: page.getByRole('heading', { name: NAMES.B1, exact: true }),
      })
    ).toHaveCount(1);
    await expect(block.locator('article')).toHaveCount(3);
    await expect(block.getByText(COPY.notice, { exact: true })).toHaveCount(0);
  });

  test("US5-AS1b — the host space's own row is disabled and cannot be picked (US1-AS4)", async ({
    page,
  }) => {
    // KNOWN DEFECT, product: the host row carries the badge but stays enabled;
    // a click selects the host itself (chip + "4 spaces selected", save
    // succeeds). Observed 2026-10-19 on develop (client-web 17c1aa6d3).
    // Re-checked 2026-12-07 on the Phoenix client (develop 60a2f211f), skip
    // off, case alone: unchanged. The click presses the row, adds the chip
    // "Remove <host>" and the count reads "4 spaces selected".
    test.skip(
      true,
      'alkem-io/client-web#10439: the host row in the Spaces picker is not disabled and can be picked (084 US1-AS4)'
    );
    test.setTimeout(120_000);
    await openEdit(page, NAMES.mixed);
    const host = row(page, NAMES.A, COPY.level.space);
    await expect(host).toBeVisible({ timeout: 15_000 });
    await expect(host.getByText(COPY.hostBadge, { exact: true })).toBeVisible();
    // Behaviour first (can the host be picked?), then the control's state.
    await host.click({ force: true });
    await expect(
      dialog(page).getByText(COPY.selected(3), { exact: true })
    ).toBeVisible();
    await expect(chip(page, `Remove ${NAMES.A}`)).toHaveCount(0);
    await expect(host).toBeDisabled();
  });

  test('US5-AS1c — Escape in a non-empty search box clears the query and keeps the editor open (US3-AS6)', async ({
    page,
  }) => {
    // KNOWN DEFECT, product: with the editor opened from the post's detail
    // dialog, Escape closes the Edit Post dialog (or raises "Discard your
    // changes?") instead of clearing the query. Observed 2026-10-19 on develop.
    // Re-checked 2026-12-07 on the Phoenix client (develop 60a2f211f), skip
    // off, case alone: unchanged. Escape closed the Edit Post dialog (no
    // prompt this time) and only the post's detail dialog was left.
    test.skip(
      true,
      'alkem-io/client-web#10440: Escape in the Spaces picker search closes the Edit Post dialog instead of clearing the query (084 US3-AS6)'
    );
    test.setTimeout(120_000);
    await openEdit(page, NAMES.mixed);
    const search = dialog(page).getByRole('textbox', { name: COPY.search });
    await expect(row(page, NAMES.A1a)).toBeVisible({ timeout: 15_000 });
    await search.fill('sibling B');
    await expect(row(page, NAMES.A1a)).toHaveCount(0);
    await search.press('Escape');
    // The editor must survive: no "discard changes?" prompt, the picker still there, the query gone.
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(search).toBeVisible();
    await expect(search).toHaveValue('');
    await expect(row(page, NAMES.A1a)).toBeVisible();
  });

  test("US5-AS2 — a new subspace anywhere in the account does not change a manual post (US1-AS2); AUTO keeps the host's own subspaces only (AC8)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await createL1(
      ids.B,
      `Late arrival ${uid}`,
      shortId('acctlate'),
      SpacePrivacyMode.Public
    );

    const pick = await openSpace(page, NAMES.pick);
    await findArticleByName(pick, NAMES.B);
    await expect(pick.locator('article')).toHaveCount(3);
    await expect(pick.getByText(`Late arrival ${uid}`)).toHaveCount(0);

    const auto = await revealPost(page, NAMES.auto);
    await findArticleByName(auto, NAMES.A1);
    await expect(auto.locator('article')).toHaveCount(1);
    await expect(auto.getByText(COPY.notice, { exact: true })).toHaveCount(0);
  });

  test('US5-AS3 — the host admin sees all three cards of the mixed post and no notice (US2-AS1/AS4)', async ({
    page,
  }) => {
    const block = await openSpace(page, NAMES.mixed);
    await findArticleByName(block, NAMES.B);
    await expect(block.locator('article')).toHaveCount(3);
    await expect(block.getByText(COPY.notice, { exact: true })).toHaveCount(0);
  });

  test("US5-AS4 — a member of A only sees A1a's card plus the notice, which names nothing (US2-AS2); the stored ids are not served to them", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    await viewAs(browser, MEMBER, async page => {
      const block = await openSpace(page, NAMES.mixed);
      await findArticleByName(block, NAMES.A1a);
      await expect(block.locator('article')).toHaveCount(1);
      await expect(block.getByText(COPY.notice, { exact: true })).toBeVisible();
      await expect(block.getByText(NAMES.B, { exact: true })).toHaveCount(0);
      await expect(
        block.getByRole('link', { name: /not shown|access/i })
      ).toHaveCount(0);
    });
    // SEC-084-CW-01: a viewer without UPDATE cannot diff selectedIds against the cards.
    // Phoenix port: the legacy server redacted `selectedIds` for this reader;
    // Phoenix has no selectedIds field at all, so the claim is on the whole
    // answer the member gets for the post: the mode (the positive anchor — a
    // failed or empty read cannot pass), A1a, and nowhere B's or B1's id.
    const asMember = must(
      await readSpacesPost(callouts.mixed, TestUser.SPACE_MEMBER),
      'member API read'
    );
    const content = asMember.node?.content;
    expect(content?.settings?.selection?.mode).toBe('custom');
    expect(content?.spaces.map(sp => sp.id)).toEqual([ids.A1a]);
    const raw = JSON.stringify(asMember);
    expect(raw).not.toContain(ids.B);
    expect(raw).not.toContain(ids.B1);
  });

  test('US5-AS5 — an anonymous visitor on the withheld-only post gets no cards, the empty state and the notice (US2-AS3)', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    // Server half first, as the anonymous actor: the flag must be raised and
    // the list empty, so a missing notice is the client's and not the server's.
    expect(
      await renderedIdsFor(callouts.withheld, 'anonymous'),
      'anonymous API read'
    ).toEqual({ ids: [], hidden: true });
    await viewAs(browser, null, async page => {
      const block = await openSpace(page, NAMES.withheld);
      // Positive control that this context really is anonymous.
      await expect(
        page.getByRole('link', { name: /sign in|log in/i }).first()
      ).toBeVisible({ timeout: 15_000 });
      await expect(block.getByText(COPY.notice, { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(block.locator('article')).toHaveCount(0);
      await expect(block.getByText(NAMES.B, { exact: true })).toHaveCount(0);
    });
  });

  test('US5-AS6 — membership of a private sibling does not reach its private subspace: B2 is withheld until the admin joins B2, then offered, saved, rendered to the admin and hidden (with the notice) from a member of A only', async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    // Server half first: the picker's candidate query, as the admin, before the membership change.
    const candidates = (): Promise<string[]> =>
      candidateIds(TestUser.SPACE_ADMIN);
    const before = await candidates();
    expect(before, 'member of B → B and public B1 are candidates').toEqual(
      expect.arrayContaining([ids.B, ids.B1])
    );
    expect(
      before,
      'member of B only → private B2 is not a candidate'
    ).not.toContain(ids.B2);

    // Browser: B's tree lists B and B1, and nothing of B2.
    await openEdit(page, NAMES.priv);
    const sw = dialog(page).getByRole('switch', { name: COPY.manualSwitch });
    await sw.click();
    await expect(sw).toBeChecked();
    await expect(row(page, NAMES.B, COPY.level.space)).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      row(page, NAMES.B1, COPY.path(COPY.level.subspace, NAMES.B))
    ).toBeVisible();
    await expect(dialog(page).getByText(NAMES.B2)).toHaveCount(0);
    const search = dialog(page).getByRole('textbox', { name: COPY.search });
    await search.fill('Closed B2');
    await expect(row(page, NAMES.B, COPY.level.space)).toHaveCount(0);
    await expect(dialog(page).getByText(NAMES.B2)).toHaveCount(0);

    // The admin joins B2 (the platform admin grants the role) → READ on B2.
    await addToSubspace(ids.B2, spaceAdminId, [], GLOBAL);
    expect(await candidates(), 'member of B2 → B2 is a candidate').toContain(
      ids.B2
    );

    // Fresh editor: B2 is offered with its path under B, picked and saved.
    await openEdit(page, NAMES.priv);
    const sw2 = dialog(page).getByRole('switch', { name: COPY.manualSwitch });
    await sw2.click();
    await expect(sw2).toBeChecked();
    const b2Row = row(page, NAMES.B2, COPY.path(COPY.level.subspace, NAMES.B));
    await expect(b2Row).toBeVisible({ timeout: 15_000 });
    await b2Row.click();
    await expect(chip(page, `Remove ${NAMES.B2}`)).toBeVisible();
    await expect(
      dialog(page).getByText(COPY.selected(1), { exact: true })
    ).toBeVisible();
    await dialog(page)
      .getByRole('button', { name: COPY.save, exact: true })
      .click();
    await expect(
      dialog(page).getByRole('switch', { name: COPY.manualSwitch })
    ).toHaveCount(0, { timeout: 15_000 });
    expect(await selectionOf(callouts.priv)).toEqual({
      mode: 'CUSTOM',
      selectedIds: [ids.B2],
    });

    // Rendering follows READ per viewer: the admin gets B2's card, a member of A only gets the notice.
    expect(await renderedIdsFor(callouts.priv, TestUser.SPACE_ADMIN)).toEqual({
      ids: [ids.B2],
      hidden: false,
    });
    expect(await renderedIdsFor(callouts.priv, TestUser.SPACE_MEMBER)).toEqual({
      ids: [],
      hidden: true,
    });
    const block = await openSpace(page, NAMES.priv);
    await findArticleByName(block, NAMES.B2);
    await expect(block.locator('article')).toHaveCount(1);
    await expect(block.getByText(COPY.notice, { exact: true })).toHaveCount(0);
    await viewAs(browser, MEMBER, async memberPage => {
      const memberBlock = await openSpace(memberPage, NAMES.priv);
      await expect(
        memberBlock.getByText(COPY.notice, { exact: true })
      ).toBeVisible({ timeout: 20_000 });
      await expect(memberBlock.locator('article')).toHaveCount(0);
      await expect(
        memberBlock.getByText(NAMES.B2, { exact: true })
      ).toHaveCount(0);
    });
  });

  test('US5-AS7 — viewer matrix on a post selecting {A1, A2, B, B1, B2}: an admin of both L0s reads every private (sub)space, everyone else gets exactly what READ allows plus the notice, and no viewer gets an error', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    // A2: PRIVATE under the public host. Created last so the AUTO/pick counts
    // of the earlier cases are untouched (serial describe).
    ids.A2 = (
      await createL1(
        ids.A,
        NAMES.A2,
        shortId('accta2'),
        SpacePrivacyMode.Private
      )
    ).id;
    // Roles: BOTH_ADMIN administers A and B (admin of an L0 reads its private
    // subspaces through the cascading admin rule); B_MEMBER is a member of B only.
    for (const space of [ids.A, ids.B])
      await grantL0Roles(BOTH_ADMIN, space, [SpaceRole.MEMBER, SpaceRole.ADMIN]);
    await grantL0Roles(B_MEMBER, ids.B, [SpaceRole.MEMBER]);
    const all = [ids.A1, ids.A2, ids.B, ids.B1, ids.B2];
    callouts.matrix = await createSpacesPost(NAMES.matrix, {
      mode: 'CUSTOM',
      selectedIds: all,
    });
    expect((await selectionOf(callouts.matrix)).selectedIds.sort()).toEqual(
      [...all].sort()
    );

    // The expected rows. A1 is public under public A → anyone. B1 is public
    // under PRIVATE B → members of B only. A2 and B2 are private → their own
    // members and their L0's admins.
    const rows: {
      label: string;
      email: string | null;
      as: GraphqlActor;
      ids: string[];
      hidden: boolean;
    }[] = [
      {
        label: 'admin of A and B',
        email: BOTH_ADMIN,
        as: TestUser.SUBSPACE_ADMIN,
        ids: all,
        hidden: false,
      },
      {
        label: 'member of A only',
        email: MEMBER,
        as: TestUser.SPACE_MEMBER,
        ids: [ids.A1],
        hidden: true,
      },
      {
        label: 'member of B only',
        email: B_MEMBER,
        as: TestUser.SUBSPACE_MEMBER,
        ids: [ids.A1, ids.B, ids.B1],
        hidden: true,
      },
      {
        label: 'registered non-member',
        email: NON_MEMBER,
        as: TestUser.NON_SPACE_MEMBER,
        ids: [ids.A1],
        hidden: true,
      },
      {
        label: 'anonymous',
        email: null,
        as: 'anonymous',
        ids: [ids.A1],
        hidden: true,
      },
    ];
    const nameOf = new Map<string, string>([
      [ids.A1, NAMES.A1],
      [ids.A2, NAMES.A2],
      [ids.B, NAMES.B],
      [ids.B1, NAMES.B1],
      [ids.B2, NAMES.B2],
    ]);

    for (const r of rows) {
      // Server half: the per-viewer list and flag, with no GraphQL error
      // (`renderedIdsFor` throws on one).
      const served = await renderedIdsFor(callouts.matrix, r.as);
      expect(served, r.label).toEqual({
        ids: expect.arrayContaining(r.ids),
        hidden: r.hidden,
      });
      expect(served.ids, r.label).toHaveLength(r.ids.length);

      // Browser half: exactly the readable cards, the notice iff something is withheld, no error surface.
      await viewAs(browser, r.email, async page => {
        const block = await openSpace(page, NAMES.matrix);
        await expect(block.locator('article'), r.label).toHaveCount(
          r.ids.length,
          { timeout: 20_000 }
        );
        // A1 and B1 share a name: count headings per distinct name.
        const expectedNames = r.ids.map(id => nameOf.get(id)!);
        for (const name of new Set(expectedNames)) {
          await expect(
            block.getByRole('heading', { name, exact: true }),
            `${r.label}: ${name}`
          ).toHaveCount(expectedNames.filter(n => n === name).length);
        }
        for (const [id, name] of nameOf) {
          if (!r.ids.includes(id) && !expectedNames.includes(name)) {
            await expect(
              block.getByText(name, { exact: true }),
              `${r.label} must not see ${name}`
            ).toHaveCount(0);
          }
        }
        if (r.hidden)
          await expect(
            block.getByText(COPY.notice, { exact: true }),
            r.label
          ).toBeVisible();
        else
          await expect(
            block.getByText(COPY.notice, { exact: true }),
            r.label
          ).toHaveCount(0);
        await expect(
          page.getByText(/something went wrong|unexpected error/i),
          r.label
        ).toHaveCount(0);
      });
    }
  });

  test('US5-AS8 — a selected space transferred to another account drops out of the collection with no notice, the editor marks it "No longer available" without printing its id, and a save omits it (AC7 / US4)', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // (a) Both cards render to the host admin while D is still in the account.
    expect(
      await renderedIdsFor(callouts.departing, TestUser.SPACE_ADMIN)
    ).toEqual({ ids: expect.arrayContaining([ids.A1a, ids.D]), hidden: false });
    const before = await openSpace(page, NAMES.departing);
    await findArticleByName(before, NAMES.D);
    await findArticleByName(before, NAMES.A1a);
    await expect(before.locator('article')).toHaveCount(2);
    await expect(before.getByText(COPY.notice, { exact: true })).toHaveCount(0);

    // (b) D leaves the account: transferred to the host admin's OWN account,
    // where they keep READ on it — so READ cannot be what drops it below.
    const targetAccountId = (await TestUserManager.user(TestUser.SPACE_ADMIN))
      .accountId;
    expect(targetAccountId).not.toBe(accountId);
    const moved = must(
      await transferToAccount(ids.D, targetAccountId, GLOBAL),
      `transfer ${ids.D}`
    );
    expect(moved.transfer.id).toBe(ids.D);
    // Phoenix's `transfer` answers the node only; that D left the account is
    // read from the account itself: it is no longer among A's account spaces.
    const inAccount = await candidateIds(GLOBAL);
    expect(inAccount).toContain(ids.A1a);
    expect(inAccount).not.toContain(ids.D);
    expect(
      await renderedIdsFor(callouts.departing, TestUser.SPACE_ADMIN),
      'the stored id is kept; the read path drops it and does not call it hidden'
    ).toEqual({ ids: [ids.A1a], hidden: false });

    // (c) The card is gone, the sibling stays, no notice, D named nowhere.
    const after = await openSpace(page, NAMES.departing);
    await findArticleByName(after, NAMES.A1a);
    await expect(after.locator('article')).toHaveCount(1);
    await expect(after.getByText(COPY.notice, { exact: true })).toHaveCount(0);
    await expect(after.getByText(NAMES.D, { exact: true })).toHaveCount(0);

    // PHOENIX GAP: the rest of the walk needs the STORED selection, and Phoenix
    // has no read of it. A Subspaces post serves only the selected spaces the
    // reader may READ in the post's own account (schema posts.graphql:
    // `hasHiddenSpaces` is "never stale/deleted/out-of-account"), so once D has
    // left, nothing tells the client that an entry is stale. Seen 2026-12-07
    // with this skip off: the editor lists the one chip "Remove <A1a>" and
    // "1 space selected", no "No longer available". Everything above this
    // line runs and must hold; (d), (e) and the read of the kept id do not run.
    test.skip(
      true,
      'PHOENIX GAP: a Subspaces post\'s stored selection has no read — only the selected spaces the reader may READ in the post\'s account are served, so the editor cannot mark a space that left the account "No longer available" (084 US4 / AC7); the transfer and the dropped card above did run'
    );
    // The stored id is kept: the read path drops it, the selection does not.
    expect((await selectionOf(callouts.departing)).selectedIds.sort()).toEqual(
      [ids.A1a, ids.D].sort()
    );

    // (d) The editor shows A1a by name and the departed entry as "No longer
    // available", removable, never as a raw id; the count still says two.
    await openEdit(page, NAMES.departing);
    await expect(chip(page, `Remove ${NAMES.A1a}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(chip(page, `Remove ${COPY.unresolved}`)).toBeVisible();
    await expect(
      chip(page, `Remove ${COPY.unresolved}`).getByText(COPY.unresolved, {
        exact: true,
      })
    ).toBeVisible();
    await expect(dialog(page).getByText(ids.D)).toHaveCount(0);
    await expect(dialog(page).getByText(NAMES.D, { exact: true })).toHaveCount(
      0
    );
    await expect(
      dialog(page).getByText(COPY.selected(2), { exact: true })
    ).toBeVisible();

    // (e) Save without touching the stale chip: the server omits it (AC7),
    // the editor reopens with A1a alone, and the stored list reads [A1a].
    await dialog(page)
      .getByRole('button', { name: COPY.save, exact: true })
      .click();
    await expect(
      dialog(page).getByRole('switch', { name: COPY.manualSwitch })
    ).toHaveCount(0, { timeout: 15_000 });
    expect(await selectionOf(callouts.departing)).toEqual({
      mode: 'CUSTOM',
      selectedIds: [ids.A1a],
    });
    await openEdit(page, NAMES.departing);
    await expect(chip(page, `Remove ${NAMES.A1a}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(chip(page, `Remove ${COPY.unresolved}`)).toHaveCount(0);
    await expect(
      dialog(page).getByText(COPY.selected(1), { exact: true })
    ).toBeVisible();
  });

  test('US5-AS9 — the Create Post dialog offers a member of A no Subspaces, Contributors or Form framing, in the row or behind More, while it is usable for them and offers Subspaces to the host admin (SEC-084-01 / AC3)', async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const openCreate = async (p: Page): Promise<Locator> => {
      await p.goto(`${baseUrl}/${hostHandle}`);
      await p
        .getByRole('button', { name: COPY.addPost, exact: true })
        .first()
        .click();
      const d = dialog(p).filter({
        has: p.getByRole('radiogroup', { name: COPY.framingGroup }),
      });
      await expect(d.getByRole('textbox', { name: 'Title' })).toBeVisible({
        timeout: 15_000,
      });
      return d;
    };
    const chipsOf = (d: Locator) =>
      d.getByRole('radiogroup', { name: COPY.framingGroup });
    const openMore = async (p: Page, d: Locator): Promise<Locator> => {
      await d.getByRole('button', { name: COPY.moreMenu, exact: true }).click();
      const menu = p.getByRole('menu');
      await expect(menu).toBeVisible();
      return menu;
    };
    const adminOnly = [
      COPY.framing.subspaces,
      COPY.framing.contributors,
      COPY.framing.form,
    ];

    await viewAs(browser, MEMBER, async p => {
      const d = await openCreate(p);
      // Positive control: the dialog is live for the member (allowMembersToCreateCallouts).
      await expect(
        chipsOf(d).getByRole('radio', {
          name: COPY.framing.whiteboard,
          exact: true,
        })
      ).toBeVisible();
      for (const name of adminOnly)
        await expect(
          chipsOf(d).getByRole('radio', { name, exact: true }),
          `member row must not offer ${name}`
        ).toHaveCount(0);
      const menu = await openMore(p, d);
      await expect(
        menu.getByRole('menuitem', { name: COPY.framing.poll, exact: true })
      ).toBeVisible();
      for (const name of adminOnly)
        await expect(
          menu.getByRole('menuitem', { name, exact: true }),
          `member More menu must not offer ${name}`
        ).toHaveCount(0);
    });

    // The host admin, same dialog: Subspaces is offered (behind More — it is
    // not one of the three primary chips).
    const d = await openCreate(page);
    const menu = await openMore(page, d);
    await expect(
      menu.getByRole('menuitem', { name: COPY.framing.subspaces, exact: true })
    ).toBeVisible();
    await expect(
      menu.getByRole('menuitem', {
        name: COPY.framing.contributors,
        exact: true,
      })
    ).toBeVisible();
  });
});
