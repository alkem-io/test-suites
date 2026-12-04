 
/**
 * Orphan-free deletion — group A (alkem-io/server#6614, fix alkem-io/server#6678)
 *
 * Plan: ./orphan-free-deletion-test-plan.md (rows D-1 and D-2). Rules: docs/qa/server-rebuild/knowledge/orphan-free-deletion.md.
 *
 * Phoenix has no per-entity `authorization_policy` rows; a delete is the tombstone transition (S19-DELETE-TOMBSTONE).
 * The oracle (`_support/owned-records.ts`): every owned record the admin could read reads as null after the delete,
 * and no live entity is left under the deleted root.
 *
 * Phoenix delete paths: `deleteStage` (innovation-flow state), `deletePost` (callouts incl. polls, responses, forum
 * discussions). PHOENIX GAP: no `deleteSpace`, no `deleteTemplate`, no innovation-pack creation or deletion, no user
 * deletion (only the Kratos identity can be removed) — GA-4, GA-5, GA-7, GA-8.
 */
import {
  createPost,
  deletePost,
  deleteStage,
  PostKind,
  readForum,
  readPlatformConfig,
  readPost,
  readSpace,
  TestUser,
  UniqueIDGenerator,
  upsertStage,
} from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { createCallout, createResponse, must } from '@functional-api/callout/phoenix-posts.helpers';
import { expectGone, expectNoLiveDescendants, expectReadable } from './_support/owned-records';

const uniqueId = UniqueIDGenerator.getID();
const tag = (what: string) => `ofd-${what}-${uniqueId}`;
let baseScenario: OrganizationWithSpaceModel;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({ name: `ofd-group-a-${uniqueId}`, space: {} });
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

const stagesOf = async (spaceId: string): Promise<{ id: string; name: string }[]> =>
  ((must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), 'read space').node as any)?.stages ?? []).map((s: any) => ({ id: s.id, name: s.name }));

const roomOf = async (postId: string): Promise<string> => {
  const room = (must(await readPost(postId, TestUser.GLOBAL_ADMIN), 'read post').post as any)?.room?.id;
  expect(room, `post ${postId} owns a room`).toBeTruthy();
  return room;
};

describe('Orphan-free deletion - group A policies (server#6614, #6678)', () => {
  test('GA-1 - deleting an innovation-flow state deletes its policy', async () => {
    const name = tag('state');
    must(await upsertStage(baseScenario.space.id, { name }, TestUser.GLOBAL_ADMIN), 'upsert stage');
    const stage = (await stagesOf(baseScenario.space.id)).find(s => s.name === name);
    expect(stage, 'the new state is listed').toBeDefined();

    must(await deleteStage(stage!.id, TestUser.GLOBAL_ADMIN), 'delete stage');

    expect((await stagesOf(baseScenario.space.id)).map(s => s.id)).not.toContain(stage!.id);
    await expectGone([stage!.id], 'deleted innovation-flow state');
  });

  test('GA-2 - deleting a POLL callout deletes the poll policy', async () => {
    const poll = await createCallout(
      baseScenario.space.id,
      { displayName: tag('poll'), kind: PostKind.POLL, poll: { question: 'Which one?', options: ['A', 'B'] } },
      TestUser.GLOBAL_ADMIN
    );
    const read = must(await readPost(poll.id, TestUser.GLOBAL_ADMIN), 'read poll').post as any;
    // A precondition: it really is a poll with its options.
    expect(read.content?.options?.map((o: any) => o.value)).toEqual(['A', 'B']);
    await expectReadable([poll.id]);

    must(await deletePost(poll.id, TestUser.GLOBAL_ADMIN), 'delete poll');

    await expectGone([poll.id], 'deleted poll callout');
    await expectNoLiveDescendants(poll.id, 1, 'deleted poll callout');
  });

  test('GA-3 - deleting a callout deletes its comments room policy and the room policy of its post contribution', async () => {
    const callout = await createCallout(
      baseScenario.space.id,
      { displayName: tag('callout'), responseKind: PostKind.TEXT },
      TestUser.GLOBAL_ADMIN
    );
    const response = await createResponse(callout.id, { displayName: tag('response') }, TestUser.GLOBAL_ADMIN);
    const owned = [callout.id, await roomOf(callout.id), response.id, await roomOf(response.id)];
    await expectReadable(owned);

    must(await deletePost(callout.id, TestUser.GLOBAL_ADMIN), 'delete callout');

    await expectGone(owned, 'deleted callout and its contribution');
    await expectNoLiveDescendants(callout.id, 4, 'deleted callout');
  });

  // PHOENIX GAP: spaces cannot be deleted (no deleteSpace mutation in phoenix/internal/adapter/graphql/schema).
  test.skip('GA-4 - deleting a space deletes the policies of its guidelines, innovation flow and states, communication and updates room, templates manager, defaults, set and templates', () => {});

  // PHOENIX GAP: templates cannot be deleted (no deleteTemplate mutation; templates.graphql has create/apply/update only).
  test.skip('GA-5 - deleting a template deletes its policy, its profile policy and its content policies (callout and community-guidelines kinds)', () => {});

  test('GA-6 - deleting a forum discussion deletes its policy and its comments room policy', async () => {
    const forumId = must(await readPlatformConfig(TestUser.GLOBAL_ADMIN), 'config').config.pointers.forumSpace as string;
    const forum = must(await readForum(forumId, TestUser.GLOBAL_ADMIN), 'read forum').node as any;
    const category = forum?.categories?.find((c: any) => !c.archived);
    expect(category, 'an open forum category').toBeDefined();

    const created = must(
      await createPost({ parent: category.id, displayName: tag('discussion'), publish: true }, TestUser.GLOBAL_ADMIN),
      'create discussion'
    );
    const discussionId = (created.createPost.node as any).id as string;
    const owned = [discussionId, await roomOf(discussionId)];
    await expectReadable(owned);

    must(await deletePost(discussionId, TestUser.GLOBAL_ADMIN), 'delete discussion');

    await expectGone(owned, 'deleted discussion');
    await expectNoLiveDescendants(discussionId, 2, 'deleted discussion');
  });

  // PHOENIX GAP: innovation packs cannot be created or deleted through Phoenix's API (no createInnovationPack /
  // deleteInnovationPack; `library` listing of packs answers UNAVAILABLE — templates/ port evidence).
  test.skip('GA-7 - deleting an innovation pack deletes its policy, its templates set policy and the policies of a template in it', () => {});

  // PHOENIX GAP: users cannot be deleted (no deleteUser; `deleteIdentity` removes only the Kratos identity, the Phoenix
  // user and its settings stay).
  test.skip('GA-8 - deleting a user deletes its settings policy, and its pending application with its policy (control)', () => {});
});
