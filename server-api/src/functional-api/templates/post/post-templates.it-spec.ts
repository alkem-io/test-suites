 
import { PhoenixErrorCode, TestUser, UniqueIDGenerator, type GraphqlActor } from '@alkemio/tests-lib';
import { createPostTemplate, getPostTemplatesCountForSpace, updatePostTemplate } from './post-template.request.params';
import { createPostOnCallout, getCalloutPosts, getPostData, updatePost } from '../../callout/post/post.request.params';
import { GetTemplateById, deleteTemplate } from '../template.request.params';
import { OrganizationWithSpaceModel, TestScenarioConfig, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';

/**
 * Post templates on Phoenix. A legacy POST template (the default description of a post contribution) is a Phoenix
 * RESPONSE_DEFAULT template in the top-level space's library (phoenix specs/000-domain-model/templates.md:29); the
 * legacy `templateSetId` is the space id. Contributions are text responses under the post-collection callout.
 *
 * PHOENIX GAP: there is no deleteTemplate mutation (`Cannot query field "deleteTemplate" on type "Mutation"`), so
 * every Delete / Remove case is skipped. A refusal is FORBIDDEN for a reader of the library and NOT_FOUND for a
 * caller who cannot see it (FC-D36), with Phoenix's generic messages.
 */
const uniqueId = UniqueIDGenerator.getID();

const expectRefused = (res: { error?: { errors: Array<{ code?: string }> } }) => {
  expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND]).toContain(res.error?.errors[0]?.code);
};

let spacePostId = '';
let postNameID = '';
let postDisplayName = '';
let postTemplateId = '';

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'post-templates',
  space: {
    collaboration: { addPostCollectionCallout: true },
    community: { members: [TestUser.SPACE_MEMBER], admins: [TestUser.SPACE_ADMIN] },
    subspace: {
      collaboration: { addPostCollectionCallout: true },
      subspace: { collaboration: { addPostCollectionCallout: true } },
    },
  },
};

const contributionOf = async (calloutId: string, postId: string) =>
  (await getCalloutPosts(calloutId)).data?.lookup?.callout?.contributions.find((c: any) => c.post?.id === postId)?.post;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

beforeEach(async () => {
  postNameID = `post-name-id-${uniqueId}`;
  postDisplayName = `post-d-name-${uniqueId}`;
});

describe('Post templates - CRUD', () => {
  test('Create Post template', async () => {
    const countBefore = await getPostTemplatesCountForSpace(baseScenario.space.id);

    const resCreatePostTempl = await createPostTemplate(baseScenario.space.templateSetId);
    const postDataCreate = resCreatePostTempl?.data?.createTemplate;
    postTemplateId = postDataCreate?.id ?? '';
    const countAfter = await getPostTemplatesCountForSpace(baseScenario.space.id);
    const templateData = (await GetTemplateById(postTemplateId)).data?.lookup.template;

    expect(resCreatePostTempl.error).toBeUndefined();
    expect(countAfter).toEqual(countBefore + 1);
    expect(postDataCreate).toEqual(
      expect.objectContaining({ id: templateData?.id, type: templateData?.type, nameID: templateData?.handle })
    );
    expect(templateData?.type).toBe('RESPONSE_DEFAULT');
  });

  test('Update Post template', async () => {
    const created = await createPostTemplate(baseScenario.space.templateSetId);
    postTemplateId = created?.data?.createTemplate.id ?? '';

    const resUpdatePostTempl = await updatePostTemplate(
      postTemplateId,
      'test title - Update',
      'test description - Update',
      'testType - Update'
    );
    const newTemplateData = (await GetTemplateById(postTemplateId)).data?.lookup.template;

    // The section (legacy postDefaultDescription) is written but Phoenix serves no field to read it back.
    expect(resUpdatePostTempl.error).toBeUndefined();
    expect(newTemplateData).toEqual(
      expect.objectContaining({
        id: postTemplateId,
        profile: expect.objectContaining({ displayName: 'test title - Update', description: 'test description - Update' }),
      })
    );
  });

  // PHOENIX GAP: no deleteTemplate mutation.
  test.skip('Delete Post template', async () => {
    const created = await createPostTemplate(baseScenario.space.templateSetId);
    postTemplateId = created?.data?.createTemplate.id ?? '';
    const countBefore = await getPostTemplatesCountForSpace(baseScenario.space.id);
    const remove = await deleteTemplate(postTemplateId);
    expect(await getPostTemplatesCountForSpace(baseScenario.space.id)).toEqual(countBefore - 1);
    expect((remove as any)?.data?.deleteTemplate.id).toEqual(postTemplateId);
  });
});

describe('Post templates - Utilization in posts', () => {
  beforeAll(async () => {
    const created = await createPostTemplate(baseScenario.space.templateSetId);
    postTemplateId = created?.data?.createTemplate.id ?? '';
  });

  describe('Create post on all entities with newly created postTemplate', () => {
    const createAndReadBack = async (calloutId: string) => {
      const res = await createPostOnCallout(calloutId, { displayName: `new-temp-d-name-${uniqueId}` }, `new-temp-n-id-${uniqueId}`);
      expect(res.error).toBeUndefined();
      const created = res.data?.createContributionOnCallout.post;
      const read = (await getPostData(created!.id)).data?.lookup.post;
      expect(read).toEqual(expect.objectContaining({ id: created!.id, nameID: created!.nameID, profile: created!.profile }));
      return created!;
    };

    test('Create Post on Space', async () => {
      const created = await createAndReadBack(baseScenario.space.collaboration.calloutPostCollectionId);
      spacePostId = created.id;
      const listed = await contributionOf(baseScenario.space.collaboration.calloutPostCollectionId, created.id);
      expect(listed?.profile.displayName).toBe(created.profile.displayName);
    });

    test('Create Post on Subspace', async () => {
      await createAndReadBack(baseScenario.subspace.collaboration.calloutPostCollectionId);
    });

    test('Create Post on Subsubspace', async () => {
      await createAndReadBack(baseScenario.subsubspace.collaboration.calloutPostCollectionId);
    });
  });

  describe('Update Post template already utilized by an post', () => {
    let created: any;
    beforeAll(async () => {
      const res = await createPostOnCallout(
        baseScenario.space.collaboration.calloutPostCollectionId,
        { displayName: `new-asp-d-name-${uniqueId}`, description: 'post description' },
        `new-asp-n-id-${uniqueId}`
      );
      created = res.data?.createContributionOnCallout.post;
      spacePostId = created?.id ?? '';
    });

    test('Create post with existing post template, and update template defaultDescription, doesnt change the post description', async () => {
      const upd = await updatePostTemplate(postTemplateId, 'update title', 'update description', 'update default description - Updated');
      expect(upd.error).toBeUndefined();

      const listed = await contributionOf(baseScenario.space.collaboration.calloutPostCollectionId, spacePostId);
      expect(listed?.profile).toEqual(created.profile);
    });

    test('Update post to use the new post template type', async () => {
      const res = await updatePost(spacePostId, postNameID, { profileData: { displayName: postDisplayName + 'EA update' } });
      expect(res.error).toBeUndefined();
      const postDataUpdate = res.data?.updatePost;

      const listed = await contributionOf(baseScenario.space.collaboration.calloutPostCollectionId, spacePostId);
      expect(listed?.profile.displayName).toBe(postDisplayName + 'EA update');
      expect(listed?.profile.displayName).toBe(postDataUpdate.profile.displayName);
    });
  });

  describe('Remove Post template already utilized by an post', () => {
    // PHOENIX GAP: no deleteTemplate mutation, so the template cannot be removed.
    test.skip('Create post with existing post template, and remove the post template, doesnt change the post', async () => {
      await deleteTemplate(postTemplateId);
    });
  });
});

describe('Post templates - CRUD Authorization', () => {
  describe('Post templates - Create', () => {
    describe('DDT user privileges to create space post template - positive', () => {
      test.each`
        userRole
        ${TestUser.GLOBAL_ADMIN}
        ${TestUser.SPACE_ADMIN}
      `(
        'User: "$userRole" get message: "$message", when intend to create space post template ',
        async ({ userRole }: { userRole: GraphqlActor }) => {
          const res = await createPostTemplate(
            baseScenario.space.templateSetId,
            'test default description',
            `test title ${userRole}`,
            'test description',
            userRole
          );
          expect(res.error).toBeUndefined();
          expect(res.data?.createTemplate.id).toBeTruthy();
        }
      );
    });

    describe('DDT user privileges to create space post template - negative', () => {
      test.each`
        userRole
        ${TestUser.SPACE_MEMBER}
        ${TestUser.NON_SPACE_MEMBER}
      `(
        'User: "$userRole" is refused with the generic code, when intend to create space post template ',
        async ({ userRole }: { userRole: GraphqlActor }) => {
          const countBefore = await getPostTemplatesCountForSpace(baseScenario.space.id);
          const res = await createPostTemplate(
            baseScenario.space.templateSetId,
            'test default description',
            'test title',
            'test description',
            userRole
          );
          expect(res.error?.errors[0]?.code).toBe(PhoenixErrorCode.FORBIDDEN);
          expect(await getPostTemplatesCountForSpace(baseScenario.space.id)).toBe(countBefore);
        }
      );
    });
  });

  describe('Post templates - Update', () => {
    let templateId = '';
    beforeAll(async () => {
      const created = await createPostTemplate(baseScenario.space.templateSetId, 'default', 'template to update');
      templateId = created?.data?.createTemplate.id ?? '';
    });
    describe('DDT user privileges to update space post template - positive', () => {
      test.each`
        userRole
        ${TestUser.GLOBAL_ADMIN}
        ${TestUser.SPACE_ADMIN}
      `(
        'User: "$userRole" get message: "$message", when intend to update space post template ',
        async ({ userRole }: { userRole: GraphqlActor }) => {
          const res = await updatePostTemplate(templateId, `update title ${userRole}`, 'update description', 'update default description test', userRole);
          expect(res.error).toBeUndefined();
          expect((await GetTemplateById(templateId)).data?.lookup.template?.profile.displayName).toBe(`update title ${userRole}`);
        }
      );

      test.each`
        userRole
        ${TestUser.SPACE_MEMBER}
        ${TestUser.NON_SPACE_MEMBER}
      `(
        'User: "$userRole" is refused with the generic code, when intend to update space post template ',
        async ({ userRole }: { userRole: GraphqlActor }) => {
          const before = (await GetTemplateById(templateId)).data?.lookup.template?.profile.displayName;
          const res = await updatePostTemplate(templateId, 'refused title', 'update title', 'update description', userRole);
          // A member reads the library (FORBIDDEN); a non-member cannot see it (NOT_FOUND, FC-D36).
          expectRefused(res as any);
          expect((await GetTemplateById(templateId)).data?.lookup.template?.profile.displayName).toBe(before);
        }
      );
    });
  });

  describe('Post templates - Remove', () => {
    describe('DDT user privileges to remove space post template - positive', () => {
      // PHOENIX GAP: no deleteTemplate mutation.
      test.skip.each`
        userRole
        ${TestUser.GLOBAL_ADMIN}
        ${TestUser.SPACE_ADMIN}
      `('User: "$userRole" get message: "$message", whe intend to remova space post template ', async () => {});

      // PHOENIX GAP: no deleteTemplate mutation.
      test.skip.each`
        userRole
        ${TestUser.SPACE_MEMBER}
        ${TestUser.NON_SPACE_MEMBER}
      `('User: "$userRole" is refused with the generic code, whe intend to remova space post template ', async () => {});
    });
  });
});

describe('Post templates - Negative Scenarios', () => {
  // PHOENIX GAP: no deleteTemplate mutation.
  test.skip('Delete non existent Post template', async () => {
    const res = await deleteTemplate('0bade07d-6736-4ee2-93c0-b2af22a998ff');
    expectRefused(res as any);
  });
});
