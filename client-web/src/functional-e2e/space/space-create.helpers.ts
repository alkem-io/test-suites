import { expect, type Locator, type Page } from '@playwright/test';
import { readHostedOnAccount, readSpace, readSpacePosts, readViewerHosted, resolveUrl, ResolveState, TestUser } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { baseUrl, contentFeed } from '../helpers/space-access.helper';

/**
 * Server-side oracles for a Space created through the UI (client-net audit § 4, Tier 1 item 12). The create
 * dialog only knows the URL slug it typed, so the record is resolved by URL.
 */

/** The id of the space at `/<handle>`, or undefined when the URL does not resolve to one for the admin. */
export const spaceIdByHandle = async (handle: string): Promise<string | undefined> => {
  const resolved = must(await resolveUrl(`/${handle}`, TestUser.GLOBAL_ADMIN), `resolve(/${handle})`).resolve;
  return resolved.state === ResolveState.Ok ? resolved.space?.id : undefined;
};

/**
 * The account a user or organization hosts from, as the platform admin reads it: its id and the ids of the Spaces it
 * hosts. `host` is an organization (or user) id; without it, the platform admin's own account is read.
 */
const hostedSpacesOf = async (host?: string): Promise<{ id: string | undefined; spaceIds: string[] }> => {
  if (!host) {
    const own = must(await readViewerHosted(TestUser.GLOBAL_ADMIN), 'admin hosted spaces').viewer.account;
    return { id: own?.id, spaceIds: own?.hosted.spaces.map(space => space.id) ?? [] };
  }
  const node = must(await readHostedOnAccount(host, TestUser.GLOBAL_ADMIN), `hosted on ${host}`).node as {
    account?: { id: string; hosted: { spaces: { id: string }[] } } | null;
  } | null;
  return { id: node?.account?.id, spaceIds: node?.account?.hosted.spaces.map(space => space.id) ?? [] };
};

/**
 * The Space the dialog created exists on the server with EXACTLY what the user typed, as a top-level space hosted by
 * `accountId`: the platform admin's own account (the user path) or, with `host` (an organization id), that
 * organization's account (test-suites#799, H-7). Returns its id.
 */
export const expectCreatedSpaceRecord = async (
  handle: string,
  expected: { displayName: string; accountId: string; tagline?: string; host?: string }
): Promise<string> => {
  const id = await spaceIdByHandle(handle);
  expect(id, `Space '${handle}' on the server`).toBeTruthy();
  const space = must(await readSpace(id!, TestUser.GLOBAL_ADMIN), `space ${id}`).node as {
    handle: string;
    depth: number;
    about: { displayName: string | null; tagline: string | null };
  };
  expect(space.handle).toBe(handle);
  expect(space.depth).toBe(0);
  expect(space.about.displayName).toBe(expected.displayName);
  if (expected.tagline !== undefined) expect(space.about.tagline).toBe(expected.tagline);
  const hosted = await hostedSpacesOf(expected.host);
  expect(hosted.id, 'host account of the new Space').toBe(expected.accountId);
  expect(hosted.spaceIds, 'the host account lists the new Space').toContain(id);
  return id!;
};

/**
 * The tutorial posts the page shows are the server's record: each tutorial heading on the landing tab is the
 * display name of a post of the space read back over the API, and at least `minCount` of them are.
 */
export const expectTutorialCalloutsRendered = async (
  page: Page,
  spaceId: string,
  minCount: number
): Promise<void> => {
  const posts = must(await readSpacePosts({ space: spaceId }, TestUser.GLOBAL_ADMIN), `spacePosts(${spaceId})`)
    .spacePosts.edges;
  const serverNames = posts.map(p => p.node.about.displayName);
  // Same emoji-prefix rule SpacePage.verifyTutorialsPresent waits on.
  const tutorialHeading = /^[👋📚↪️🤝⚙️🧩🧹]/u;
  const onPage = (await contentFeed(page).getByRole('heading', { level: 3 }).allTextContents())
    .map(t => t.trim())
    .filter(t => tutorialHeading.test(t));
  expect(onPage.length, `tutorial headings on the page: ${JSON.stringify(onPage)}`).toBeGreaterThanOrEqual(minCount);
  for (const name of onPage) {
    expect(serverNames, `post "${name}" on the page is a server post of the Space`).toContain(name);
  }
};

/**
 * After the UI delete, the Space is gone server-side and its About route no longer resolves. `host` (an organization
 * id) reads that organization's account instead of the platform admin's own.
 */
export const expectSpaceGone = async (
  page: Page,
  handle: string,
  created: { spaceId: string; accountId: string; host?: string }
): Promise<void> => {
  const hosted = await hostedSpacesOf(created.host);
  expect(hosted.spaceIds, 'the host account no longer lists the Space').not.toContain(created.spaceId);
  expect(await spaceIdByHandle(handle), 'the Space no longer resolves by its handle').toBeUndefined();
  await expect(page).not.toHaveURL(new RegExp(`/${handle}(/|\\?|$)`));
  await page.goto(`${baseUrl}/${handle}/about`);
  await expect(
    page
      .getByRole('dialog', { name: 'We are redirecting you...' })
      .getByRole('heading', { name: 'We are redirecting you...', level: 2 })
  ).toBeVisible();
};

/**
 * A hosted Space's card link inside the Hosted Spaces section of an Account
 * tab (My Account or an organization's), by its exact display name. The
 * section is a collapsible whose trigger `aria-controls` its content, so the
 * link is looked up there only: a same-named link elsewhere on the page (a
 * membership list, the navigation) cannot stand in for the hosted-space card.
 * The card's image link carries no name, so the exact name matches one link.
 */
export const hostedSpaceCardLink = async (
  page: Page,
  spaceDisplayName: string
): Promise<Locator> => {
  const sectionTrigger = page.getByRole('button', { name: /^Hosted Spaces\b/ });
  const contentId = await sectionTrigger.getAttribute('aria-controls');
  expect(contentId, 'Hosted Spaces section content id').toBeTruthy();
  return page
    .locator(`[id="${contentId}"]`)
    .getByRole('link', { name: spaceDisplayName, exact: true });
};
