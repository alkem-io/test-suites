/**
 * Space templates that hold a Tasks board: the board survives every copy path as a board — a Subspace or a top-level
 * Space created from the template, the template applied to an existing Subspace, and the board saved on its own as a
 * POST template — with the source's columns in order (new ids), the `task` response kind, a new post id, and no tasks.
 * Rules: docs/qa/server-rebuild/knowledge/task-boards.md TSK-01, TSK-03, TSK-06, TSK-19 and templates.md TPL-18,
 * TPL-19, TPL-27; spec 042 FR-007, FR-023, US5-AS2.
 *
 * Tasks do not travel: TSK-19 / 042 FR-023 say so for a board saved as a template ("a board with those columns and no
 * tasks"); for a Space template it follows from TSK-01 (a task is a post contribution) and TPL-19 (a capture strips
 * contributions, definitions only).
 *
 * What these cases do NOT guard: alkem-io/server-go#309. On production 73 of 74 boards are stored with response kind
 * "text" instead of "task" (legacy import, early server builds), and every copy of such a board fails with a bare
 * VALIDATION "invalid". That state cannot be made through the API — the server stores "task" on every new board — and
 * specs do not touch the database, so the fixture here is always a healthy board. These cases guard the healthy copy
 * path only; the stored state is a data-integrity probe on migrated data (docs/qa/server-rebuild/data-integrity/).
 *
 * Phoenix (seen 2026-12-17 on develop efbd39c): a board is a post of content kind `task_board` with response kind
 * `task`; its columns are the board's own stages (`Post.columns`, `TaskBoardContent.columns`), seeded To Do, In
 * Progress, Done; a task is a `task` post under the board whose `stage` is its column.
 */
import { applyTemplate, createPost, createSpace, PostKind, readSpace, TestUser, TestUserManager, upsertStage } from '@alkemio/tests-lib';
import { newSpace, uid, type SpaceRef } from '../../journey/conversion/move.support';
import { captureTemplate, fromTemplateBlueprint, postAs, postsByName, type CapturedTemplate, type PostRead } from '../template-capture.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const EXTRA_COLUMN = 'Review';

type Column = { id: string; name: string };

let account: string;
let space: SpaceRef;
let source: SpaceRef;
let template: CapturedTemplate;
const boardName = `src-board-${uid()}`;
let sourceBoard: PostRead;
let sourceColumns: Column[];
/** The board inside the template's body space: what a space made from the template is copied from. */
let templateBoard: PostRead;

const columnsOf = (board: PostRead): Column[] => (board.content?.columns ?? []).map((c: Column) => ({ id: c.id, name: c.name }));
const taskIdsOf = (board: PostRead): string[] => (board.content?.tasks ?? []).map((t: { id: string }) => t.id);

/** The fixture board in a space (the source, a template's body space, or a space made from the template). */
const boardIn = async (spaceId: string): Promise<PostRead> => {
  const board = (await postsByName(spaceId))[boardName];
  expect(board, `"${boardName}" in ${spaceId}`).toBeDefined();
  return board;
};

/** A new task under a board; the column is the board's choice unless one is named. */
const addTask = async (board: string, displayName: string, column?: string) => {
  const res = await createPost({ parent: board, stage: column, displayName, kind: PostKind.TASK, publish: true } as any, ADMIN);
  if (res.error) throw new Error(`createPost task "${displayName}": ${JSON.stringify(res.error)}`);
  return res.data!.createPost.node.id as string;
};

/**
 * A copy is a board (TSK-03, TSK-19): kind task_board, response kind task, a new post, the columns in order with new
 * ids. `from` is the board the copy was made from (the live source for a capture, the template's own board for a
 * space or post made from the template); the ids must differ from that board's and from the live source's.
 */
const expectBoardCopy = (copy: PostRead, from: PostRead = sourceBoard) => {
  expect(copy.contentKind).toBe(PostKind.TASK_BOARD);
  expect(copy.responseKind).toBe(PostKind.TASK);
  const columns = columnsOf(copy);
  expect(columns.map(c => c.name)).toEqual(sourceColumns.map(c => c.name));
  for (const origin of new Set([from, sourceBoard])) {
    expect(copy.id).not.toBe(origin.id);
    for (const column of columns) expect(columnsOf(origin).map(c => c.id)).not.toContain(column.id);
  }
};

beforeAll(async () => {
  account = (await TestUserManager.user(ADMIN)).accountId;
  space = await newSpace({ account });
  source = await newSpace({ parent: space.id });

  const created = await createPost(
    { parent: source.id, displayName: boardName, kind: PostKind.TASK_BOARD, responseKind: PostKind.TASK, publish: true } as any,
    ADMIN
  );
  if (created.error) throw new Error(`createPost board: ${JSON.stringify(created.error)}`);
  const boardId = created.data!.createPost.node.id as string;
  // A column of our own after the three seeded ones, so "the source's columns in order" is not the default list.
  const added = await upsertStage(boardId, { name: EXTRA_COLUMN }, ADMIN);
  if (added.error) throw new Error(`upsertStage ${EXTRA_COLUMN}: ${JSON.stringify(added.error)}`);

  const columns = columnsOf((await postAs(boardId))!);
  const inProgress = columns.find(c => c.name === 'In Progress');
  const review = columns.find(c => c.name === EXTRA_COLUMN);
  if (!inProgress || !review) throw new Error(`board columns: ${JSON.stringify(columns)}`);
  // Two tasks in two different columns, neither the first: a copy that kept the tasks would show them.
  await addTask(boardId, `task-in-progress-${uid()}`, inProgress.id);
  await addTask(boardId, `task-review-${uid()}`, review.id);

  sourceBoard = (await postAs(boardId))!;
  sourceColumns = columnsOf(sourceBoard);
  template = await captureTemplate({ scope: space.id, kind: 'SPACE', source: source.id, displayName: `board-tpl-${uid()}` });
  templateBoard = (await postsByName(template.body.id))[boardName];
});

describe('Space template with a Tasks board — the source and the template', () => {
  test('positive control: the source board has four columns and two tasks in two different columns', async () => {
    expect(sourceBoard.contentKind).toBe(PostKind.TASK_BOARD);
    expect(sourceBoard.responseKind).toBe(PostKind.TASK);
    expect(sourceColumns.map(c => c.name)).toEqual(['To Do', 'In Progress', 'Done', EXTRA_COLUMN]);
    const tasks = await Promise.all(taskIdsOf(sourceBoard).map(id => postAs(id)));
    expect(tasks).toHaveLength(2);
    expect(new Set(tasks.map(t => (t as any).stage?.id)).size).toBe(2);
  });

  test('the template body holds the board with the columns in order, new ids and no tasks (TPL-18, TPL-19)', async () => {
    const copy = await boardIn(template.body.id);

    expectBoardCopy(copy, sourceBoard);
    expect(taskIdsOf(copy)).toEqual([]);
  });
});

describe('Space template with a Tasks board — a new Subspace from the template', () => {
  let created: string;

  beforeAll(async () => {
    const handle = uid('tbsub');
    const res = await createSpace({ parent: space.id, handle, displayName: `Board subspace ${handle}`, template: template.id }, ADMIN);
    if (res.error) throw new Error(`createSpace (subspace) from the template: ${JSON.stringify(res.error)}`);
    created = res.data!.createSpace.node.id;
  });

  test('holds the board: task_board, response kind task, a new post id, the columns in order with new ids', async () => {
    expectBoardCopy(await boardIn(created), templateBoard);
  });

  test('the board holds no tasks (TSK-01 + TPL-19: a task is a contribution, a template keeps definitions only)', async () => {
    expect(taskIdsOf(await boardIn(created))).toEqual([]);
  });
});

describe('Space template with a Tasks board — a new top-level Space from the template', () => {
  let created: string;
  let board: PostRead;

  beforeAll(async () => {
    const handle = uid('tbl0');
    const res = await createSpace({ account, handle, displayName: `Board space ${handle}`, template: template.id }, ADMIN);
    if (res.error) throw new Error(`createSpace (top level) from the template: ${JSON.stringify(res.error)}`);
    created = res.data!.createSpace.node.id;
    board = await boardIn(created);
  });

  test('holds the board: task_board, response kind task, a new post id, the columns in order with new ids, no tasks', async () => {
    expect(((await readSpace(created, ADMIN)).data!.node as any).parent).toBeNull();
    expectBoardCopy(board, templateBoard);
    expect(taskIdsOf(board)).toEqual([]);
  });

  test('the board accepts a new task, placed in the first column when none is named (TSK-06)', async () => {
    const taskId = await addTask(board.id, `new-task-${uid()}`);

    const task = (await postAs(taskId))!;
    expect(task.contentKind).toBe(PostKind.TASK);
    expect((task as any).stage?.id).toBe(columnsOf(board)[0].id);
    expect(taskIdsOf((await postAs(board.id))!)).toEqual([taskId]);
  });
});

describe('Space template with a Tasks board — applied to an existing Subspace', () => {
  test("applyTemplate(…, 'add') adds the board with the same shape and no tasks, and keeps what the target held", async () => {
    const target = await newSpace({ parent: space.id });
    // A post of the target's own, so "keeps what the target held" checks a known post by its id.
    const ownName = `target-own-${uid()}`;
    const own = await createPost({ parent: target.id, displayName: ownName, publish: true } as any, ADMIN);
    if (own.error) throw new Error(`createPost target post: ${JSON.stringify(own.error)}`);
    const ownId = own.data!.createPost.node.id as string;
    const before = await postsByName(target.id);
    expect(Object.keys(before)).not.toContain(boardName);
    expect(before[ownName]?.id).toBe(ownId);

    const result = await applyTemplate(target.id, template.id, 'add', ADMIN);

    expect(result.error, JSON.stringify(result.error)).toBeUndefined();
    const after = await postsByName(target.id);
    const copy = await boardIn(target.id);
    expectBoardCopy(copy, templateBoard);
    expect(taskIdsOf(copy)).toEqual([]);
    expect(after[ownName]?.id).toBe(ownId);
  });
});

describe('A Tasks board saved on its own as a POST template (TSK-19, 042 FR-023)', () => {
  let postTemplate: CapturedTemplate;

  beforeAll(async () => {
    postTemplate = await captureTemplate({ scope: space.id, kind: 'POST', source: sourceBoard.id, displayName: `board-post-tpl-${uid()}` });
  });

  test('the template body is a board with the columns in order, new ids and no tasks', async () => {
    const body = (await postAs(postTemplate.body.id))!;

    expectBoardCopy(body, sourceBoard);
    expect(taskIdsOf(body)).toEqual([]);
  });

  test('a post created from the template is a board with the columns in order and no tasks, and accepts a task', async () => {
    const target = await newSpace({ parent: space.id });
    const name = `board-from-tpl-${uid()}`;
    const res = await createPost(
      { parent: target.id, displayName: name, template: postTemplate.id, publish: true, blueprint: fromTemplateBlueprint(name, PostKind.TASK_BOARD) } as any,
      ADMIN
    );
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    const board = (await postAs(res.data!.createPost.node.id))!;
    expectBoardCopy(board, (await postAs(postTemplate.body.id))!);
    expect(taskIdsOf(board)).toEqual([]);

    const taskId = await addTask(board.id, `task-on-copy-${uid()}`);

    expect((await postAs(taskId))!.contentKind).toBe(PostKind.TASK);
    expect(taskIdsOf((await postAs(board.id))!)).toEqual([taskId]);
  });
});
