 
import { createPost, PostKind, readPost, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { asLegacyCallout } from '../callouts.request.params';

/**
 * Legacy whiteboard-collection operations on Phoenix (other areas import them): a whiteboard collection is a post
 * whose response kind is `document`; a whiteboard contribution is a document post under it whose content is an
 * (empty) Excalidraw document. Results keep the legacy field names (`createContributionOnCallout.whiteboard.id`
 * is the content document id; `.id` the response post id).
 */

export const createWhiteboardCollectionCallout = async (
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
      description: 'Whiteboard collection callout',
      responseKind: PostKind.DOCUMENT,
      // Phoenix: a document response kind needs its allowed document types (SQLSTATE AKP03).
      responsePolicy: { allowed_document_types: ['excalidraw'] },
      publish: true,
    },
    userRole
  );
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  return { data: { createCalloutOnCalloutsSet: asLegacyCallout((result as any).data.createPost.node) } as any, error: undefined };
};

const whiteboardBlueprint = (displayName: string) => ({
  v: 1,
  root: 'post',
  nodes: [
    {
      key: 'post',
      parent: null,
      type: 'post',
      data: { content_kind: PostKind.DOCUMENT, settings: {}, response_policy: {} },
      profile: { display_name: displayName },
      attributes: [],
    },
    {
      key: 'doc',
      parent: 'post',
      type: 'document',
      profile: { display_name: displayName },
      attributes: [],
      data: { has_content: false, role: 'content', doc_type: 'excalidraw', engine: 'yjs' },
    },
  ],
  choiceSets: [],
  labels: [],
  references: [],
  links: [],
  defaults: [],
  files: [],
  assets: {},
  artifacts: {},
  bindings: { assets: {}, documents: {} },
});

const whiteboardContribution = async (calloutID: string, displayName: string, notify: boolean | undefined, actor: GraphqlActor) => {
  const result = await createPost({ parent: calloutID, displayName, blueprint: whiteboardBlueprint(displayName), publish: true, notify }, actor);
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  const id = (result as any).data.createPost.node.id as string;
  const post = (await readPost(id, actor) as any).data?.post;
  const document = post?.content?.document;
  return {
    data: {
      createContributionOnCallout: {
        id,
        whiteboard: document ? { id: document.id, profile: { displayName: document.about?.displayName }, post } : null,
      },
    } as any,
    error: undefined,
  };
};

export const createWhiteboardOnCallout = async (calloutID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  whiteboardContribution(calloutID, '111', undefined, userRole);

export const createWhiteboardOnCalloutWithNotification = async (
  calloutID: string,
  sendNotification?: boolean,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => whiteboardContribution(calloutID, 'notify-switch whiteboard', sendNotification, userRole);
