import { PostKind, TestUser, UniqueIDGenerator, updatePost } from '@alkemio/tests-lib';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import {
  codeOf,
  commentRoomOf,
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

// ToDo (legacy: never enabled) — a discussion callout with comments disabled refuses new comments with CALLOUT_CLOSED.
describe.skip('Callout - Close State - User Privileges Discussions', () => {
  describe('Discussion Callout - Close State ', () => {
    describe('DDT Users sending messages to closed discussion callout', () => {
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
      `('User: "$userRole" get error when send code to closed "$entity" callout', () => {});
    });
  });
});
