import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  createPost,
  execute,
  matrixClient,
  matrixRoomId,
  PostKind,
  readSpace,
  TestUser,
  UniqueIDGenerator,
  updateSpace,
} from '@alkemio/tests-lib';
import { ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import { must as ok } from '../helpers/lib-actor.helper';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * The sidebar widget vocabulary as Phoenix stores it: a stage's `settings.sidebar` (L0 tabs) and a subspace's
 * `settings.subspace_sidebar` hold these camelCase ids (legacy: the `SidebarWidget` GraphQL enum, whose member
 * names are kept here so the walks read as before).
 */
export const SidebarWidget = {
  Intent: 'intent',
  About: 'about',
  Activity: 'activity',
  Community: 'community',
  CreatePost: 'createPost',
  ApplicationButton: 'applicationButton',
  CreateSubspace: 'createSubspace',
  SubspaceLinks: 'subspaceLinks',
  Events: 'events',
  Updates: 'updates',
  ContactLeads: 'contactLeads',
  AddUser: 'addUser',
  VirtualContributors: 'virtualContributors',
  Guidelines: 'guidelines',
  Index: 'index',
  Search: 'search',
} as const;
export type SidebarWidget = (typeof SidebarWidget)[keyof typeof SidebarWidget];

export const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

/** Admin-facing widget names (Space Settings > Layout), en locale. */
export const WIDGET_LABEL: Record<SidebarWidget, string> = {
  [SidebarWidget.Intent]: 'Intention & Leads',
  [SidebarWidget.About]: 'About this Space',
  [SidebarWidget.Activity]: 'Recent Activity',
  [SidebarWidget.Community]: 'Community',
  [SidebarWidget.CreatePost]: 'Add Post',
  [SidebarWidget.ApplicationButton]: 'Apply / Join',
  [SidebarWidget.CreateSubspace]: 'Create Subspace',
  [SidebarWidget.SubspaceLinks]: 'Subspaces',
  [SidebarWidget.Events]: 'Upcoming Events',
  [SidebarWidget.Updates]: 'Latest Update',
  [SidebarWidget.ContactLeads]: 'Contact Leads',
  [SidebarWidget.AddUser]: 'Invite',
  [SidebarWidget.VirtualContributors]: 'Virtual Contributors',
  [SidebarWidget.Guidelines]: 'Community Guidelines',
  [SidebarWidget.Index]: 'Post Index',
  [SidebarWidget.Search]: 'Search',
};

/**
 * FR-009 positional defaults of an L0 Space created from the platform default template
 * (Home, Community, Subspaces, then every 4th+ or added tab), with SEARCH placed by the
 * 055 rule. Same oracle as `server-api/.../space-templates.it-spec.ts`.
 */
export const L0_DEFAULT_SIDEBARS: SidebarWidget[][] = [
  [
    SidebarWidget.Intent,
    SidebarWidget.About,
    SidebarWidget.CreatePost,
    SidebarWidget.Search,
    SidebarWidget.ApplicationButton,
    SidebarWidget.SubspaceLinks,
    SidebarWidget.Events,
    SidebarWidget.Updates,
  ],
  [
    SidebarWidget.Intent,
    SidebarWidget.CreatePost,
    SidebarWidget.Search,
    SidebarWidget.ApplicationButton,
    SidebarWidget.ContactLeads,
    SidebarWidget.AddUser,
    SidebarWidget.VirtualContributors,
    SidebarWidget.Guidelines,
  ],
  [
    SidebarWidget.Intent,
    SidebarWidget.CreateSubspace,
    SidebarWidget.CreatePost,
    SidebarWidget.Search,
    SidebarWidget.ApplicationButton,
  ],
  [
    SidebarWidget.Intent,
    SidebarWidget.CreatePost,
    SidebarWidget.ApplicationButton,
    SidebarWidget.Search,
    SidebarWidget.Index,
  ],
];
export const GENERIC_DEFAULT_SIDEBAR = L0_DEFAULT_SIDEBARS[3];
export const TAB_NAMES = ['Home', 'Community', 'Subspaces', 'Knowledge'];

export type SidebarFixture = {
  scenario: OrganizationWithSpaceModel;
  spaceUrl: string;
  subspaceName: string;
  eventTitle: string;
  updateText: string;
  guidelinesTitle: string;
};

/**
 * Seeds the walk's Space through the API: an L0 Space from the platform default template
 * (four tabs with their FR-009 lists), one subspace (feeds Subspaces), one future event
 * (Upcoming Events), one community update (Latest Update) and filled guidelines. Space admin
 * and lead: `spaceAdmin`; plain member: `spaceMember`. The UI is reserved for what is under
 * test.
 */
export async function seedSidebarSpace(name: string): Promise<SidebarFixture> {
  const runId = UniqueIDGenerator.getID();
  const subspaceName = `Sub One ${runId}`;
  const scenario = await TestScenarioFactory.createBaseScenario({
    name,
    space: {
      collaboration: { addTutorialCallouts: false },
      community: {
        admins: [TestUser.SPACE_ADMIN],
        leads: [TestUser.SPACE_ADMIN],
        members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
      },
      subspace: { about: { profile: { displayName: subspaceName } } },
    },
  });
  const fixture: SidebarFixture = {
    scenario,
    spaceUrl: `${baseUrl}/${scenario.space.nameId}`,
    subspaceName,
    eventTitle: `Kickoff Call ${runId}`,
    updateText: `First milestone shipped ${runId}`,
    guidelinesTitle: `Guidelines ${runId}`,
  };
  const spaceId = scenario.space.id;
  // Upcoming Events: an event post (legacy calendar event) 20 days ahead.
  const startsAt = Date.now() + 20 * 24 * 60 * 60 * 1000;
  ok(
    await createPost(
      {
        parent: spaceId,
        stage: scenario.space.stages[0]?.id,
        kind: PostKind.EVENT,
        displayName: fixture.eventTitle,
        publish: true,
        data: {
          starts_at: new Date(startsAt).toISOString(),
          ends_at: new Date(startsAt + 60 * 60 * 1000).toISOString(),
          timezone: 'Europe/Amsterdam',
        },
      },
      TestUser.GLOBAL_ADMIN
    ),
    'createPost (event)'
  );
  // Latest Update: a message in the space's UPDATES room (native Matrix).
  const rooms = ok(
    await execute(
      // eslint-disable-next-line no-restricted-syntax -- the lib has no read of a space's UPDATES room yet (lib addition requested); the port allows an inline document through execute()
      `query SidebarUpdatesRoom($root: UUID!) {
        subtree(root: $root, maxDepth: 1, types: ["room"], kinds: ["updates"], kindTypes: ["room"]) {
          edges { node { id } }
        }
      }`,
      { root: spaceId },
      TestUser.GLOBAL_ADMIN
    ),
    'updates room lookup'
  ) as { subtree: { edges: { node: { id: string } }[] } | null };
  const updatesRoom = rooms.subtree?.edges[0]?.node.id;
  if (!updatesRoom) throw new Error(`space ${spaceId} has no UPDATES room`);
  await matrixClient(TestUser.GLOBAL_ADMIN).sendMessage(
    await matrixRoomId(updatesRoom),
    fixture.updateText
  );
  // Community guidelines are one JSON document on the space.
  ok(
    await updateSpace(
      spaceId,
      {
        guidelines: {
          displayName: fixture.guidelinesTitle,
          description: 'Be respectful and collaborative.',
        },
      },
      TestUser.GLOBAL_ADMIN
    ),
    'updateSpace (guidelines)'
  );
  return fixture;
}

/**
 * Deletes the subspace, then the Space, then the scenario organization, and throws listing
 * anything left behind. A Space that still has a subspace cannot be deleted, and a swallowed
 * failure here leaks a Space per run until the hosting account hits its capacity.
 */
export async function teardownSidebarSpace(
  _scenario: OrganizationWithSpaceModel | undefined
): Promise<void> {
  // PHOENIX GAP: spaces cannot be deleted (no deleteSpace mutation); every handle is run-unique.
  return;
}

/** One isolated, already-authenticated browser context per persona. */
export async function openPersona(
  browser: Browser,
  email: string
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    storageState: await ensurePersonaState(browser, email),
    viewport: { width: 1920, height: 1080 },
  });
  return { context, page: await context.newPage() };
}

export type TabState = {
  id: string;
  displayName: string;
  sortOrder: number;
  settings: { sidebar: SidebarWidget[] };
};

/** Reads a Space's stages (legacy flow states) in tab order, as the global admin. */
export async function readStates(spaceId: string): Promise<TabState[]> {
  const node = ok(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), 'readSpace')
    .node as { stages?: { id: string; name: string; sortOrder: number; settings: unknown }[] } | null;
  return [...(node?.stages ?? [])]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(stage => ({
      id: stage.id,
      displayName: stage.name,
      sortOrder: stage.sortOrder,
      settings: {
        sidebar: ((stage.settings as { sidebar?: SidebarWidget[] } | null)?.sidebar ?? []) as SidebarWidget[],
      },
    }));
}

/** The visible Space sidebar (the mobile drawer copy is display:none at desktop width). */
export const spaceSidebar = (page: Page) =>
  page.getByRole('navigation', { name: 'Space sidebar' });

/** Member-visible widget locators inside the sidebar, by role and accessible name. */
export const widgets = (sidebar: Locator) => ({
  intent: sidebar.getByText(/^Space Leads?$/),
  about: sidebar.getByRole('button', { name: 'About this Space' }),
  createPost: sidebar.getByRole('button', { name: 'Add Post' }),
  createSubspace: sidebar.getByRole('button', { name: 'Create Subspace' }),
  search: sidebar.getByRole('searchbox', { name: 'Search posts' }),
  subspaceLinks: sidebar.getByRole('heading', {
    name: 'Subspaces',
    exact: true,
  }),
  events: sidebar.getByRole('heading', { name: 'Events', exact: true }),
  updates: sidebar.getByRole('heading', { name: 'Updates', exact: true }),
  contactLeads: sidebar.getByRole('button', { name: 'Contact Leads' }),
  addUser: sidebar.getByRole('button', { name: 'Invite', exact: true }),
  virtualContributors: sidebar.getByRole('heading', {
    name: 'Virtual Contributors',
  }),
  index: sidebar.getByRole('button', { name: 'Post Index' }),
});

/** Opens a tab through the Space's own tab bar. */
export async function openTab(page: Page, spaceUrl: string, tabName: string) {
  const onSpacePage = new RegExp(
    `^${spaceUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?(\\?tab=\\d+)?$`
  ).test(page.url());
  if (!onSpacePage) await page.goto(spaceUrl);
  await page
    .getByRole('navigation', { name: 'Space navigation tabs' })
    .getByRole('tab', { name: tabName, exact: true })
    .click();
  await expect(
    page
      .getByRole('navigation', { name: 'Space navigation tabs' })
      .getByRole('tab', { name: tabName, exact: true })
  ).toHaveAttribute('aria-selected', 'true');
}

/** Asserts the locators are each visible and appear in this document order. */
export async function expectInDocumentOrder(locators: Locator[]) {
  for (const locator of locators) await expect(locator).toBeVisible();
  for (let i = 0; i < locators.length - 1; i++) {
    const follows = await locators[i].evaluate(
      (a, b) =>
        !!(
          a.compareDocumentPosition(b as Node) &
          Node.DOCUMENT_POSITION_FOLLOWING
        ),
      await locators[i + 1].elementHandle()
    );
    expect(follows, `${locators[i]} must precede ${locators[i + 1]}`).toBe(
      true
    );
  }
}

/** Opens the per-phase Layout dialog of one column on Space Settings > Layout. */
export async function openLayoutDialog(
  page: Page,
  spaceUrl: string,
  tabName: string
): Promise<Locator> {
  await page.goto(`${spaceUrl}/settings/layout`);
  await page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByTitle(tabName, { exact: true }) })
    .getByRole('button', { name: 'Column actions' })
    .click();
  await page.getByRole('menuitem', { name: 'Layout' }).click();
  const dialog = page.getByRole('dialog', { name: `Layout: ${tabName}` });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Accessible names of the selected (reorderable) widgets, in their dialog order. */
export async function selectedWidgetLabels(dialog: Locator): Promise<string[]> {
  const names = await dialog
    .getByRole('button', { name: /^Reorder / })
    .evaluateAll(els => els.map(el => el.getAttribute('aria-label') ?? ''));
  return names.map(name => name.replace(/^Reorder /, ''));
}

export const labelsOf = (list: SidebarWidget[]) =>
  list.map(widget => WIDGET_LABEL[widget]);
