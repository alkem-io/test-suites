 
/**
 * Orphan-free deletion — group A (alkem-io/server#6614, fix alkem-io/server#6678)
 *
 * Plan: ./orphan-free-deletion-test-plan.md (rows D-1 and D-2). Rules: docs/qa/server-rebuild/knowledge/orphan-free-deletion.md.
 *
 * Phoenix has no per-entity `authorization_policy` rows; a delete is the tombstone transition (S19-DELETE-TOMBSTONE).
 * The oracle (`_support/owned-records.ts`): every owned record the admin could read reads as null after the delete,
 * and no live entity is left under the deleted root.
 *
 * Phoenix delete paths (seen 2026-12-08 on develop 78226a9): `deleteStage` (innovation-flow state), `deletePost`
 * (callouts incl. polls, responses, forum discussions), `deleteTemplate`, `deleteCatalogue` (an innovation pack) and
 * `parkActor(id, SCRUB)` (a user; phoenix functional-changes FC-I3, signed: the id stays as a "Deleted user", the
 * person's data goes). `deleteSpace` (GA-4) is served since the re-check of 2026-12-14 on develop 3f4861a.
 * GA-5, GA-7 and GA-8 read the API only.
 */
import {
  apply,
  createInnovationPack,
  createPost,
  deleteCatalogue,
  deletePost,
  deleteStage,
  execute,
  matrixRoomId,
  parkActor,
  ParkMode,
  PostKind,
  readForum,
  readPlatformConfig,
  readPost,
  readSpace,
  readTemplateDefaults,
  readTemplates,
  readUserSettings,
  setTemplateDefault,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateSpace,
  updateSpaceSettings,
  upsertStage,
} from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { createCallout, createResponse, must } from '@functional-api/callout/phoenix-posts.helpers';
import { plainUser } from '@functional-api/_support/platform-users';
import { newSpace, requestsOn } from '@functional-api/journey/conversion/move.support';
import { captureTemplate, postsByName, templateIds } from '@functional-api/templates/template-capture.support';
import { deleteTemplate } from '@functional-api/templates/template.request.params';
import { updatesRoomOf } from '@functional-api/communications/communication.params';
import { clientFor } from '@functional-api/communications/conversations/conversation.request.params';
import { expectGone, expectNoLiveDescendants, expectReadable } from './_support/owned-records';
import { deleteSpace } from '@functional-api/journey/space/space.request.params';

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

/** A community-guidelines template written from nothing in a library (a space or a pack); returns its id. */
const guidelinesTemplate = async (scope: string, displayName: string): Promise<string> => {
  const res = await execute<any, any>(
    `mutation GuidelinesTemplate($scope: UUID!, $about: UpdateAboutInput, $init: TemplateInitInput) {
      createTemplate(scope: $scope, kind: GUIDELINES, about: $about, init: $init) { node { id } }
    }` as any,
    { scope, about: { displayName }, init: { section: { value: JSON.stringify('Be kind.') } } },
    TestUser.GLOBAL_ADMIN
  );
  return must(res, 'create guidelines template').createTemplate.node.id;
};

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

  // Was a PHOENIX GAP on 2026-12-08 (develop 78226a9: no `deleteSpace` in the schema). Re-checked 2026-12-14 on
  // develop 3f4861a: `deleteSpace(id)` is served. On Phoenix the guidelines are a field of the space and a flow
  // state is read through its space, so both go with the space node; the library (templates, their bodies, the
  // default for new subspaces) and the Matrix space with its updates room are checked on their own.
  test('GA-4 - deleting a space deletes the policies of its guidelines, innovation flow and states, communication and updates room, templates manager, defaults, set and templates', async () => {
    const space = await newSpace({ account: (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId });
    must(await updateSpace(space.id, { guidelines: { value: 'Be kind.' } } as any, TestUser.GLOBAL_ADMIN), 'write guidelines');
    const before = must(await readSpace(space.id, TestUser.GLOBAL_ADMIN), 'read space').node as any;
    expect(before.guidelines, 'the space has guidelines').toBeTruthy();
    expect((await stagesOf(space.id)).length, 'the flow has states').toBeGreaterThan(0);
    // The library: a callout template, a guidelines template, and a space template that is the default for new
    // subspaces (made from a subspace, which is deleted first: a space with a live subspace is not deleted).
    const callout = await createCallout(space.id, { displayName: tag('space-callout'), responseKind: PostKind.TEXT }, TestUser.GLOBAL_ADMIN);
    const calloutTemplate = await captureTemplate({ scope: space.id, kind: 'POST', source: callout.id, displayName: tag('space-callout-template') });
    const guidelines = await guidelinesTemplate(space.id, tag('space-guidelines-template'));
    const subspace = await newSpace({ parent: space.id });
    const spaceTemplate = await captureTemplate({ scope: space.id, kind: 'SPACE', source: subspace.id, displayName: tag('space-default-template') });
    must(await setTemplateDefault(space.id, 'subspace_default', TestUser.GLOBAL_ADMIN, { template: spaceTemplate.id }), 'set the subspace default');
    const defaults = must(await readTemplateDefaults(space.id, TestUser.GLOBAL_ADMIN), 'template defaults').templateDefaults;
    expect(defaults.find(entry => entry.slot === 'subspace_default')?.template?.id).toBe(spaceTemplate.id);
    // Communication: the space's Matrix space and the updates room under it.
    const matrixSpace = await matrixRoomId(space.id);
    const hierarchyOf = () => clientFor(TestUser.GLOBAL_ADMIN).request('GET', `/v1/rooms/${encodeURIComponent(matrixSpace)}/hierarchy`);
    const updatesRoom = await updatesRoomOf(space, space.displayName);
    expect((await hierarchyOf()).body.rooms.map((room: { room_id: string }) => room.room_id)).toContain(updatesRoom);
    const owned = [space.id, callout.id, await roomOf(callout.id), calloutTemplate.id, calloutTemplate.body.id, guidelines, spaceTemplate.id, spaceTemplate.body.id];
    await expectReadable(owned);

    // The subspace first, as a space of its own ...
    const subspaceDeleted = await deleteSpace(subspace.id);
    expect(subspaceDeleted.error, JSON.stringify(subspaceDeleted.error)).toBeUndefined();
    await expectGone([subspace.id], 'deleted subspace');
    // ... which takes nothing of its parent with it (control).
    await expectReadable(owned);

    const deleted = await deleteSpace(space.id);

    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
    expect(deleted.data!.deleteSpace.deletedId).toBe(space.id);
    await expectGone(owned, 'deleted space');
    // The library and its defaults no longer answer.
    expect((await readTemplates(space.id, TestUser.GLOBAL_ADMIN)).error?.errors[0].code).toBe('NOT_FOUND');
    expect((await readTemplateDefaults(space.id, TestUser.GLOBAL_ADMIN)).error?.errors[0].code).toBe('NOT_FOUND');
    // Neither does the Matrix space that held the updates room.
    expect((await hierarchyOf()).status).toBe(404);
  });

  // DEL-15: a template takes its content with it.
  test('GA-5 - deleting a template deletes its policy, its profile policy and its content policies (callout and community-guidelines kinds)', async () => {
    const space = baseScenario.space.id;
    const callout = await createCallout(space, { displayName: tag('tpl-callout'), responseKind: PostKind.TEXT }, TestUser.GLOBAL_ADMIN);
    const calloutTemplate = await captureTemplate({ scope: space, kind: 'POST', source: callout.id, displayName: tag('callout-template') });
    const guidelines = await guidelinesTemplate(space, tag('guidelines-template'));
    // The callout template owns its own copy of the callout.
    expect(calloutTemplate.body.id).not.toBe(callout.id);
    await expectReadable([calloutTemplate.id, calloutTemplate.body.id, guidelines]);
    expect(await templateIds(space, 'POST')).toContain(calloutTemplate.id);

    must(await deleteTemplate(calloutTemplate.id, TestUser.GLOBAL_ADMIN), 'delete callout template');
    must(await deleteTemplate(guidelines, TestUser.GLOBAL_ADMIN), 'delete guidelines template');

    await expectGone([calloutTemplate.id, calloutTemplate.body.id, guidelines], 'deleted templates');
    expect(await templateIds(space, 'POST')).not.toContain(calloutTemplate.id);
    // Control: the live callout the template was made from is not the template's to take.
    await expectReadable([callout.id]);
  });

  test('GA-5 - deleting a space template deletes the space it carries and the posts in it', async () => {
    const source = await newSpace({ parent: baseScenario.space.id });
    const post = await createCallout(source.id, { displayName: tag('tpl-space-post') }, TestUser.GLOBAL_ADMIN);
    const template = await captureTemplate({ scope: baseScenario.space.id, kind: 'SPACE', source: source.id, displayName: tag('space-template') });
    const copiedPost = (await postsByName(template.body.id))[post.displayName];
    expect(copiedPost, 'the template holds its own copy of the post').toBeDefined();
    const owned = [template.id, template.body.id, copiedPost.id];
    await expectReadable(owned);

    must(await deleteTemplate(template.id, TestUser.GLOBAL_ADMIN), 'delete space template');

    await expectGone(owned, 'deleted space template');
    await expectReadable([source.id, post.id]);
  });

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

  // DEL-19: an innovation pack takes its templates with it.
  test('GA-7 - deleting an innovation pack deletes its policy, its templates set policy and the policies of a template in it', async () => {
    const account = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId;
    const packId = must(await createInnovationPack(account, tag('pack'), TestUser.GLOBAL_ADMIN), 'create pack').createCatalogue.id as string;
    const callout = await createCallout(baseScenario.space.id, { displayName: tag('pack-callout') }, TestUser.GLOBAL_ADMIN);
    const calloutTemplate = await captureTemplate({ scope: packId, kind: 'POST', source: callout.id, displayName: tag('pack-callout-template') });
    const guidelines = await guidelinesTemplate(packId, tag('pack-guidelines-template'));
    const owned = [packId, calloutTemplate.id, calloutTemplate.body.id, guidelines];
    await expectReadable(owned);
    expect(await templateIds(packId, 'POST')).toEqual([calloutTemplate.id]);

    must(await deleteCatalogue(packId, TestUser.GLOBAL_ADMIN), 'delete pack');

    await expectGone(owned, 'deleted innovation pack');
    await expectReadable([callout.id]);
  });

  /** A fresh user with a pending application to a fresh space that takes applications. */
  const userWithApplication = async () => {
    const account = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId;
    const space = await newSpace({ account });
    must(await updateSpaceSettings(space.id, { membership_policy: 'applications' } as any, TestUser.GLOBAL_ADMIN), 'open applications');
    const user = await plainUser('ofd-gone');
    must(await apply(space.id, user.id, [], user.actor), 'apply');
    const application = (await requestsOn(space.id)).find(r => r.actor === user.id);
    expect(application, 'the application is pending before the delete').toEqual(expect.objectContaining({ state: 'NEW' }));
    return { space, user, applicationId: application!.id };
  };

  // DEL-04, first half: the user and their settings go.
  test('GA-8 - deleting a user deletes its settings', async () => {
    const { user } = await userWithApplication();
    expect(must(await readUserSettings(user.id, TestUser.GLOBAL_ADMIN), 'settings before').user?.id).toBe(user.id);

    must(await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN), 'delete user');

    await expectGone([user.id], 'deleted user');
    expect(must(await readUserSettings(user.id, TestUser.GLOBAL_ADMIN), 'settings after').user).toBeNull();
  });

  // PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): a deleted user's pending application stays. Sent
  // `parkActor(id: <user with a NEW application>, mode: SCRUB)` as the platform admin, then `requests(resource: <the
  // space>)`: the application is still listed in state NEW with no actor, and `node(id: <application>)` still reads.
  // The rule (DEL-04; legacy GA-8 control): pending applications and invitations are removed with the user. No ledger
  // row keeps them (FC-I3 is about the actor's identity and historical references).
  // Issue: alkem-io/server-go#204 (filed 2026-12-15).
  test.skip('GA-8 - deleting a user deletes its pending application (control)', async () => {
    const { space, user, applicationId } = await userWithApplication();
    await expectReadable([applicationId]);

    must(await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN), 'delete user');

    expect((await requestsOn(space.id)).map(r => r.id)).not.toContain(applicationId);
    await expectGone([applicationId], 'application of the deleted user');
  });
});
