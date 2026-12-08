import { PostKind, TestUser, UniqueIDGenerator, updatePost } from '@alkemio/tests-lib';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import {
  codeOf,
  commentRoomOf,
  commentTexts,
  createCallout,
  createResponse,
  must,
  readPostAs,
  responsesOf,
  sendCommentRaw,
} from '../phoenix-posts.helpers';
import { createPost, deletePost } from '@alkemio/tests-lib';

/**
 * Phoenix: a callout's contribution settings are the post's `responsePolicy`: closing it is `accept_new: false`
 * (legacy `contribution.enabled: false`), admins-only is `who: 'admins'` (legacy `canAddContributions: ADMINS`).
 * Comments are the response post's Matrix room. Refusals are Phoenix codes (FORBIDDEN, or NOT_FOUND for a target the
 * caller may not see, FC-D36); there is no CALLOUT_CLOSED code.
 */
const uniqueId = UniqueIDGenerator.getID();

const expectRefused = (res: any) => {
  expect(['FORBIDDEN', 'NOT_FOUND', 'VALIDATION']).toContain(codeOf(res));
};

let calloutId = '';

const getIdentifier = (entity: string, spaceId: string, subspaceId: string, subsubspaceId: string) =>
  entity === 'space' ? spaceId : entity === 'subspace' ? subspaceId : subsubspaceId;

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'callout-close-state',
  space: {
    collaboration: {
      addPostCallout: true,
      addPostCollectionCallout: true,
      addWhiteboardCallout: true,
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSPACE_MEMBER,
        TestUser.SUBSPACE_ADMIN,
        TestUser.SUBSUBSPACE_MEMBER,
        TestUser.SUBSUBSPACE_ADMIN,
      ],
    },
    subspace: {
      collaboration: {
        addPostCallout: true,
        addPostCollectionCallout: true,
        addWhiteboardCallout: true,
        addTutorialCallouts: false,
      },
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [
          TestUser.SUBSPACE_MEMBER,
          TestUser.SUBSPACE_ADMIN,
          TestUser.SUBSUBSPACE_MEMBER,
          TestUser.SUBSUBSPACE_ADMIN,
        ],
      },
      subspace: {
        collaboration: {
          addPostCallout: true,
          addPostCollectionCallout: true,
          addWhiteboardCallout: true,
          addTutorialCallouts: false,
        },
        community: {
          admins: [TestUser.SUBSUBSPACE_ADMIN],
          members: [TestUser.SUBSUBSPACE_MEMBER, TestUser.SUBSUBSPACE_ADMIN],
        },
      },
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Callouts - Close State', () => {
  afterEach(async () => {
    await deletePost(calloutId, TestUser.GLOBAL_ADMIN);
  });

  test('Close callout that has not been published', async () => {
    calloutId = (
      await createCallout(
        baseScenario.space.id,
        { displayName: `check-${uniqueId}`, responseKind: PostKind.TEXT, publish: false },
        TestUser.GLOBAL_ADMIN
      )
    ).id;
    must(await updatePost(calloutId, { responsePolicy: { accept_new: false } }, TestUser.GLOBAL_ADMIN), 'close');

    const res = await createPost(
      { parent: calloutId, displayName: 'postDisplayName', kind: PostKind.TEXT, publish: true },
      TestUser.SPACE_MEMBER
    );

    // Assert
    expectRefused(res);
    expect(await responsesOf(calloutId, TestUser.GLOBAL_ADMIN)).toEqual([]);
    expect((await readPostAs(calloutId, TestUser.GLOBAL_ADMIN))?.status).toEqual('DRAFT');
  });

  test('Close callout that has been published', async () => {
    calloutId = (
      await createCallout(baseScenario.space.id, { displayName: `check-pub-${uniqueId}`, responseKind: PostKind.TEXT }, TestUser.GLOBAL_ADMIN)
    ).id;
    must(await updatePost(calloutId, { responsePolicy: { accept_new: false } }, TestUser.GLOBAL_ADMIN), 'close');

    const res = await createPost(
      { parent: calloutId, displayName: 'postDisplayName', kind: PostKind.TEXT, publish: true },
      TestUser.SPACE_MEMBER
    );

    // Assert: legacy CALLOUT_CLOSED → a Phoenix refusal.
    expectRefused(res);
    expect(await responsesOf(calloutId, TestUser.GLOBAL_ADMIN)).toEqual([]);
    expect((await readPostAs(calloutId, TestUser.GLOBAL_ADMIN))?.status).toEqual('PUBLISHED');
  });
});

// The suite contains scenarios for 'post create' and 'post comment'. Post Update / Delete to be added on later stage (low priority)
describe('Callout - Close State - User Privileges Posts', () => {
  let spaceCalloutId = '';
  let subspaceCalloutId = '';
  let subsubspaceCalloutId = '';
  let postCommentsIdSpace = '';
  let postCommentsIdSubspace = '';
  let postCommentsIdSubsubspace = '';

  beforeAll(async () => {
    const preconditions = async (calloutId: string) => {
      const response = await createResponse(calloutId, { displayName: 'postDisplayName' }, TestUser.GLOBAL_ADMIN);
      must(
        await updatePost(calloutId, { commentsEnabled: true, responsePolicy: { who: 'admins', accept_new: true } }, TestUser.GLOBAL_ADMIN),
        'admins only'
      );
      return (await commentRoomOf(response.id, TestUser.GLOBAL_ADMIN)) ?? '';
    };

    spaceCalloutId = baseScenario.space.collaboration.calloutPostCollectionId;
    postCommentsIdSpace = await preconditions(spaceCalloutId);
    subspaceCalloutId = baseScenario.subspace.collaboration.calloutPostCollectionId;
    postCommentsIdSubspace = await preconditions(subspaceCalloutId);
    subsubspaceCalloutId = baseScenario.subsubspace.collaboration.calloutPostCollectionId;
    postCommentsIdSubsubspace = await preconditions(subsubspaceCalloutId);
  });

  describe('Send Comment to Post - Callout Close State ', () => {
    describe('DDT Users sending messages to closed callout post', () => {
      test.each`
        userRole                       | message          | entity
        ${TestUser.SPACE_ADMIN}        | ${'sendComment'} | ${'space'}
        ${TestUser.SPACE_MEMBER}       | ${'sendComment'} | ${'space'}
        ${TestUser.SUBSPACE_ADMIN}     | ${'sendComment'} | ${'subspace'}
        ${TestUser.SUBSPACE_MEMBER}    | ${'sendComment'} | ${'subspace'}
        ${TestUser.SUBSUBSPACE_ADMIN}  | ${'sendComment'} | ${'subsubspace'}
        ${TestUser.SUBSUBSPACE_MEMBER} | ${'sendComment'} | ${'subsubspace'}
      `(
        'User: "$userRole" can send message to closed "$entity" callout post',
        async ({ userRole, message, entity }) => {
          const id = getIdentifier(entity, postCommentsIdSpace, postCommentsIdSubspace, postCommentsIdSubsubspace);
          const res = await sendCommentRaw(id, message, userRole);
          expect(res.status, JSON.stringify(res.body)).toBe(200);
          expect(res.body.event_id).toMatch(/^\$/);
        }
      );

      test.each`
        userRole                     | entity
        ${TestUser.NON_SPACE_MEMBER} | ${'space'}
        ${TestUser.NON_SPACE_MEMBER} | ${'subspace'}
        ${TestUser.NON_SPACE_MEMBER} | ${'subsubspace'}
      `(
        'User: "$userRole" cannot send message to closed "$entity" callout post',
        async ({ userRole, entity }) => {
          const id = getIdentifier(entity, postCommentsIdSpace, postCommentsIdSubspace, postCommentsIdSubsubspace);
          const res = await sendCommentRaw(id, 'sendComment', userRole);
          expect(res.status).toBe(403);
        }
      );
    });
  });

  describe('Create Post - Callout Close State ', () => {
    describe('DDT Users create post to closed callout', () => {
      // A null message marks a refusal. Phoenix: the admins-only refusal of a member is FORBIDDEN (legacy message
      // 'Only admins are allowed to contribute to this Callout').
      test.each`
        userRole                       | message                                                    | entity
        ${TestUser.SPACE_ADMIN}        | ${'"data":{"createContributionOnCallout"'}                 | ${'space'}
        ${TestUser.SPACE_MEMBER}       | ${'Only admins are allowed to contribute to this Callout'} | ${'space'}
        ${TestUser.NON_SPACE_MEMBER}   | ${null}                                                    | ${'space'}
        ${TestUser.SUBSPACE_ADMIN}     | ${'"data":{"createContributionOnCallout"'}                 | ${'subspace'}
        ${TestUser.SUBSPACE_MEMBER}    | ${'Only admins are allowed to contribute to this Callout'} | ${'subspace'}
        ${TestUser.NON_SPACE_MEMBER}   | ${null}                                                    | ${'subspace'}
        ${TestUser.SUBSUBSPACE_ADMIN}  | ${'"data":{"createContributionOnCallout"'}                 | ${'subsubspace'}
        ${TestUser.SUBSUBSPACE_MEMBER} | ${'Only admins are allowed to contribute to this Callout'} | ${'subsubspace'}
        ${TestUser.NON_SPACE_MEMBER}   | ${null}                                                    | ${'subsubspace'}
      `(
        'User: "$userRole" get error when create post to closed "$entity" callout',
        async ({ userRole, message, entity }) => {
          const id = getIdentifier(entity, spaceCalloutId, subspaceCalloutId, subsubspaceCalloutId);
          const res = await createPost({ parent: id, displayName: 'postDisplayName', kind: PostKind.TEXT, publish: true }, userRole);

          if (message === null) {
            expectRefused(res);
          } else if (message.startsWith('"data"')) {
            expect(codeOf(res), JSON.stringify(res)).toBeUndefined();
          } else {
            expect(codeOf(res)).toBe('FORBIDDEN');
          }
        }
      );
    });
  });
});

/**
 * A callout whose comments are switched off refuses new comments (legacy title "closed discussion callout").
 *
 * Legacy never ran these rows (`describe.skip`, "ToDo") and never enforced the switch: callout knowledge CAL-24 logs
 * "turning comments off later does not stop posting on the server", with finding F2 (Product, 2026-11-20): "Wanted,
 * tracked: the server refuses messages when comments are off". The rows expected CALLOUT_CLOSED for members and
 * FORBIDDEN_POLICY for a non-member.
 *
 * Phoenix enforces the switch (seen 2026-12-08 on develop 78226a9): after `updatePost(commentsEnabled: false)` a send
 * to the post's comment room is refused 403 M_FORBIDDEN for everybody, admins included, and `can.comment` is false.
 * That is the wanted behaviour of F2 and what these rows always asked for, so they run — but it is a change from
 * what legacy does and it has no row in phoenix specs/000-domain-model/functional-changes.md (reported for a ruling).
 * A Matrix refusal carries one code for both reasons: a closed thread and a missing right are both M_FORBIDDEN, so
 * the member rows are told apart from the non-member rows by their control: the same member's comment was accepted
 * on the same callout before the switch went off.
 */
describe('Callout - Close State - User Privileges Discussions', () => {
  const ENTITIES = ['space', 'subspace', 'subsubspace'] as const;
  type Entity = (typeof ENTITIES)[number];
  const MEMBERS: Record<Entity, TestUser> = {
    space: TestUser.SPACE_MEMBER,
    subspace: TestUser.SUBSPACE_MEMBER,
    subsubspace: TestUser.SUBSUBSPACE_MEMBER,
  };
  const callouts = {} as Record<Entity, { id: string; room: string }>;

  beforeAll(async () => {
    const parents: Record<Entity, string> = {
      space: baseScenario.space.id,
      subspace: baseScenario.subspace.id,
      subsubspace: baseScenario.subsubspace.id,
    };
    for (const entity of ENTITIES) {
      const post = await createCallout(parents[entity], { displayName: `discussion-${entity}-${uniqueId}`, kind: PostKind.TEXT }, TestUser.GLOBAL_ADMIN);
      const room = await commentRoomOf(post.id, TestUser.GLOBAL_ADMIN);
      if (!room) throw new Error(`the ${entity} callout has no comment room`);
      callouts[entity] = { id: post.id, room };
      // Positive control of every refusal below: while comments are on, the member's comment is accepted.
      const before = await sendCommentRaw(room, `comment before closing ${uniqueId}`, MEMBERS[entity]);
      if (before.status !== 200) throw new Error(`control: ${entity} member could not comment while comments were on: ${before.status}`);
      must(await updatePost(post.id, { commentsEnabled: false }, TestUser.GLOBAL_ADMIN), `comments off on the ${entity} callout`);
    }
  });

  afterAll(async () => {
    for (const entity of ENTITIES) if (callouts[entity]) await deletePost(callouts[entity].id, TestUser.GLOBAL_ADMIN);
  });

  describe('Discussion Callout - Close State ', () => {
    describe('DDT Users sending messages to closed discussion callout', () => {
      // `code` is the legacy expectation, kept for the record; on Phoenix every row is a Matrix 403 M_FORBIDDEN.
      test.each`
        userRole                       | code                  | entity
        ${TestUser.SPACE_ADMIN}        | ${'CALLOUT_CLOSED'}   | ${'space'}
        ${TestUser.SPACE_MEMBER}       | ${'CALLOUT_CLOSED'}   | ${'space'}
        ${TestUser.NON_SPACE_MEMBER}   | ${'FORBIDDEN_POLICY'} | ${'space'}
        ${TestUser.SUBSPACE_ADMIN}     | ${'CALLOUT_CLOSED'}   | ${'subspace'}
        ${TestUser.SUBSPACE_MEMBER}    | ${'CALLOUT_CLOSED'}   | ${'subspace'}
        ${TestUser.NON_SPACE_MEMBER}   | ${'FORBIDDEN_POLICY'} | ${'subspace'}
        ${TestUser.SUBSUBSPACE_ADMIN}  | ${'CALLOUT_CLOSED'}   | ${'subsubspace'}
        ${TestUser.SUBSUBSPACE_MEMBER} | ${'CALLOUT_CLOSED'}   | ${'subsubspace'}
        ${TestUser.NON_SPACE_MEMBER}   | ${'FORBIDDEN_POLICY'} | ${'subsubspace'}
      `('User: "$userRole" get error when send code to closed "$entity" callout', async ({ userRole, entity }) => {
        const { id, room } = callouts[entity as Entity];
        const text = `comment on closed ${entity} callout by ${userRole} ${uniqueId}`;

        const res = await sendCommentRaw(room, text, userRole);

        expect(res.status).toBe(403);
        expect(res.errcode).toBe('M_FORBIDDEN');
        // Nothing was added: the thread holds the one comment sent before the switch went off.
        expect(await commentTexts(room, TestUser.GLOBAL_ADMIN)).toEqual([`comment before closing ${uniqueId}`]);
        expect((await readPostAs(id, TestUser.GLOBAL_ADMIN))?.commentsEnabled).toBe(false);
      });
    });
  });

  // The switch, not something else in the set-up, is what refuses: switched on again, the same member comments.
  test('switching comments on again lets the member comment', async () => {
    const { id, room } = callouts.space;
    must(await updatePost(id, { commentsEnabled: true }, TestUser.GLOBAL_ADMIN), 'comments on again');

    const res = await sendCommentRaw(room, `comment after reopening ${uniqueId}`, TestUser.SPACE_MEMBER);

    expect(res.status).toBe(200);
    expect(await commentTexts(room, TestUser.GLOBAL_ADMIN)).toEqual([`comment before closing ${uniqueId}`, `comment after reopening ${uniqueId}`]);
  });
});
