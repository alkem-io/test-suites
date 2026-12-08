import {
  deletePost,
  postDataPerSpaceCallout,
  getDataPerSpaceCallout,
  createPostOnCallout,
  updatePost,
  getPostData,
} from './post.request.params';
import { readPost, TestUser, TestUserManager, UniqueIDGenerator, matrixUserId } from '@alkemio/tests-lib';
import {
  commentRoomOf,
  commentTexts,
  deleteLink,
  redactCommentRaw,
  sendCommentRaw,
  upsertReference,
} from '../phoenix-posts.helpers';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

const uniqueId = UniqueIDGenerator.getID();

/**
 * Phoenix: a contribution is a text post under the callout post; its comments are the post's Matrix room; its
 * references are `reference` links (`upsertLink` / `deleteLink`). A refusal is FORBIDDEN, or NOT_FOUND when the
 * caller may not even see the target (FC-D36); messages are generic ("forbidden" / "not found").
 */
type ErrorResult = { error?: { errors: Array<Record<string, unknown>> } };

/** The caller is refused: FORBIDDEN, or NOT_FOUND for a target it may not see (FC-D36). */
const expectRefused = (res: ErrorResult) => {
  expect(['FORBIDDEN', 'NOT_FOUND']).toContain(res.error?.errors[0]?.code);
};

/** The legacy-shaped fields that do not depend on which read returned the post. */
const stable = (p: any) => (p ? { id: p.id, nameID: p.nameID, profile: p.profile } : p);

/** The global admin's read returns the post, with no error. */
const expectPostReadable = async (postId: string) => {
  const before = await getPostData(postId);
  expect(
    before.error === undefined && before.data?.lookup?.post?.id === postId,
    'the post is readable before the delete'
  ).toBe(true);
};

/**
 * The same global-admin read that returned the post before the delete now
 * returns no post, and any error it carries has the generic code. That read
 * succeeding beforehand shows this token may read the post, so the generic
 * answer afterwards means the post is gone rather than refused.
 */
const expectPostGone = async (postId: string) => {
  const after = await getPostData(postId);
  expect(
    after.data?.lookup?.post == null,
    'no post is returned after the delete'
  ).toBe(true);
  expect((after.error?.errors ?? []).map(e => e.code).filter(code => code !== 'NOT_FOUND')).toEqual([]);
};

let spacePostId = '';
let subspacePostId = '';
let subsubspacePostId = '';
let postNameID = '';
let postDisplayName = '';
let roomIdSpace = '';
let roomIdSubspace = '';
//let msessageId = '';

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'post-on-callout',
  space: {
    collaboration: {
      addPostCollectionCallout: true,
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
        addPostCollectionCallout: true,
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
          addPostCollectionCallout: true,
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

beforeEach(async () => {
  postNameID = `post-n-id-${uniqueId}`;
  postDisplayName = `post-d-name-${uniqueId}`;
});

describe('Posts - Create', () => {
  afterEach(async () => {
    await deletePost(spacePostId);
    await deletePost(subspacePostId);
    await deletePost(subsubspacePostId);
  });
  test('HM should create post on space callout', async () => {
    // Act
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID,
      TestUser.SPACE_MEMBER
    );
    const postDataCreate =
      resPostonSpace.data?.createContributionOnCallout.post;
    spacePostId =
      resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';

    const postsData = await getDataPerSpaceCallout(
      baseScenario.space.id,
      baseScenario.space.collaboration.calloutPostCollectionId,
      TestUser.SPACE_MEMBER
    );
    const data =
      postsData.data?.lookup?.callout?.contributions?.find(
        (c: { post?: { id: string } }) => c.post && c.post.id === spacePostId
      )?.post;

    // Assert
    expect(stable(data)).toEqual(stable(postDataCreate));
  });

  test('GA should create post on space callout without setting nameId', async () => {
    // Act
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName }
    );
    spacePostId =
      resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';
    const spacePostNameId =
      resPostonSpace.data?.createContributionOnCallout.post?.nameID;

    // Assert
    expect(spacePostNameId).toContain(postDisplayName);
  });

  test('NON-SM should NOT create post on space callout', async () => {
    // Act
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID,
      TestUser.NON_SPACE_MEMBER
    );

    // Assert
    expectRefused(resPostonSpace);
  });

  test('ChA should create post on subspace callout', async () => {
    // Act
    const resPostonSubspace = await createPostOnCallout(
      baseScenario.subspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID + 'ch',
      TestUser.SUBSPACE_ADMIN
    );

    const postDataCreate =
      resPostonSubspace.data?.createContributionOnCallout.post;
    subspacePostId =
      resPostonSubspace.data?.createContributionOnCallout.post?.id ?? '';

    const post = await getPostData(subspacePostId, TestUser.SUBSPACE_ADMIN);

    // Assert
    expect(stable(post.data?.lookup.post)).toEqual(stable(postDataCreate));
  });

  test('GA should create post on subsubspace callout', async () => {
    // Act
    const resPostonSubsubspace = await createPostOnCallout(
      baseScenario.subsubspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID + 'op'
    );

    const postDataCreate =
      resPostonSubsubspace.data?.createContributionOnCallout.post;
    subsubspacePostId =
      resPostonSubsubspace.data?.createContributionOnCallout.post?.id ?? '';

    const post = await getPostData(subsubspacePostId, TestUser.GLOBAL_ADMIN);

    // Assert
    expect(stable(post.data?.lookup.post)).toEqual(stable(postDataCreate));
  });
});

describe('Posts - Update', () => {
  beforeAll(async () => {
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName + 'forUpdates' },
      `post-name-id-up-${uniqueId}`
    );
    spacePostId =
      resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';
  });

  afterAll(async () => {
    await deletePost(spacePostId);
  });

  test('HM should NOT update post created on space callout from GA', async () => {
    // Act
    const resPostonSpace = await updatePost(
      spacePostId,
      postNameID,
      { profileData: { displayName: postDisplayName + 'HM update' } },
      TestUser.SPACE_MEMBER
    );

    // Assert
    expectRefused(resPostonSpace);
  });

  test('NON-HM should NOT update post created on space callout from GA', async () => {
    // Arrange
    const resPostonSpace = await updatePost(
      spacePostId,
      postNameID,
      { profileData: { displayName: postDisplayName + 'Non-HM update' } },
      TestUser.NON_SPACE_MEMBER
    );

    // Act
    expectRefused(resPostonSpace);
  });

  test('HA should update post created on space callout from GA', async () => {
    // Arrange
    const resPostonSpace = await updatePost(
      spacePostId,
      postNameID,
      { profileData: { displayName: postDisplayName + 'HA update' } },
      TestUser.SPACE_ADMIN
    );
    const postDataUpdate = resPostonSpace.data?.updatePost;

    // Act
    const postsData = await getDataPerSpaceCallout(
      baseScenario.space.id,
      baseScenario.space.collaboration.calloutPostCollectionId,
      TestUser.SPACE_ADMIN
    );
    const data =
      postsData.data?.lookup?.callout?.contributions?.find(
        (c: { post?: { id: string } }) =>
          c.post && c.post.id === postDataUpdate?.id
      )?.post;

    // Assert
    expect(stable(data)).toEqual(stable(postDataUpdate));
  });
  test('GA should update post created on space callout from GA', async () => {
    // Arrange
    const resPostonSpace = await updatePost(
      spacePostId,
      postNameID,
      { profileData: { displayName: postDisplayName + 'GA update' } },
      TestUser.GLOBAL_ADMIN
    );
    const postDataUpdate = resPostonSpace.data?.updatePost;

    // Act
    const postsData = await getDataPerSpaceCallout(
      baseScenario.space.id,
      baseScenario.space.collaboration.calloutPostCollectionId
    );
    const data =
      postsData.data?.lookup?.callout?.contributions?.find(
        (c: { post?: { id: string } }) =>
          c.post && c.post.id === postDataUpdate?.id
      )?.post;

    // Assert
    expect(stable(data)).toEqual(stable(postDataUpdate));
  });
});

test('HM should update post created on space callout from HM', async () => {
  // Arrange
  const resPostonSpaceEM = await createPostOnCallout(
    baseScenario.space.collaboration.calloutPostCollectionId,
    { displayName: postDisplayName + 'HM' },
    postNameID,
    TestUser.SPACE_MEMBER
  );
  const spacePostIdEM =
    resPostonSpaceEM.data?.createContributionOnCallout.post?.id ?? 'ß';

  // Act
  const resPostonSpace = await updatePost(
    spacePostIdEM,
    postNameID,
    { profileData: { displayName: postDisplayName + 'HM update' } },

    TestUser.SPACE_MEMBER
  );

  const postDataUpdate = resPostonSpace.data?.updatePost;

  // Act
  const postsData = await getDataPerSpaceCallout(
    baseScenario.space.id,
    baseScenario.space.collaboration.calloutPostCollectionId,
    TestUser.SPACE_MEMBER
  );
  const data =
    postsData.data?.lookup?.callout?.contributions?.find(
      (c: { post?: { id: string } }) => c.post && c.post.id === spacePostIdEM
    )?.post;

  // Assert
  expect(stable(data)).toEqual(stable(postDataUpdate));

  await deletePost(spacePostIdEM);
});

describe('Posts - Delete', () => {
  test('HM should NOT delete post created on space callout from GA', async () => {
    // Arrange
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID
    );

    spacePostId =
      resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';

    // Act
    const responseRemove = await deletePost(spacePostId, TestUser.SPACE_MEMBER);

    const postsData = await postDataPerSpaceCallout(
      baseScenario.space.id,
      baseScenario.space.collaboration.calloutPostCollectionId
    );

    // Assert
    expectRefused(responseRemove);
    expect(postsData).toHaveLength(1);
    await deletePost(spacePostId);
  });

  test('HM should delete post created on space callout from Himself', async () => {
    // Arrange
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID,
      TestUser.SPACE_MEMBER
    );

    spacePostId =
      resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';

    // Act
    await deletePost(spacePostId, TestUser.SPACE_MEMBER);
    const postsData = await postDataPerSpaceCallout(
      baseScenario.space.id,
      baseScenario.space.collaboration.calloutPostCollectionId
    );

    // Assert
    expect(postsData).toHaveLength(0);
  });

  test('HM should delete post created on space callout from EM', async () => {
    // Arrange
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID,
      TestUser.SPACE_MEMBER
    );
    spacePostId =
      resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';

    // Act
    await deletePost(spacePostId, TestUser.GLOBAL_ADMIN);
    const postsData = await postDataPerSpaceCallout(
      baseScenario.space.id,
      baseScenario.space.collaboration.calloutPostCollectionId
    );
    // Assert
    expect(postsData).toHaveLength(0);
  });

  test('NON-EM should NOT delete post created on space callout created from HM', async () => {
    // Arrange
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName },
      postNameID,
      TestUser.SPACE_MEMBER
    );

    spacePostId =
      resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';

    // Act
    const responseRemove = await deletePost(
      spacePostId,
      TestUser.NON_SPACE_MEMBER
    );

    const postsData = await postDataPerSpaceCallout(
      baseScenario.space.id,
      baseScenario.space.collaboration.calloutPostCollectionId
    );
    // Assert
    expectRefused(responseRemove);
    expect(postsData).toHaveLength(1);
    await deletePost(spacePostId);
  });

  test('ChA should delete post created on subspace callout from GA', async () => {
    // Arrange
    const resPostonSubspace = await createPostOnCallout(
      baseScenario.subspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName + 'ch' },
      postNameID + 'ch'
    );
    subspacePostId =
      resPostonSubspace.data?.createContributionOnCallout.post?.id ?? '';
    await expectPostReadable(subspacePostId);

    // Act
    await deletePost(subspacePostId, TestUser.SUBSPACE_ADMIN);

    // Assert
    await expectPostGone(subspacePostId);
  });

  test('HA should delete post created on subspace callout from ChA', async () => {
    // Arrange
    const resPostonSubspace = await createPostOnCallout(
      baseScenario.subspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName + 'ch' },
      postNameID + 'ch',
      TestUser.SUBSPACE_ADMIN
    );

    subspacePostId =
      resPostonSubspace.data?.createContributionOnCallout.post?.id ?? '';
    await expectPostReadable(subspacePostId);

    // Act
    await deletePost(subspacePostId, TestUser.SPACE_ADMIN);

    // Assert
    await expectPostGone(subspacePostId);
  });

  test('ChA should delete post created on subsubspace callout from OM', async () => {
    // Act
    const resPostonSubsubspace = await createPostOnCallout(
      baseScenario.subsubspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName + 'opm' },
      postNameID + 'opm',
      TestUser.SUBSUBSPACE_MEMBER
    );
    subsubspacePostId =
      resPostonSubsubspace.data?.createContributionOnCallout.post?.id ?? '';
    await expectPostReadable(subsubspacePostId);

    // Act
    await deletePost(subsubspacePostId, TestUser.SUBSPACE_ADMIN);

    // Assert
    await expectPostGone(subsubspacePostId);
  });

  test('ChM should not delete post created on subspace callout from ChA', async () => {
    // Arrange
    const resPostonSubspace = await createPostOnCallout(
      baseScenario.subspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName + 'ch' },
      postNameID + 'ch',
      TestUser.SUBSPACE_ADMIN
    );

    subspacePostId =
      resPostonSubspace.data?.createContributionOnCallout.post?.id ?? '';

    // Act
    const responseRemove = await deletePost(
      subspacePostId,
      TestUser.SUBSPACE_MEMBER
    );

    const dataPost = await getPostData(subspacePostId);

    // // Assert
    expectRefused(responseRemove);
    expect(dataPost?.data?.lookup?.post?.id).toEqual(subspacePostId);
    await deletePost(subspacePostId);
  });

  test('OM should delete own post on subsubspace callout', async () => {
    // Act
    const resPostonSubsubspace = await createPostOnCallout(
      baseScenario.subsubspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName + 'ch' },
      postNameID + 'op',
      TestUser.SUBSUBSPACE_MEMBER
    );
    subsubspacePostId =
      resPostonSubsubspace.data?.createContributionOnCallout.post?.id ?? '';
    await expectPostReadable(subsubspacePostId);

    // Act
    await deletePost(subsubspacePostId, TestUser.SUBSUBSPACE_MEMBER);

    // Assert
    await expectPostGone(subsubspacePostId);
  });

  test('GA should delete own post on subsubspace callout', async () => {
    // Act
    const resPostonSubsubspace = await createPostOnCallout(
      baseScenario.subsubspace.collaboration.calloutPostCollectionId,
      { displayName: postDisplayName + 'ch' },
      postNameID + 'op',
      TestUser.GLOBAL_ADMIN
    );
    subsubspacePostId =
      resPostonSubsubspace.data?.createContributionOnCallout.post?.id ?? '';
    await expectPostReadable(subsubspacePostId);

    // Act
    await deletePost(subsubspacePostId, TestUser.GLOBAL_ADMIN);

    // Assert
    await expectPostGone(subsubspacePostId);
  });
});

describe('Posts - Messages', () => {
  let messageId: string;
  /** The comments of a post as the admin reads them: id, text and sender (Matrix user id). */
  const comments = async (roomId: string) =>
    (await (await import('@alkemio/tests-lib')).matrixClient(TestUser.GLOBAL_ADMIN).textMessages(roomId)).map((m: any) => ({
      id: m.eventId,
      message: m.body,
      sender: m.sender,
    }));
  const send = async (roomId: string, text: string, actor: TestUser) => {
    const res = await sendCommentRaw(roomId, text, actor);
    expect(res.status).toBe(200);
    return res.body.event_id as string;
  };

  describe('Send Message - Post created by GA on Space callout', () => {
    beforeAll(async () => {
      const resPostonSpace = await createPostOnCallout(
        baseScenario.space.collaboration.calloutPostCollectionId,
        { displayName: `asp-nspace-mess-${uniqueId}` },
        `asp-dspace-mess-${uniqueId}`
      );
      spacePostId = resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';
      roomIdSpace = (await commentRoomOf(spacePostId, TestUser.GLOBAL_ADMIN)) ?? '';

      const resPostonSubspace = await createPostOnCallout(
        baseScenario.subspace.collaboration.calloutPostCollectionId,
        { displayName: `asp-nchal-mess-${uniqueId}` },
        `asp-dchal-mess-${uniqueId}`
      );
      subspacePostId = resPostonSubspace.data?.createContributionOnCallout.post?.id ?? '';
      roomIdSubspace = (await commentRoomOf(subspacePostId, TestUser.GLOBAL_ADMIN)) ?? '';
    });

    afterAll(async () => {
      await deletePost(spacePostId);
      await deletePost(subspacePostId);
    });

    afterEach(async () => {
      if (messageId) await redactCommentRaw(roomIdSpace, messageId, TestUser.GLOBAL_ADMIN);
    });

    test('ChA should send comment on post created on subspace callout from GA', async () => {
      messageId = await send(roomIdSubspace, 'test message on subspace post', TestUser.SUBSPACE_ADMIN);

      expect(await comments(roomIdSubspace)).toEqual([
        {
          id: messageId,
          message: 'test message on subspace post',
          sender: await matrixUserId(TestUserManager.users.subspaceAdmin.id),
        },
      ]);
      await redactCommentRaw(roomIdSubspace, messageId, TestUser.SUBSPACE_ADMIN);
    });

    test('HM should send comment on post created on space callout from GA', async () => {
      messageId = await send(roomIdSpace, 'test message', TestUser.SPACE_MEMBER);

      expect(await comments(roomIdSpace)).toEqual([
        { id: messageId, message: 'test message', sender: await matrixUserId(TestUserManager.users.spaceMember.id) },
      ]);
      const post = (await readPost(spacePostId, TestUser.GLOBAL_ADMIN)).data?.post;
      expect(post?.room?.messageCount).toBe(1);
    });

    test('NON-HM should NOT send comment on post created on space callout from GA', async () => {
      const res = await sendCommentRaw(roomIdSpace, 'test message', TestUser.NON_SPACE_MEMBER);
      // Phoenix: the Matrix C-S API refuses with M_FORBIDDEN.
      expect(res.status).toBe(403);
      expect(res.errcode).toBe('M_FORBIDDEN');
    });

    describe('Messages - GA Send/Remove flow', () => {
      test('GA should send comment on post created on space callout from GA', async () => {
        messageId = await send(roomIdSpace, 'test message', TestUser.GLOBAL_ADMIN);

        expect(await comments(roomIdSpace)).toEqual([
          { id: messageId, message: 'test message', sender: await matrixUserId(TestUserManager.users.globalAdmin.id) },
        ]);
      });

      test('GA should remove comment on post created on space callout from GA', async () => {
        const res = await redactCommentRaw(roomIdSpace, messageId, TestUser.GLOBAL_ADMIN);
        expect(res.status).toBe(200);
        expect(await comments(roomIdSpace)).toHaveLength(0);
      });
    });
  });

  describe('Delete Message - Post created by HM on Space callout', () => {
    beforeAll(async () => {
      const resPostonSpace = await createPostOnCallout(
        baseScenario.space.collaboration.calloutPostCollectionId,
        { displayName: `em-asp-d-space-mess-${uniqueId}` },
        `em-asp-n-spa-mess-${uniqueId}`,
        TestUser.SPACE_MEMBER
      );
      spacePostId = resPostonSpace.data?.createContributionOnCallout.post?.id ?? '';
      roomIdSpace = (await commentRoomOf(spacePostId, TestUser.GLOBAL_ADMIN)) ?? '';
      messageId = await send(roomIdSpace, 'test message', TestUser.GLOBAL_ADMIN);
    });

    afterAll(async () => {
      await deletePost(spacePostId);
    });

    test('HM should NOT delete comment sent from GA', async () => {
      const res = await redactCommentRaw(roomIdSpace, messageId, TestUser.SPACE_MEMBER);
      expect(res.status).toBe(403);
      expect(await commentTexts(roomIdSpace, TestUser.GLOBAL_ADMIN)).toEqual(['test message']);
    });

    test('NON-HM should NOT delete comment sent from GA', async () => {
      const res = await redactCommentRaw(roomIdSpace, messageId, TestUser.NON_SPACE_MEMBER);
      expect(res.status).toBe(403);
      expect(await commentTexts(roomIdSpace, TestUser.GLOBAL_ADMIN)).toEqual(['test message']);
    });

    test('GA should remove comment sent from GA', async () => {
      await redactCommentRaw(roomIdSpace, messageId, TestUser.GLOBAL_ADMIN);
      expect(await commentTexts(roomIdSpace, TestUser.GLOBAL_ADMIN)).toHaveLength(0);
    });

    test('HM should delete own comment', async () => {
      messageId = await send(roomIdSpace, 'test message', TestUser.SPACE_MEMBER);
      const res = await redactCommentRaw(roomIdSpace, messageId, TestUser.SPACE_MEMBER);
      expect(res.status).toBe(200);
      expect(await commentTexts(roomIdSpace, TestUser.GLOBAL_ADMIN)).toHaveLength(0);
    });
  });
});

describe('Posts - References', () => {
  const refname = 'brum';
  let refId = '';
  const references = async () =>
    ((await readPost(spacePostId, TestUser.GLOBAL_ADMIN)).data?.post?.links ?? []).filter(l => l.role === 'reference');

  beforeAll(async () => {
    const resPostonSpace = await createPostOnCallout(
      baseScenario.space.collaboration.calloutPostCollectionId,
      { displayName: 'test' },
      `asp-n-id-up-${uniqueId}`
    );
    spacePostId = resPostonSpace?.data?.createContributionOnCallout?.post?.id ?? '';
  });

  afterAll(async () => {
    await deletePost(spacePostId);
  });

  test('HM should NOT add reference to post created on space callout from GA', async () => {
    const createRef = await upsertReference(spacePostId, { uri: 'https://testref.io', title: refname }, TestUser.SPACE_MEMBER);
    expectRefused(createRef);
    expect(await references()).toHaveLength(0);
  });

  test('NON-HM should NOT add reference to post created on space callout from GA', async () => {
    const createRef = await upsertReference(spacePostId, { uri: 'https://testref.io', title: refname }, TestUser.NON_SPACE_MEMBER);
    expectRefused(createRef);
    expect(await references()).toHaveLength(0);
  });

  describe('References - EA Create/Remove flow', () => {
    test('HA should add reference to post created on space callout from GA', async () => {
      const createRef = await upsertReference(spacePostId, { uri: 'https://testref.io', title: refname }, TestUser.SPACE_ADMIN);
      expect(createRef.error).toBeUndefined();

      const refs = await references();
      expect(refs).toHaveLength(1);
      expect(refs[0]).toMatchObject({ title: refname, uri: 'https://testref.io' });
      refId = refs[0].id;
    });

    test('HA should remove reference from post created EA', async () => {
      const res = await deleteLink(refId, TestUser.SPACE_ADMIN);
      expect(res.error).toBeUndefined();
      expect(await references()).toHaveLength(0);
    });
  });
});
