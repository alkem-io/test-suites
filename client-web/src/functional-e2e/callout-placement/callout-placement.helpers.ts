import { expect, type Locator, type Page } from '@playwright/test';
import { PostKind, readSpace, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  baseUrl,
  contentFeed,
  expectMutationAnswered,
} from '../helpers/space-access.helper';
import { CommunityMembershipPolicy, SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { createCalloutPost, readSpaceCallouts } from '../callouts/callout-posts.helper';

/**
 * Shared steps for W2 journey 6 (docs/qa/server-rebuild/plan.md § W2): a
 * post's phase, the order of posts, and the post a response belongs to.
 *
 * Phoenix vocabulary: a legacy callout is a post in the space, a contribution
 * is a post under a post, a phase (innovation-flow state) is a space Stage.
 * A post's phase is its `stage`; its position is `sortOrder`, ascending, top
 * first. (`calloutsSetId` arguments are the space id — see scenario.helper.)
 */

/** A PUBLIC + OPEN L0 Space with an admin and a member, nothing seeded in it. */
export const seedPlacementSpace = (
  area: string,
  uid: string
): Promise<OrganizationWithSpaceModel> =>
  TestScenarioFactory.createBaseScenario({
    name: `w2-j6-${area}-${uid}`,
    space: {
      collaboration: {},
      community: {
        admins: [TestUser.SPACE_ADMIN],
        members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
      },
      settings: {
        privacy: { mode: SpacePrivacyMode.Public },
        membership: { policy: CommunityMembershipPolicy.Open },
      },
    },
  });

export type Phase = { id: string; displayName: string };

/** The space's stages (phases) in tab order, as the platform admin reads them. */
const readStages = async (spaceId: string): Promise<{ id: string; name: string; sortOrder: number; settings: any }[]> => {
  const node = must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), `readSpace(${spaceId})`).node as {
    stages?: { id: string; name: string; sortOrder: number; settings: any }[];
  };
  return node.stages ?? [];
};

/**
 * The Space's visible phases in tab order. Call it at the start of every case:
 * FS-2 renames the last one.
 */
export const phases = async (
  spaceId: string
): Promise<{ first: Phase; last: Phase; all: Phase[] }> => {
  const all = (await readStages(spaceId))
    .filter(stage => stage.settings?.visible !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(({ id, name }) => ({ id, displayName: name }));
  expect(
    all.length,
    'the Space has at least two visible phases'
  ).toBeGreaterThan(1);
  return { first: all[0], last: all[all.length - 1], all };
};

/** Legacy contribution types the walks seed, as Phoenix response kinds. */
export const ResponseKind = { Post: PostKind.TEXT, Link: PostKind.LINK } as const;
export type ResponseKind = (typeof ResponseKind)[keyof typeof ResponseKind];

/**
 * Creates a published post in the named phase (stage) and returns its id.
 * Descriptions stay short: feed cards render lazily.
 */
export const seedPost = async (
  spaceId: string,
  displayName: string,
  phaseName: string,
  responseKind: ResponseKind = ResponseKind.Post
): Promise<string> => {
  const stage = (await readStages(spaceId)).find(s => s.name === phaseName);
  if (!stage) throw new Error(`no stage named ${phaseName} on space ${spaceId}`);
  const created = await createCalloutPost(
    { parent: spaceId, stage: stage.id, displayName, description: 'J6', responseKind },
    TestUser.GLOBAL_ADMIN
  );
  return created.id;
};

export type Placement = {
  name: string;
  sortOrder: number;
  phase: string | undefined;
};

/** Where each post of the space sits, as `actor` sees it. */
export const placement = async (
  spaceId: string,
  actor: GraphqlActor
): Promise<Map<string, Placement>> => {
  const callouts = await readSpaceCallouts(spaceId, actor);
  return new Map(
    callouts.map(callout => [
      callout.id,
      {
        name: callout.displayName,
        sortOrder: callout.sortOrder,
        phase: callout.stage?.name,
      },
    ])
  );
};

/** The given ids, top first. An id the actor cannot see throws, never sorts silently. */
export const orderOf = (map: Map<string, Placement>, ids: string[]): string[] =>
  [...ids].sort((a, b) => get(map, a).sortOrder - get(map, b).sortOrder);

/** One post's placement; a missing post fails with its id. */
export const get = (map: Map<string, Placement>, id: string): Placement => {
  const found = map.get(id);
  if (!found) throw new Error(`post ${id} is not in the placement read`);
  return found;
};

/**
 * The first and last post of a phase's tab by stored order, whoever created
 * them (a template post such as "Welcome" can be the last).
 */
export const tabEnds = (
  map: Map<string, Placement>,
  phaseName: string
): { top: string; bottom: string } => {
  const inTab = [...map]
    .filter(([, p]) => p.phase === phaseName)
    .sort(([, a], [, b]) => a.sortOrder - b.sortOrder)
    .map(([id]) => id);
  if (inTab.length < 2)
    throw new Error(`phase ${phaseName} holds fewer than two posts`);
  return { top: inTab[0], bottom: inTab[inTab.length - 1] };
};

/** The seeded posts' titles in the visible tab, in page order. */
export const seededHeadings = (page: Page, uid: string): Locator =>
  contentFeed(page).getByRole('heading', {
    level: 3,
    name: new RegExp(`^J6 .+ ${uid}$`),
  });

/**
 * Scrolls each post's feed item into view so its card renders. Feed cards
 * mount lazily (`triggerOnce` intersection), and every item's wrapper div
 * carries the callout id even as a skeleton. This is a CSS last resort, scoped
 * to the feed region and keyed by the API id: a skeleton has no role or name.
 */
export const renderFeed = async (
  page: Page,
  calloutIds: string[]
): Promise<void> => {
  for (const id of calloutIds) {
    await contentFeed(page).locator(`[id="${id}"]`).scrollIntoViewIfNeeded();
  }
};

/** A post's card in the feed. `[data-slot="card"]` is the precedent in sidebar-widgets.helpers. */
export const postCard = (page: Page, name: string): Locator =>
  contentFeed(page)
    .locator('[data-slot="card"]')
    // `has` is matched inside each card, so it cannot reuse `calloutHeading`
    // (which is rooted in the feed region and would look for a region in the card).
    .filter({
      has: page.getByRole('heading', { name, level: 3, exact: true }),
    });

/** Opens a post's Settings menu in the feed and returns the open menu. */
export const openPostMenu = async (
  page: Page,
  name: string
): Promise<Locator> => {
  await postCard(page, name)
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
};

export const openPhaseTab = async (
  page: Page,
  phaseName: string
): Promise<void> => {
  await page.getByRole('tab', { name: phaseName, exact: true }).click();
  await expect(
    page.getByRole('tab', { name: phaseName, exact: true, selected: true })
  ).toBeVisible();
};

/** A phase's column on Settings › Layout, found by its title. */
export const layoutColumn = (page: Page, title: string): Locator =>
  page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByTitle(title, { exact: true }) });

/** A post's row on Settings › Layout (the row's own attribute, keyed by the API id). */
export const layoutRow = (page: Page, calloutId: string): Locator =>
  page.locator(`[data-callout-id="${calloutId}"]`);

/** Opens Settings › Layout. L0 shows "Add tab"; L1/L2 would show "Add phase". */
export const openLayout = async (
  page: Page,
  spaceNameId: string
): Promise<void> => {
  await page.goto(`${baseUrl}/${spaceNameId}/settings/layout`);
  await expect(
    page.getByRole('button', { name: 'Add tab', exact: true })
  ).toBeVisible();
};

/**
 * Saves the pending Layout edits and waits for the server to have taken each
 * named mutation (a field name without its parenthesis, as
 * `expectMutationAnswered` takes it). The "N unsaved change(s)" text is not pinned: a Move to
 * counts the move plus two column-order changes.
 */
export const saveUnsaved = async (
  page: Page,
  fieldNames: string[]
): Promise<void> => {
  const unsaved = page.getByRole('region', { name: 'Unsaved changes' });
  await expect(unsaved).toBeVisible();
  const answers = fieldNames.map(field => expectMutationAnswered(page, field));
  await unsaved
    .getByRole('button', { name: 'Save changes', exact: true })
    .click();
  for (const answered of answers) await answered();
  await expect(unsaved).toBeHidden();
};
