 
/**
 * Orphan-free deletion - callouts (alkem-io/server#6614)
 *
 * Plan: ./orphan-free-deletion-test-plan.md. Rules: docs/qa/server-rebuild/knowledge/orphan-free-deletion.md.
 *
 * Phoenix: a callout is a post; its classification is the post's labels (tags) and, for a Tasks board, its own
 * column stages. Deleting it is the tombstone transition (S19-DELETE-TOMBSTONE), so the oracle is: the post and every
 * record it owns (room, columns) read as null, and no live entity is left under it (see _support/owned-records.ts).
 */
import { deletePost, readPost, readTaskBoard, updatePost, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { createCallout, PostKind } from '@functional-api/callout/phoenix-posts.helpers';
import { expectGone, expectNoLiveDescendants, expectReadable, liveSubtree } from './_support/owned-records';

const uniqueId = UniqueIDGenerator.getID();
let baseScenario: OrganizationWithSpaceModel;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({ name: `ofd-callout-${uniqueId}`, space: {} });
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Orphan-free deletion - callouts (server#6614)', () => {
  test('CD-1 - deleting a plain callout deletes its classification and tagset policies', async () => {
    const callout = await createCallout(
      baseScenario.space.id,
      { displayName: `plain callout ${uniqueId}`, responseKind: PostKind.TEXT },
      TestUser.GLOBAL_ADMIN
    );
    // Tags through updatePost: tags in the creation blueprint fail AKB01 "unresolved copy label" (lib postBlueprint labels).
    expect((await updatePost(callout.id, { tags: ['ofd-a', 'ofd-b'] }, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    const post = (await readPost(callout.id, TestUser.GLOBAL_ADMIN) as any).data.post;
    // Preconditions, so the classes are not vacuous: the tags are on it, and it owns a room.
    expect(post.tags).toEqual(['ofd-a', 'ofd-b']);
    expect(post.room?.id).toBeTruthy();
    const owned = [callout.id, post.room.id];
    await expectReadable(owned);
    expect((await liveSubtree(callout.id)).length).toBeGreaterThanOrEqual(2);

    const deleted = await deletePost(callout.id, TestUser.GLOBAL_ADMIN);
    expect(deleted.error).toBeUndefined();
    expect(deleted.data?.deletePost.deletedId).toBe(callout.id);

    await expectGone(owned, 'plain callout');
    await expectNoLiveDescendants(callout.id, 2, 'plain callout');
  });

  test('CD-2 - deleting a Tasks-board callout succeeds and removes its classification, including the board marker tagset', async () => {
    const callout = await createCallout(
      baseScenario.space.id,
      { displayName: `tasks board ${uniqueId}`, kind: PostKind.TASK_BOARD, responseKind: PostKind.TASK },
      TestUser.GLOBAL_ADMIN
    );
    const board = (await readTaskBoard(callout.id, TestUser.GLOBAL_ADMIN) as any).data.post;
    // It really is a board: its columns are seeded.
    expect(board.contentKind).toBe(PostKind.TASK_BOARD);
    const columns: string[] = board.content.columns.map((c: { id: string }) => c.id);
    expect(columns.length).toBeGreaterThanOrEqual(1);
    await expectReadable([callout.id]);

    const deleted = await deletePost(callout.id, TestUser.GLOBAL_ADMIN);
    expect(deleted.error).toBeUndefined();
    expect(deleted.data?.deletePost.deletedId).toBe(callout.id);

    await expectGone([callout.id, ...columns], 'Tasks-board callout');
    await expectNoLiveDescendants(callout.id, 1, 'Tasks-board callout');
  });
});
