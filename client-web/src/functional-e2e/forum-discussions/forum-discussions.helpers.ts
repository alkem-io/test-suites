import { expect, type Locator, type Page } from '@playwright/test';
import { createPost, deleteIdentity, deletePost, matrixClient, matrixRoomId, readForum, readNotifications, readPost, readViewer, registerTestUser, TestUser, UniqueIDGenerator, type GraphqlActor, type NotificationCategory, readPlatformConfig, listActors } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';

/**
 * Shared set-up, locators and read-back wrappers for the forum walks (W2
 * journey 12, docs/qa/server-rebuild/plan.md § W2): a user starts a
 * discussion, another user comments on it, the author answers in the thread,
 * and a comment mentions a user. Every write is made in the browser and read
 * back over `@alkemio/tests-lib`.
 *
 * Phoenix: the forum is `config.pointers.forumSpace`, its categories are
 * `ForumCategory` nodes (handles `help`, `tips-and-tricks`, `releases`, …), a
 * discussion is a text `Post` under a category, and its comments are the
 * post's native Matrix room.
 */

export {
  baseUrl,
  expectMutationAnswered,
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';

export const runId = (): string => UniqueIDGenerator.getID();

/** Runs every cleanup step, then fails once with all the failures (a failed step never skips the next). */
export const runCleanup = async (
  steps: Array<[what: string, step: () => Promise<unknown>]>
): Promise<void> => {
  const failures: string[] = [];
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(`${what}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `cleanup: ${failures.length} of ${steps.length} steps failed\n${failures.join('\n')}`
    );
  }
};

// ---------------------------------------------------------- disposable users

export type DisposableUser = {
  id: string;
  email: string;
  identityId: string;
  displayName: string;
};

/**
 * A verified Kratos identity + Phoenix user ("Crud <token>") that signs in with
 * the harness password. The shared personas are never mutated.
 */
export const registerDisposableUser = async (
  label: string
): Promise<DisposableUser> => {
  const token = label.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const account = await registerTestUser({
    email: `crud-${token}@alkem.io`,
    name: { first: 'Crud', last: token },
  });
  const viewer = must(await readViewer({ session: account.session }), `viewer(${account.email})`).viewer;
  return {
    id: account.id,
    email: account.email,
    identityId: account.identityId,
    displayName: (viewer.actor as { about?: { displayName?: string } } | null)?.about?.displayName ?? `Crud ${token}`,
  };
};

/**
 * PHOENIX GAP: users cannot be deleted; only the Kratos identity is removed
 * (the core user stays, run-unique).
 */
export const deleteDisposableUser = async (
  user: DisposableUser | undefined
): Promise<void> => {
  if (!user) return;
  await deleteIdentity(user.identityId);
};

// ------------------------------------------------------------------ forum reads

export type ForumCategory = { id: string; handle: string };

/** The forum's categories (handle + id), as the platform admin reads them. */
export const forumCategories = async (): Promise<ForumCategory[]> => {
  const pointer = must(await readPlatformConfig(TestUser.GLOBAL_ADMIN), 'config.pointers.forumSpace').config.pointers
    .forumSpace;
  if (!pointer) throw new Error('the platform has no forum (config.pointers.forumSpace)');
  const forum = must(await readForum(pointer, TestUser.GLOBAL_ADMIN), 'readForum').node as {
    categories?: { id: string; handle: string }[];
  } | null;
  return (forum?.categories ?? []).map(c => ({ id: c.id, handle: c.handle }));
};

export const forumCategoryId = async (handle: string): Promise<string> => {
  const category = (await forumCategories()).find(c => c.handle === handle);
  if (!category) throw new Error(`no forum category '${handle}'`);
  return category.id;
};

export type ForumDiscussionRow = { id: string; handle: string; title: string; category: string };

/** Every discussion of every category, as the platform admin reads them. */
export const forumDiscussions = async (): Promise<ForumDiscussionRow[]> => {
  const rows: ForumDiscussionRow[] = [];
  for (const category of await forumCategories()) {
    const node = must(await readForum(category.id, TestUser.GLOBAL_ADMIN), `readForum(${category.handle})`)
      .node as { posts?: { id: string; handle: string; about: { displayName: string } }[] } | null;
    for (const post of node?.posts ?? [])
      rows.push({ id: post.id, handle: post.handle, title: post.about.displayName, category: category.handle });
  }
  return rows;
};

/** Creates a published discussion in a category (as the platform admin by default); returns its id and URL. */
export const createForumDiscussion = async (
  categoryHandle: string,
  about: { title: string; description: string },
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ id: string; url: string }> => {
  const created = must(
    await createPost(
      {
        parent: await forumCategoryId(categoryHandle),
        displayName: about.title,
        description: about.description,
        publish: true,
      },
      actor
    ),
    `createPost(forum ${about.title})`
  ).createPost.node as { id: string };
  const post = must(await readPost(created.id, actor), `readPost(${created.id})`).post;
  if (!post?.url) throw new Error(`discussion ${created.id} has no url`);
  return { id: created.id, url: post.url };
};

/** One discussion with its category, author and comment room, as the platform admin reads it. */
export const serverDiscussion = async (discussionId: string) => {
  const post = must(await readPost(discussionId, TestUser.GLOBAL_ADMIN), `readPost(${discussionId})`).post;
  if (!post) throw new Error(`discussion ${discussionId} not found`);
  const row = (await forumDiscussions()).find(d => d.id === discussionId);
  return { ...post, category: row?.category };
};

/** The id of the discussion whose handle is the last segment of a `/forum/discussion/<handle>` URL. */
export const discussionIdFromUrl = async (url: string): Promise<string> => {
  const handle = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
  const found = (await forumDiscussions()).filter(d => d.handle === handle);
  expect(found, `exactly one discussion with handle ${handle}`).toHaveLength(1);
  return found[0].id;
};

/**
 * Deletes every discussion whose title starts with `titlePrefix` (the walk's
 * run-unique title), as the platform admin. A discussion the walk never got
 * to create is not an error; a failed delete is.
 */
export const deleteDiscussionsByTitlePrefix = async (titlePrefix: string): Promise<void> => {
  for (const d of (await forumDiscussions()).filter(x => x.title.startsWith(titlePrefix))) {
    must(await deletePost(d.id, TestUser.GLOBAL_ADMIN), `deletePost(${d.title})`);
    console.info(`[teardown] discussion '${d.title}' removed`);
  }
};

/** The text messages of a discussion's comment room, oldest first, as `actor` reads them over Matrix. */
export const discussionMessages = async (roomUuid: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  matrixClient(actor).textMessages(await matrixRoomId(roomUuid));

/** A user's own profile URL as the server renders it (the target a mention links to). */
export const profileUrlOf = async (user: DisposableUser): Promise<string> => {
  // The directory read (actors by id) carries the url; node(id) of a user is a Phoenix gap.
  const node = must(await listActors({ ids: [user.id] }, TestUser.GLOBAL_ADMIN, 1), `profile url of ${user.email}`)
    .actors.edges[0]?.node;
  if (!node?.url) throw new Error(`${user.email} has no profile url`);
  return node.url;
};

/** The actor's in-app notifications whose type matches `typePattern` (Phoenix notification kinds are strings). */
export const notificationsOf = async (
  actor: GraphqlActor,
  typePattern: RegExp,
  categories?: NotificationCategory[]
) =>
  must(await readNotifications(actor, categories), 'readNotifications').notifications.edges
    .map(e => e.node)
    .filter(n => typePattern.test(n.type));

// ------------------------------------------------------------------ locators

export const forumUrl = (path = ''): string =>
  `${process.env.ALKEMIO_BASE_URL || 'http://localhost:3400'}/forum${path}`;

export const createDiscussionDialog = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Create Discussion', exact: true });

/** The discussion page's title (the CRD detail renders it as an h2). */
export const discussionHeading = (page: Page, title: string): Locator =>
  page
    .getByRole('main')
    .getByRole('heading', { level: 2, name: title, exact: true });

/** The top-level comment box under a discussion (a combobox once mentions are wired). */
export const commentBox = (scope: Page | Locator): Locator =>
  scope
    .getByRole('textbox', { name: 'Add a comment...', exact: true })
    .or(scope.getByRole('combobox', { name: 'Add a comment...', exact: true }));

/**
 * One comment of the thread, found by its author's name (the comment card's
 * accessible name) and its text. Given a page it is scoped to `main`, so a
 * toast cannot match; given a locator (a post's dialog), to that.
 */
export const commentByAuthor = (
  scope: Page | Locator,
  authorName: string,
  text: string
): Locator => {
  const page = 'goto' in scope ? scope : scope.page();
  const root = 'goto' in scope ? scope.getByRole('main') : scope;
  return root
    .getByRole('listitem')
    .filter({ has: page.getByLabel(authorName, { exact: true }) })
    .filter({ hasText: text });
};

/**
 * Starts waiting for the browser's next Matrix message send (Phoenix comments
 * ride the native Matrix C-S API, `PUT /_matrix/client/v3/rooms/<room>/send/m.room.message/<txn>`),
 * and returns a function that resolves once it answered with an event id.
 */
export const expectMatrixMessageSent = (page: Page): (() => Promise<void>) => {
  const answered = page.waitForResponse(
    response =>
      response.request().method() === 'PUT' &&
      /\/_matrix\/client\/v3\/rooms\/[^/]+\/send\/m\.room\.message\//.test(response.url()),
    { timeout: 60_000 }
  );
  return async () => {
    const response = await answered;
    expect(response.status(), 'Matrix send HTTP status').toBe(200);
    const body = (await response.json().catch(() => ({}))) as { event_id?: string };
    expect(body.event_id, 'Matrix send event id').toBeTruthy();
  };
};

/** Types `text` into a comment box and sends it with Enter; resolves once the Matrix send answered. */
export const sendComment = async (
  page: Page,
  box: Locator,
  text: string,
  kind: 'comment' | 'reply'
): Promise<void> => {
  await box.click();
  await box.pressSequentially(text);
  await expect(box).toHaveValue(text);
  const answered = expectMatrixMessageSent(page);
  await box.press('Enter');
  await answered();
  // The top-level box clears once the message is confirmed; a thread's reply box closes instead.
  if (kind === 'comment') await expect(box).toHaveValue('');
  else await expect(box).toBeHidden();
};
