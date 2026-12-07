/**
 * Legacy lib reads the content-editing walks' oracles were built on, with no Phoenix equivalent in
 * `@alkemio/tests-lib` yet. Kept as named stubs so the walk bodies stay intact for the day the gaps close;
 * every walk that would call one is skipped (see the `test.skip(true, 'PHOENIX GAP: …')` at the top of each spec).
 *
 * PHOENIX GAP (local stack): `openDocument` answers UNAVAILABLE "collab sessions are not configured" for an
 * EXCALIDRAW or RICHTEXT document, so no whiteboard or memo editor session can start; an OFFICE_TEXT document
 * cannot even be created (`createDocument` → ENTITLEMENT "entitlement unavailable").
 * The lib has no whiteboard Yjs peer, no collaboration metrics read, no memo markdown read and no office-text read.
 */
import type { GraphqlResult } from '@alkemio/tests-lib';

 
const gap = (name: string) => (..._args: any[]): any => {
  throw new Error(`PHOENIX GAP: ${name} has no Phoenix equivalent in @alkemio/tests-lib`);
};

export type { WhiteboardPeer } from '../whiteboard-collaboration/whiteboard-collaboration.helpers';
import type { WhiteboardPeer } from '../whiteboard-collaboration/whiteboard-collaboration.helpers';
export type RawElement = Record<string, any>;
export const WhiteboardPreviewMode = { Auto: 'AUTO' } as const;
export const AuthorizationPrivilege = { UpdateContent: 'UPDATE_CONTENT' } as const;

export const connectWhiteboardPeer: (...args: any[]) => Promise<WhiteboardPeer> = gap('connectWhiteboardPeer');
export const readCollaborationRoomsActive: (...args: any[]) => Promise<any> = gap('readCollaborationRoomsActive');
export const readWhiteboardState: (...args: any[]) => Promise<GraphqlResult<any>> = gap('readWhiteboardState');
export const readMemoContent: (...args: any[]) => Promise<GraphqlResult<any>> = gap('readMemoContent');
export const readCalloutCollaboraDocument: (...args: any[]) => Promise<GraphqlResult<any>> = gap('readCalloutCollaboraDocument');
export const readOfficeDocumentText: (...args: any[]) => Promise<any> = gap('readOfficeDocumentText');
