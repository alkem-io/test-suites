import { expect, type Locator, type Page } from '@playwright/test';
import {
  Audience,
  PostKind,
  TestUser,
  createPost,
  createSpace,
  readViewer,
  setReferences,
  setRoles,
  setSpaceAudience,
  unwrap,
  updateSpace,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { readSpacesPost } from '@alkemio/tests-lib/domain/subspaces-post';

/**
 * Phoenix fixture builders for the subspaces-callout walks (the legacy
 * createSpaceOnAccount / createSubspaceWithData / createCalloutWithData calls).
 *
 * - The fixture is hosted on the admin persona's own account (admin@alkem.io).
 * - A subspace's Why / Who are the `core.purpose` About facet ({ why, who }), as
 *   the phoenix client's About settings write them; What is the description.
 * - A "Subspaces" callout is a post of kind `spaces`; its settings are
 *   `{ card_variant: 'compact' | 'expanded', selection: { mode: 'auto' | 'custom' } }`
 *   and a custom selection's targets are the post's `item` references.
 */
export const FIXTURE_ADMIN: GraphqlActor = TestUser.GLOBAL_ADMIN;

export async function adminIdentity(): Promise<{ userId: string; accountId: string }> {
  const viewer = unwrap(await readViewer(FIXTURE_ADMIN), 'viewer').viewer;
  return { userId: viewer.actor!.id, accountId: viewer.account!.id };
}

export type FixtureSpaceInit = {
  handle: string;
  displayName: string;
  tagline?: string;
  /** The About "What". */
  description?: string;
  why?: string;
  who?: string;
  tags?: string[];
  privacy?: 'PUBLIC' | 'PRIVATE';
  /** Drop the creator's `lead` role (Phoenix makes the creator admin, lead and member). */
  noLeads?: boolean;
};

/** Creates a top-level space (account) or a subspace (parent); returns its id and handle. */
export async function createFixtureSpace(
  where: { account?: string; parent?: string },
  init: FixtureSpaceInit,
  actor: GraphqlActor = FIXTURE_ADMIN
): Promise<{ id: string; handle: string }> {
  const created = unwrap(
    await createSpace(
      {
        ...where,
        handle: init.handle,
        displayName: init.displayName,
        tagline: init.tagline,
        description: init.description,
        tags: init.tags,
      },
      actor
    ),
    `createSpace(${init.displayName})`
  ).createSpace.node as { id: string; handle: string };
  if (init.why !== undefined || init.who !== undefined) {
    unwrap(
      await updateSpace(
        created.id,
        {
          about: {
            facets: [
              {
                namespace: 'core',
                name: 'purpose',
                value: { why: init.why ?? '', who: init.who ?? '' },
              },
            ],
          },
        },
        actor
      ),
      `purpose of ${init.displayName}`
    );
  }
  unwrap(
    await setSpaceAudience(
      created.id,
      init.privacy === 'PRIVATE' ? Audience.Restricted : Audience.Public,
      actor
    ),
    `audience of ${init.displayName}`
  );
  if (init.noLeads) {
    const { userId } = await adminIdentity();
    unwrap(await setRoles(created.id, userId, ['admin', 'member'], actor), `drop lead on ${init.displayName}`);
  }
  return created;
}

/** Creates a published "Subspaces" post (kind `spaces`) on a space; returns its id. */
export async function createSpacesPost(
  spaceId: string,
  title: string,
  opts: {
    cardVariant?: 'COMPACT' | 'EXPANDED';
    selection?: { mode: 'AUTO' | 'CUSTOM'; selectedIds?: string[] };
  } = {},
  actor: GraphqlActor = FIXTURE_ADMIN
): Promise<string> {
  const settings: Record<string, unknown> = {};
  if (opts.cardVariant) settings.card_variant = opts.cardVariant.toLowerCase();
  if (opts.selection) settings.selection = { mode: opts.selection.mode.toLowerCase() };
  const post = unwrap(
    await createPost(
      { parent: spaceId, kind: PostKind.SPACES, displayName: title, settings, publish: true },
      actor
    ),
    `createSpacesPost(${title})`
  ).createPost.node as { id: string };
  if (opts.selection?.selectedIds?.length) {
    unwrap(
      await setReferences(post.id, 'item', opts.selection.selectedIds, actor),
      `select spaces of ${title}`
    );
  }
  return post.id;
}

export type SpacesPostSettings = {
  /** `settings.card_variant`, upper-cased; null when the post stores none. */
  cardVariant: 'COMPACT' | 'EXPANDED' | null;
  selection: { mode: 'AUTO' | 'CUSTOM'; selectedIds: string[] };
  /** True when a selected space was withheld from `actor` for lack of READ. */
  hasHiddenSpaces: boolean;
  /** The spaces the post serves `actor`, in served order. */
  servedIds: string[];
};

/**
 * A Subspaces post's stored settings as `actor` reads them. On Phoenix they are
 * `SpacesContent.settings` ({ card_variant, selection: { mode } }); a custom
 * selection's targets are the post's `item` references, which are served only
 * as the spaces `actor` may read. `selectedIds` is therefore the whole stored
 * selection only for an actor who reads every target and when
 * `hasHiddenSpaces` is false (the fixture admin on its own tree).
 */
export async function readSpacesPostSettings(
  postId: string,
  actor: GraphqlActor = FIXTURE_ADMIN
): Promise<SpacesPostSettings> {
  const content = unwrap(await readSpacesPost(postId, actor), `spaces post ${postId}`).node?.content;
  if (!content) throw new Error(`post ${postId} serves no SpacesContent`);
  const custom = content.settings?.selection?.mode === 'custom';
  const variant = content.settings?.card_variant;
  const servedIds = content.spaces.map(s => s.id);
  return {
    cardVariant: variant ? (variant.toUpperCase() as 'COMPACT' | 'EXPANDED') : null,
    selection: { mode: custom ? 'CUSTOM' : 'AUTO', selectedIds: custom ? servedIds : [] },
    hasHiddenSpaces: content.hasHiddenSpaces,
    servedIds,
  };
}

/**
 * CLIENT DEFECT (client-web develop 60a2f211f against phoenix 78226a92; three runs on 2026-12-07, the last with the
 * cases alone): an Expanded Subspaces post never shows a What / Why / Who excerpt. The variant itself takes effect
 * (one card per row, three cards then "Show N more"), but every card is the compact fallback and no
 * `[data-testid="excerpt-*"]` exists on the page, for the admin and for an anonymous visitor alike.
 *
 * Not the server: the post's `SpacesContent` serves `settings.card_variant: "expanded"` and, per space,
 * `about.description` (What) and the `core.purpose` facet `{ why, who }` to the admin, a signed-in non-member and
 * the anonymous reader (readSpacesPost). The client drops them: its post query selects no `core.purpose` facet under
 * `SpacesContent.spaces.about` (client-web src/domain/space/queries/SpacePage.v2.graphql) and `nativeSpaceCard` /
 * `nativeSubspaceCard` (src/main/crdPages/space/dataMappers/subspaceCardDataMapper.ts) set no `what` / `why` /
 * `who`, so `SpaceSubspacesList` takes its all-empty branch for every subspace.
 */
export const EXPANDED_EXCERPTS_DEFECT =
  'CLIENT DEFECT: an Expanded Subspaces post renders no What / Why / Who excerpt on the Phoenix client — the server serves all three, the client query and card mapper drop them (re-run alone 2026-12-07)';

/**
 * Shared DOM helpers for the subspaces-callout walks. They encode the two facts
 * every walk depends on and that a naive locator gets wrong:
 *
 * - Subspace cards mount lazily. A Subspaces post renders a skeleton, waits until
 *   it has been in view for half a second, then fetches its subspaces, and only
 *   then do the `<article>` cards exist. `networkidle` (also a half-second quiet
 *   window) resolves before that, so a one-shot scan right after navigation
 *   races the mount. Wait for a card, not for the network.
 * - The expanded card reuses the compact card's identity block, whose tagline is
 *   itself a `.line-clamp-2` element that comes BEFORE the What/Why/Who panel in
 *   document order. Excerpts are therefore addressed by their `data-testid`,
 *   never by clamp class alone.
 */

/**
 * The entities a walk creates on the stack, recorded as they are created so
 * the teardown has a complete list even when `beforeAll` failed halfway.
 */
export type FixtureTree = {
  spaceId?: string;
  subspaceIds: string[];
};

export function newFixtureTree(): FixtureTree {
  return { subspaceIds: [] };
}

/**
 * Delete a fixture tree leaves-first (the platform refuses to delete a
 * level-0 Space that still contains subspaces), attempting every entity even
 * after a failure, then throw once listing everything that could not be
 * removed. A swallowed teardown error orphans a public fixture tree on the
 * shared stack — with nightly retries, up to three per file per night — so the
 * leak must surface in the report, not disappear.
 */
export async function deleteFixtureTree(
  tree: FixtureTree,
  deleteSpace?: (id: string) => Promise<unknown>
): Promise<void> {
  // PHOENIX GAP: spaces cannot be deleted (no deleteSpace mutation); every
  // fixture handle is run-unique, so the tree is left on the stack.
  if (!deleteSpace) return;
  const failures: string[] = [];
  const attempt = async (id: string) => {
    try {
      await deleteSpace(id);
    } catch (error) {
      failures.push(
        `${id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };
  for (const id of tree.subspaceIds) await attempt(id);
  if (tree.spaceId) await attempt(tree.spaceId);
  if (failures.length > 0) {
    throw new Error(
      `fixture teardown left entities behind:\n${failures.join('\n')}`
    );
  }
}

export const EXCERPT_SELECTOR = {
  what: '[data-testid="excerpt-what"]',
  why: '[data-testid="excerpt-why"]',
  who: '[data-testid="excerpt-who"]',
} as const;

const SUBSPACES_SEARCH = 'input[placeholder="Search subspaces..."]';

/** Navigate to a space page and wait until at least one subspace card has mounted. */
export async function gotoSpaceAndWaitForCards(
  page: Page,
  url: string
): Promise<void> {
  await page.goto(url);
  await expect(page.locator('article').first()).toBeVisible({
    timeout: 20_000,
  });
}

/**
 * The subspaces list rendered by the post titled `title`: the innermost element
 * that contains both the post's "Open <title>" link and the list's search box.
 * Scoping to it keeps assertions off the sidebar's subspace links and off other
 * posts' cards on the same page.
 */
export function subspacesListOfPost(page: Page, title: string): Locator {
  return page
    .locator('*')
    .filter({ has: page.getByRole('link', { name: `Open ${title}` }) })
    .filter({ has: page.locator(SUBSPACES_SEARCH) })
    .last();
}

/**
 * The card whose name heading is `name`. Both card kinds carry it as a heading
 * (the compact card is wrapped in its link; the expanded card's name heading
 * holds a stretched link), so the heading — not a link — is what both share.
 * Web-first: retries until visible.
 */
export async function findArticleByName(
  scope: Page | Locator,
  name: string
): Promise<Locator> {
  // The `has` locator is evaluated relative to each candidate article, so it
  // must be built from the page, never from `scope`: a locator chained off a
  // dialog would look for that dialog inside the card and never match.
  const root = 'page' in scope ? scope.page() : scope;
  const article = scope
    .locator('article')
    .filter({ has: root.getByRole('heading', { name, exact: true }) })
    .first();
  await expect(article).toBeVisible({ timeout: 20_000 });
  return article;
}

/**
 * The list's own "Show N more" button. Matched by its visible text, never by
 * role name: a card's tag row has a "+N" chip whose aria-label is also
 * "Show N more", so a role locator matches both as soon as a card has tags.
 */
export function showMoreOf(scope: Page | Locator): Locator {
  return scope.locator('button', { hasText: /^Show \d+ more$/ });
}

export type ClampInfo = {
  height: number;
  lineHeight: number;
  maxAllowed: number;
  top: number;
  left: number;
  scrollWidth: number;
  clientWidth: number;
};

/**
 * Geometry of the three excerpt bodies of an expanded card, by section. A
 * section that does not render (empty field) is `null`.
 */
export async function readExcerptClamps(article: Locator): Promise<{
  what: ClampInfo | null;
  why: ClampInfo | null;
  who: ClampInfo | null;
}> {
  return article.evaluate((el, selectors) => {
    const info = (selector: string, lines: number) => {
      const body = el.querySelector(
        `${selector} [class*="line-clamp"]`
      ) as HTMLElement | null;
      if (!body) return null;
      const rect = body.getBoundingClientRect();
      const lineHeight = parseFloat(getComputedStyle(body).lineHeight);
      return {
        height: rect.height,
        lineHeight,
        maxAllowed: lines * lineHeight + 2,
        top: rect.top,
        left: rect.left,
        scrollWidth: body.scrollWidth,
        clientWidth: body.clientWidth,
      };
    };
    return {
      what: info(selectors.what, 5),
      why: info(selectors.why, 5),
      who: info(selectors.who, 5),
    };
  }, EXCERPT_SELECTOR);
}
