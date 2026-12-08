import {
  Audience,
  addToSpaceByInvitation,
  addToSubspace,
  createPost,
  joinSpace,
  matrixClient,
  matrixRoomId,
  PostKind,
  readPost,
  setSpaceAudience,
  TestScenarioFactory,
  TestUser,
  TestUserManager,
  unwrap,
  type ScenarioSpace,
} from '@alkemio/tests-lib';
import { ActivityType, getSpaceActivity, refsOf, waitForSpaceActivity, type ActivityEntry } from './activity-log-params';
import { createDocumentPost } from '../callout/phoenix-posts.helpers';

/**
 * One space level's activity log on Phoenix (`spaceActivity`), shared by the L0 / L1 / L2 suites so each keeps its
 * own case titles. Rules: docs/qa/server-rebuild/knowledge/activity-logs.md ACT-01/02/03/06/07/10/20/21/22/29.
 *
 * The scenario: the global admin creates the tree (L0 open membership); the target level starts with no community
 * of its own (only the creator), so its log is exactly what the cases write.
 */
export type LevelSuiteTitles = {
  log: string;
  fresh: string;
  draft: string;
  memberJoined: string;
  allKinds: string;
  access: string;
  privateParent: string;
  privateReaders: string;
  privateRefused: string;
  publicParent: string;
  publicReaders: string;
};

export const describeLevelActivity = (depth: 0 | 1 | 2, name: string, t: LevelSuiteTitles) => {
  let root: ScenarioSpace;
  let target: ScenarioSpace;
  const empty = { members: [] as TestUser[], admins: [] as TestUser[] };

  beforeAll(async () => {
    const open = { membership_policy: 'open' };
    const l2 = depth === 2 ? { community: empty, settings: open } : undefined;
    const l1 =
      depth >= 1
        ? { community: depth === 1 ? empty : { members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN], admins: [] }, settings: open, subspace: l2 }
        : undefined;
    const scenario = await TestScenarioFactory.createBaseScenario({
      name,
      space: {
        settings: open,
        community: depth === 0 ? empty : { members: [TestUser.SPACE_MEMBER], admins: [TestUser.SPACE_ADMIN] },
        subspace: l1,
      },
    });
    root = scenario.space!;
    target = depth === 0 ? root : depth === 1 ? root.subspace! : root.subspace!.subspace!;
  });

  const ids = async () => ({
    ga: await TestUserManager.id(TestUser.GLOBAL_ADMIN),
    sa: await TestUserManager.id(TestUser.SPACE_ADMIN),
    sm: await TestUserManager.id(TestUser.SPACE_MEMBER),
  });

  describe(t.log, () => {
    // ACT-29: a fresh space's log holds member-joined entries only (the seeded members); a subspace with no
    // community of its own has nothing else either.
    test(t.fresh, async () => {
      const { entries, error } = await getSpaceActivity(target.id, TestUser.GLOBAL_ADMIN);
      expect(error).toBeUndefined();
      expect(entries.filter(e => e.type !== ActivityType.MemberJoined)).toEqual([]);
    });

    // ACT-02: a draft writes nothing.
    test(t.draft, async () => {
      const draft = unwrap(
        await createPost(
          { parent: target.id, stage: target.stages[0]?.id, displayName: `draft-${name}`, publish: false },
          TestUser.GLOBAL_ADMIN
        ),
        'draft post'
      ).createPost.node;
      await new Promise(r => setTimeout(r, 2_000));
      const { entries } = await getSpaceActivity(target.id, TestUser.GLOBAL_ADMIN);
      expect(entries.filter(e => refsOf(e).includes(draft.id))).toEqual([]);
    });

    // ACT-10: every member grant writes a member-joined entry naming the joiner and who acted.
    test(t.memberJoined, async () => {
      const { ga, sa, sm } = await ids();
      // Individually joined (open policy): the joiner acts.
      unwrap(await joinSpace(target.id, sm, TestUser.SPACE_MEMBER), 'join');
      // Added by an admin: invitation accepted on the top level, a direct grant below it.
      if (depth === 0) await addToSpaceByInvitation(target.id, { id: sa, actor: TestUser.SPACE_ADMIN }, ['member'], TestUser.GLOBAL_ADMIN);
      else await addToSubspace(target.id, sa, [], TestUser.GLOBAL_ADMIN);

      const joined = (await waitForSpaceActivity(target.id, TestUser.GLOBAL_ADMIN, es =>
        [sm, sa].every(id => es.some(e => e.type === ActivityType.MemberJoined && e.payload?.attribution?.member === id))
      )).entries.filter(e => e.type === ActivityType.MemberJoined);

      const self = joined.find(e => e.payload.attribution.member === sm)!;
      expect(self.payload.attribution.effective).toBe(sm);
      const added = joined.find(e => e.payload.attribution.member === sa)!;
      expect(added).toBeDefined();
      if (depth > 0) expect(added.payload.attribution.effective).toBe(ga);
    });

    // ACT-01/03: publication and a response each write their entry.
    const publishAndRespond = async () => {
      const callout = unwrap(
        await createPost(
          { parent: target.id, stage: target.stages[0]?.id, displayName: `callout-${name}`, publish: true, responseKind: PostKind.TEXT },
          TestUser.GLOBAL_ADMIN
        ),
        'callout'
      ).createPost.node;
      const response = unwrap(await createPost({ parent: callout.id, displayName: `post-${name}` }, TestUser.GLOBAL_ADMIN), 'response')
        .createPost.node;
      return { callout, response };
    };
    const about = (ids: string[]) => (e: ActivityEntry) => refsOf(e).some(r => ids.includes(r));

    test(`${t.allKinds.split(',')[0]} and POST_CREATED, when a callout is published and contributed to`, async () => {
      const { callout, response } = await publishAndRespond();
      const ours = about([callout.id, response.id]);
      const wanted = [ActivityType.CalloutPublished, ActivityType.PostCreated];
      const { entries } = await waitForSpaceActivity(target.id, TestUser.GLOBAL_ADMIN, es =>
        wanted.every(type => es.some(e => e.type === type && ours(e)))
      );
      const published = entries.find(e => e.type === ActivityType.CalloutPublished && ours(e))!;
      expect(published.payload.post_id).toBe(callout.id);
      expect(published.actor?.id).toBe(await TestUserManager.id(TestUser.GLOBAL_ADMIN));
      const created = entries.find(e => e.type === ActivityType.PostCreated && ours(e))!;
      expect(created.payload.post_id).toBe(response.id);
    });

    // ACT-01/03: a whiteboard contributed to a callout writes whiteboard-created (the WHITEBOARD_CREATED part of the
    // legacy case below; written since phoenix develop 78226a9).
    test('WHITEBOARD_CREATED, when a whiteboard is contributed to a callout', async () => {
      const callout = unwrap(
        await createPost(
          {
            parent: target.id,
            stage: target.stages[0]?.id,
            displayName: `wb-callout-${name}`,
            publish: true,
            responseKind: PostKind.DOCUMENT,
            responsePolicy: { allowed_document_types: ['excalidraw'] },
          },
          TestUser.GLOBAL_ADMIN
        ),
        'whiteboard callout'
      ).createPost.node;
      const whiteboard = await createDocumentPost(callout.id, `wb-${name}`, 'excalidraw', TestUser.GLOBAL_ADMIN);
      const ours = about([whiteboard.id, whiteboard.documentId]);

      const { entries } = await waitForSpaceActivity(target.id, TestUser.GLOBAL_ADMIN, es =>
        es.some(e => e.type === ActivityType.WhiteboardCreated && ours(e))
      );

      const created = entries.filter(e => e.type === ActivityType.WhiteboardCreated && ours(e));
      expect(created).toHaveLength(1);
      expect(created[0].actor?.id).toBe(await TestUserManager.id(TestUser.GLOBAL_ADMIN));
    });

    // PHOENIX GAP (seen 2026-12-03, again 2026-12-08 on develop 78226a9): comments write no activity.
    // `config.activityKinds` declares post-comment and discussion-comment, but core has no producer for them (no Go
    // reference to either kind outside the registry and the MCP reader): 12 s after a comment on a response and one in
    // the callout's own room (Matrix), `spaceActivity` held callout-published, post-created, whiteboard-created and
    // memo-created only. The whiteboard part of this legacy case runs above.
    test.skip(t.allKinds, async () => {
      const { callout, response } = await publishAndRespond();
      const room = async (id: string) => matrixRoomId((unwrap(await readPost(id, TestUser.GLOBAL_ADMIN), 'room').post as any).room.id);
      await matrixClient(TestUser.GLOBAL_ADMIN).sendMessage(await room(response.id), 'test message on post');
      await matrixClient(TestUser.GLOBAL_ADMIN).sendMessage(await room(callout.id), 'comment on discussion callout');
      const ours = about([callout.id, response.id]);
      const wanted = [ActivityType.PostComment, ActivityType.DiscussionComment];
      const { entries } = await waitForSpaceActivity(target.id, TestUser.GLOBAL_ADMIN, es =>
        wanted.every(type => es.some(e => e.type === type && ours(e)))
      );
      for (const type of wanted) expect(entries.some(e => e.type === type && ours(e)), type).toBe(true);
    });
  });

  // ACT-20/21/22: whoever may read the space's content reads its log; an outsider of a private space is refused.
  describe(t.access, () => {
    beforeAll(async () => {
      const { sa, sm } = await ids();
      await addToSpaceByInvitation(root.id, { id: sa, actor: TestUser.SPACE_ADMIN }, ['member', 'admin'], TestUser.GLOBAL_ADMIN);
      await addToSpaceByInvitation(root.id, { id: sm, actor: TestUser.SPACE_MEMBER }, ['member'], TestUser.GLOBAL_ADMIN);
    });

    describe(t.privateParent, () => {
      beforeAll(async () => {
        unwrap(await setSpaceAudience(root.id, Audience.Restricted, TestUser.GLOBAL_ADMIN), 'private root');
        if (depth > 0) unwrap(await setSpaceAudience(target.id, Audience.Public, TestUser.GLOBAL_ADMIN), 'public target');
      });

      test.each`
        userRole
        ${TestUser.GLOBAL_ADMIN}
        ${TestUser.SPACE_ADMIN}
        ${TestUser.SPACE_MEMBER}
      `(t.privateReaders, async ({ userRole }) => {
        const { entries, error } = await getSpaceActivity(target.id, userRole);
        expect(error).toBeUndefined();
        expect(entries.length).toBeGreaterThan(0);
        expect(entries.every(e => e.space?.id === target.id)).toBe(true);
      });

      test.each`
        userRole
        ${TestUser.NON_SPACE_MEMBER}
      `(t.privateRefused, async ({ userRole }) => {
        const { entries, error } = await getSpaceActivity(target.id, userRole);
        // A space the caller may not see reads as not found (FC-D36) — and reveals nothing of the log.
        expect(error?.errors[0]?.code ?? 'EMPTY').toMatch(/NOT_FOUND|FORBIDDEN|EMPTY/);
        expect(entries).toEqual([]);
      });
    });

    describe(t.publicParent, () => {
      beforeAll(async () => {
        unwrap(await setSpaceAudience(root.id, Audience.Public, TestUser.GLOBAL_ADMIN), 'public root');
        if (depth > 0) unwrap(await setSpaceAudience(target.id, Audience.Public, TestUser.GLOBAL_ADMIN), 'public target');
      });

      test.each`
        userRole
        ${TestUser.GLOBAL_ADMIN}
        ${TestUser.SPACE_ADMIN}
        ${TestUser.SPACE_MEMBER}
        ${TestUser.NON_SPACE_MEMBER}
      `(t.publicReaders, async ({ userRole }) => {
        const { entries, error } = await getSpaceActivity(target.id, userRole);
        expect(error).toBeUndefined();
        expect(entries.length).toBeGreaterThan(0);
        expect(entries.every(e => e.space?.id === target.id)).toBe(true);
      });
    });
  });
};
