import { expect, type Locator, type Page } from '@playwright/test';
import { execute, PostKind, TestUser, type GraphqlActor, readTaskBoard, type GraphqlResult } from '@alkemio/tests-lib';
import { createCalloutPost } from '../callouts/callout-posts.helper';
import { must } from '../helpers/lib-actor.helper';
import { expectMutationAnswered } from '../helpers/space-access.helper';
import { postCard } from '../callout-placement/callout-placement.helpers';
import { CommunityMembershipPolicy, SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * Shared steps for the Tasks board walks (W2 extras, test-suites#722,
 * catalogue CT-8). On Phoenix a Tasks board is a post of content kind
 * `task_board` whose fixed response kind is `task`; it owns its columns (Stages
 * created at board creation: To Do / In Progress / Done), each task is a
 * response post whose `stage` is its column, and its position is `sortOrder`,
 * ascending, top first. (`calloutsSetID` arguments are the space id.)
 */

export {
  baseUrl,
  expectMutationAnswered,
  openPersonaPage,
  teardownScenario,
  type PersonaPage,
} from '../helpers/space-access.helper';
export { phases } from '../callout-placement/callout-placement.helpers';
import { phases } from '../callout-placement/callout-placement.helpers';
export { chooseResponseChip } from '../helpers/callout-form.helper';

/**
 * A PUBLIC + OPEN L0 Space with `space.admin` (admin, member) and
 * `space.member`. Public, so a non-member reads the board (TB-5's viewer).
 */
export const seedBoardSpace = async (
  file: string,
  uid: string
): Promise<OrganizationWithSpaceModel> => {
  const scenario = await TestScenarioFactory.createBaseScenario({
    name: `w2-tb-${file}-${uid}`,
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
  expect(scenario.scenarioSetupSucceeded, 'board scenario set up').toBe(true);
  return scenario;
};

/** The columns the server seeds when a board is created without a column list (`TASK_BOARD_DEFAULT_COLUMNS`). */
export const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done'];

export type BoardTask = {
  id: string;
  title: string;
  column: string | undefined;
  sortOrder: number;
  authorId: string | undefined;
};

export type Board = {
  /** The ordered columns, undefined when the post is not a board. */
  columns: string[] | undefined;
  /** The response kinds it collects (Phoenix: `['task']` for a board). */
  allowedTypes: string[];
  counts: Record<string, number>;
  /** The reader's capabilities on the board (`PostCan` flags that are true). */
  privileges: string[];
  tasks: BoardTask[];
};

type TaskBoardQuery = {
  post: {
    id: string;
    contentKind: string;
    responseKind: string | null;
    can: Record<string, boolean>;
    content: {
      columns?: { id: string; name: string; sortOrder: number }[];
      tasks?: {
        id: string;
        sortOrder: number;
        about: { displayName: string | null };
        stage: { id: string; name: string } | null;
        author: { id: string } | null;
      }[];
    } | null;
  } | null;
};

/** The board's columns with their ids (a task is created into a column by its Stage id). */
export const boardColumns = async (
  boardId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ id: string; name: string }[]> => {
  const post = must((await readTaskBoard(boardId, actor)) as unknown as GraphqlResult<TaskBoardQuery>, `task board ${boardId}`).post;
  return [...(post?.content?.columns ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
};

/** A Tasks board as `actor` reads it from the server, flattened. */
export const readBoard = async (
  calloutId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<Board> => {
  const post = must((await readTaskBoard(calloutId, actor)) as unknown as GraphqlResult<TaskBoardQuery>, `task board ${calloutId}`).post;
  if (!post) throw new Error(`post ${calloutId} is not readable`);
  const isBoard = post.contentKind === 'task_board';
  const columns = [...(post.content?.columns ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const tasks = (post.content?.tasks ?? []).map(t => ({
    id: t.id,
    title: t.about.displayName ?? '',
    column: t.stage?.name,
    sortOrder: t.sortOrder,
    authorId: t.author?.id,
  }));
  return {
    columns: isBoard ? columns.map(c => c.name) : undefined,
    allowedTypes: post.responseKind ? [post.responseKind] : [],
    counts: Object.fromEntries(columns.map(c => [c.name, tasks.filter(t => t.column === c.name).length])),
    privileges: Object.entries(post.can ?? {}).filter(([, v]) => v).map(([k]) => k),
    tasks,
  };
};

/** One task by title; a missing task fails with the titles that do exist. */
export const taskNamed = (board: Board, title: string): BoardTask => {
  const found = board.tasks.filter(t => t.title === title);
  if (found.length !== 1) {
    throw new Error(
      `expected one task "${title}", found ${found.length} among: ${board.tasks.map(t => t.title).join(', ')}`
    );
  }
  return found[0];
};

/** The titles in a column, top first, by stored sortOrder. */
export const columnOrder = (board: Board, column: string): string[] =>
  board.tasks
    .filter(t => t.column === column)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(t => t.title);

/** Seeds a published Tasks board (default columns) in the given phase; returns its post id. */
export const seedBoard = async (
  spaceId: string,
  displayName: string,
  phaseName: string
): Promise<string> => {
  const { all } = await phases(spaceId);
  const stage = all.find(p => p.displayName === phaseName);
  if (!stage) throw new Error(`no phase ${phaseName}`);
  const created = await createCalloutPost(
    {
      parent: spaceId,
      stage: stage.id,
      displayName,
      description: 'Tasks board',
      kind: PostKind.TASK_BOARD,
      responseKind: PostKind.TASK,
    },
    TestUser.GLOBAL_ADMIN
  );
  return created.id;
};

/** Seeds a task in a column (by name) as `actor`; returns its post id. */
export const seedTask = async (
  boardId: string,
  title: string,
  column: string,
  actor: GraphqlActor
): Promise<string> => {
  const target = (await boardColumns(boardId, actor)).find(c => c.name === column);
  if (!target) throw new Error(`board ${boardId} has no column ${column}`);
  const created = await createCalloutPost(
    { parent: boardId, stage: target.id, displayName: title, kind: PostKind.TASK },
    actor
  );
  return created.id;
};

// ------------------------------------------------------------- the board

/** The board's callout card in the feed. */
export const boardCard = (page: Page, boardName: string): Locator =>
  postCard(page, boardName);

/**
 * A board column, for a viewer who may add tasks. Columns have no role or
 * name of their own; the column is the innermost element holding both the
 * column's exact title and an "Add task" button (the header holds the title
 * only, the board every title), hence `.last()`.
 */
export const boardColumn = (card: Locator, column: string): Locator =>
  card
    .locator('div')
    .filter({ has: card.page().getByText(column, { exact: true }) })
    .filter({
      has: card.page().getByRole('button', { name: 'Add task', exact: true }),
    })
    .last();

/**
 * A task card. For a viewer holding MOVE_TASK the card is wrapped in a
 * dnd-kit sortable that is itself a button of the same name, so the name
 * matches twice; `.first()` is the outer (draggable) one.
 */
export const taskCard = (scope: Locator, title: string): Locator =>
  scope.getByRole('button', { name: title, exact: true }).first();

/**
 * The cards a viewer may drag. dnd-kit marks each sortable with
 * `aria-roledescription="sortable"`, and it renders the sortable only when
 * the viewer holds MOVE_TASK (`TaskBoardConnector` › canMove).
 */
export const draggableCards = (card: Locator): Locator =>
  card.locator('[aria-roledescription="sortable"]');

/** The task titles of a column on the page, top first. */
export const columnTitlesOnPage = (column: Locator): Locator =>
  column.locator('[aria-roledescription="sortable"]');

/**
 * Drags a task card onto a target (a card or a column) with the pointer, in
 * steps, so dnd-kit's pointer sensor (5 px activation) and `pointerWithin`
 * collision see the move, and waits for the named mutations to answer.
 */
export const dragTask = async (
  page: Page,
  source: Locator,
  target: Locator,
  mutations: string[],
  where: 'center' | 'top' = 'center'
): Promise<void> => {
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('drag source or target has no box');
  const answered = mutations.map(m => expectMutationAnswered(page, m));
  const sx = from.x + from.width / 2;
  const sy = from.y + from.height / 2;
  const tx = to.x + to.width / 2;
  const ty =
    where === 'top' ? to.y + Math.min(8, to.height / 4) : to.y + to.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 10, sy + 10, { steps: 5 });
  await page.mouse.move(tx, ty, { steps: 20 });
  await page.mouse.move(tx, ty + 1, { steps: 2 });
  await page.mouse.up();
  for (const a of answered) await a();
};

/** Waits until the card has rendered the board (its first column title is shown). */
export const expectBoardRendered = async (card: Locator, columns: string[]) => {
  for (const column of columns) {
    await expect(card.getByText(column, { exact: true })).toBeVisible();
  }
};
