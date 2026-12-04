 
import { createPost, PostKind, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { asLegacyCallout } from '../callouts.request.params';
import { createLinkResponseRaw } from '../phoenix-posts.helpers';

/**
 * Legacy link-collection operations on Phoenix: a link collection is a post whose response kind is `link`; a link
 * contribution is a `link` post under it,.
 */

export const createLinkCollectionCallout = async (
  calloutsSetID: string,
  nameID: string,
  displayName: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const result = await createPost(
    {
      parent: calloutsSetID,
      handle: nameID,
      displayName,
      description: 'Link collection callout',
      responseKind: PostKind.LINK,
      responsePolicy: { who: 'members', accept_new: true },
      publish: true,
    },
    userRole
  );
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  return { data: { createCalloutOnCalloutsSet: asLegacyCallout((result as any).data.createPost.node) } as any, error: undefined };
};

export const createLinkOnCallout = async (calloutID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await createLinkResponseRaw(
    calloutID,
    { displayName: 'Link Callout reference name', description: 'Link Callout reference description', uri: 'https://example.com' },
    userRole
  );
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  const node = (result as any).data.createPost.node;
  return { data: { createContributionOnCallout: { id: node.id, link: { id: node.id }, post: node } } as any, error: undefined };
};
