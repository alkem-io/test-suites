 
import { deleteDocument, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { CalloutVisibility, createWhiteboardCalloutOnCalloutsSet } from '../callouts.request.params';

/**
 * Legacy whiteboard-framed callout on Phoenix: a `document` post whose content is an (empty) Excalidraw document.
 * `nameID` is not settable through this path (the handle derives from the display name). The created callout's
 * `post.content.document.id` is not in the mutation result; read the post to get it.
 */
export const createWhiteboardCallout = async (
  calloutsSetID: string,
  _nameID: string,
  displayName: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) =>
  createWhiteboardCalloutOnCalloutsSet(
    calloutsSetID,
    { framing: { profile: { displayName, description: 'Whiteboard callout' } }, settings: { visibility: CalloutVisibility.Published } },
    userRole
  );

/** Legacy deleteWhiteboard → Phoenix `deleteDocument` (tombstone). */
export const deleteWhiteboard = async (ID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await deleteDocument(ID, userRole);
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  return { data: { deleteWhiteboard: { id: (result as any).data.deleteDocument.deletedId } } as any, error: undefined };
};
