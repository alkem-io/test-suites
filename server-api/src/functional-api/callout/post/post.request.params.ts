 
import {
  createPost,
  deletePost as deletePhoenixPost,
  PostKind,
  readPost,
  readPostResponses,
  readSpacePosts,
  TestUser,
  updatePost as updatePhoenixPost,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Legacy post-contribution operations re-expressed on Phoenix (kept under their legacy names: other areas import
 * them). A contribution is a text post under the callout post; its comments are the post's Matrix room
 * (`comments.id` = `room.id`). Results keep the legacy field names the specs read.
 */

export const options = {
  profileData: {
    displayName: 'Default display name',
    description: 'Please share your contribution. The more details the better!',
  },
};

/** A legacy-shaped contribution post view of a Phoenix post. */
export const asLegacyPost = (post: any) =>
  post
    ? {
        id: post.id as string,
        nameID: post.handle as string,
        profile: {
          id: post.id as string,
          displayName: post.about?.displayName as string,
          description: post.about?.description as string | null,
          url: post.url as string | null,
        },
        comments: post.room ? { id: post.room.id as string } : undefined,
        post,
      }
    : null;

const legacy = <T>(result: GraphqlResult<any>, field: string, map: (d: any) => T) =>
  'error' in result && result.error ? { error: result.error, data: undefined } : { data: { [field]: map((result as any).data) } as any, error: undefined };

const contribution = async (calloutID: string, profileData: { displayName: string; description?: string }, nameID: string | undefined, notify: boolean | undefined, actor: GraphqlActor) => {
  const result = await createPost(
    { parent: calloutID, handle: nameID, displayName: profileData.displayName, description: profileData.description, kind: PostKind.TEXT, publish: true, notify },
    actor
  );
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  const id = (result as any).data.createPost.node.id as string;
  // The room comes with the full read.
  const full = await readPost(id, actor);
  const post = (full as any).data?.post ?? (result as any).data.createPost.node;
  return { data: { createContributionOnCallout: { id, post: asLegacyPost(post) } } as any, error: undefined };
};

export const createPostOnCallout = async (
  calloutID: string,
  profileData: { displayName: string; description?: string },
  nameID?: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => contribution(calloutID, profileData, nameID, undefined, userRole);

export const createPostOnCalloutWithNotification = async (
  calloutID: string,
  profileData: { displayName: string; description?: string },
  sendNotification?: boolean,
  nameID?: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => contribution(calloutID, profileData, nameID, sendNotification, userRole);

/** Phoenix: a post's handle is not editable through updatePost; `nameID` is ignored. */
export const updatePost = async (
  ID: string,
  _nameID: string,
  options?: { profileData?: { displayName?: string; description?: string } },
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const result = await updatePhoenixPost(ID, { about: options?.profileData }, userRole);
  return legacy(result, 'updatePost', d => asLegacyPost(d.updatePost.node));
};

export const deletePost = async (ID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await deletePhoenixPost(ID, userRole);
  return legacy(result, 'deletePost', d => ({ id: d.deletePost.deletedId }));
};

/** The callout's contributions (response posts). `spaceNameId` is unused: Phoenix reads the post by id. */
export const getDataPerSpaceCallout = async (_spaceNameId: string, calloutId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  getCalloutPosts(calloutId, userRole);

export const getCalloutPosts = async (calloutId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await readPostResponses({ id: calloutId, first: 100 }, userRole);
  return legacy(result, 'lookup', d => ({
    callout: d.post
      ? { id: d.post.id, contributions: d.post.responses.edges.map((e: any) => ({ id: e.node.id, post: asLegacyPost(e.node) })) }
      : null,
  }));
};

export const getPostData = async (postId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await readPost(postId, userRole);
  return legacy(result, 'lookup', d => ({ post: asLegacyPost(d.post) }));
};

/** The contributions of a callout (legacy: of the space's callout `spaceCalloutId`). */
export const postDataPerSpaceCallout = async (_spaceId: string, spaceCalloutId: string): Promise<any[]> => {
  const res = await getCalloutPosts(spaceCalloutId);
  return (res.data?.lookup?.callout?.contributions ?? []).filter((c: any) => c.post !== null);
};

/** Phoenix: the space's posts (legacy callouts). */
export const readSpaceCalloutPosts = (spaceId: string, actor: GraphqlActor) => readSpacePosts({ space: spaceId, first: 100 }, actor);
