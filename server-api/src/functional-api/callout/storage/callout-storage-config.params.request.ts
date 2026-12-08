 
import { readFiles, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Legacy callout storage-bucket reads. PHOENIX: there is no per-profile storage bucket with per-document
 * `authorization.myPrivileges`; a resource's files are listed by `files(resource)` (each with `can.delete`) and
 * served by `/api/files/<id>` under the file's READ. Every legacy variant reads the files under the callout post
 * (`includeSubspaces` irrelevant), as the given actor. Returns the raw lib result (`data.files.edges[].node`).
 */
const filesUnder = (resource: string, userRole?: GraphqlActor) => readFiles(resource, userRole ?? 'anonymous');

export const calloutStorageConfig = (calloutId: string, userRole?: GraphqlActor) => filesUnder(calloutId, userRole);
export const calloutPostCardStorageConfig = (calloutId: string, userRole?: GraphqlActor) => filesUnder(calloutId, userRole);
export const calloutLinkContributionStorageConfig = (calloutId: string, userRole?: GraphqlActor) => filesUnder(calloutId, userRole);
export const calloutWhiteboardStorageConfig = (whiteboardId: string, _calloutId: string, userRole?: GraphqlActor) =>
  filesUnder(whiteboardId, userRole);
export const whiteboardCalloutStorageConfig = (calloutId: string, userRole?: GraphqlActor) => filesUnder(calloutId, userRole);
