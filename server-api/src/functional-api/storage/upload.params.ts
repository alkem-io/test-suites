 
import { readFileSync, PathLike } from 'fs';
import nodePath from 'path';
import {
  deleteFile,
  readFiles,
  TestUser,
  uploadFile,
  type GraphqlActor,
} from '@alkemio/tests-lib';

/**
 * Legacy storage upload operations re-expressed on Phoenix, kept under their legacy names (visual/ and
 * orphan-free-deletion/ import them).
 *
 * Phoenix has no GraphQL multipart upload and no per-profile storage bucket, visual or reference document: a file is
 * uploaded with `requestUpload` + one PUT (lib `uploadFile`) for an OWNER (a space, a post, a user) and a destination
 * slot — `attachment` for a stored file (legacy reference / link / storage-bucket documents), `avatar` / `banner` /
 * `banner_wide` / `card` for an image (legacy visuals). So:
 * - `refId`, `linkId` and `storageBucketId` are the owner id the file is attached to;
 * - `visualId` is a `visualRef(owner, slot)` (default slot `avatar` when a bare owner id is given);
 * - the returned `uri` is the file's served URL (`<base>/api/files/<id>`), its last segment the file id, as legacy.
 * Errors come back legacy-shaped (`errors: [{ message, extensions: { code } }]`): Phoenix's code is in
 * `extensions.code` (VALIDATION `MIME_NOT_ALLOWED` / `FILE_TOO_LARGE`, NOT_FOUND, FORBIDDEN) or `PUT_<status>` with the
 * file container's error body (e.g. `PUT_400 invalid_upload` for an image outside its slot's constraints).
 */

export type GraphqlUploadResponse = {
  data?: Record<string, Record<string, any> | null>;
  errors?: { message: string; extensions?: { code: string } }[];
};

const MIME_TYPES: Record<string, string> = {
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.sql': 'application/sql',
};

export const mimeOf = (filePath: string): string =>
  MIME_TYPES[nodePath.extname(filePath).toLowerCase()] || 'application/octet-stream';

/** A legacy "visual id" on Phoenix: the image slot `slot` of `owner`. */
export const visualRef = (owner: string, slot: 'avatar' | 'banner' | 'banner_wide' | 'card' = 'avatar') => `${owner}#${slot}`;

const parseError = (e: unknown) => {
  const text = String((e as Error)?.message ?? e);
  const gql = text.match(/requestUpload failed — (\w+): ([^@]*)@/);
  if (gql) return { message: gql[2].trim(), extensions: { code: gql[1] } };
  const put = text.match(/upload PUT \S+ failed: (\d+) (.*)/s);
  if (put) return { message: put[2].trim(), extensions: { code: `PUT_${put[1]}` } };
  return { message: text, extensions: { code: 'UNKNOWN' } };
};

/** Uploads the file at `path` for `owner` into `destination`; legacy-shaped result under `field`. */
export const uploadAs = async (
  field: string,
  path: PathLike,
  owner: string,
  destination: string,
  userRole: GraphqlActor,
  uriKey: 'uri' | 'url' = 'uri'
): Promise<GraphqlUploadResponse> => {
  const filePath = path.toString();
  try {
    const up = await uploadFile(
      {
        owner,
        mime: mimeOf(filePath),
        content: readFileSync(filePath),
        fileName: nodePath.basename(filePath),
        displayName: nodePath.basename(filePath),
        destination,
      },
      userRole
    );
    return { data: { [field]: { id: up.id, [uriKey]: up.url, mime: up.mime, size: up.size } } };
  } catch (e) {
    return { data: undefined, errors: [parseError(e)] };
  }
};

export const uploadFileOnRef = async (path: PathLike, refId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  uploadAs('uploadFileOnReference', path, refId, 'attachment', userRole);

export const uploadFileOnLink = async (path: PathLike, linkId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  uploadAs('uploadFileOnLink', path, linkId, 'attachment', userRole);

export const uploadImageOnVisual = async (path: PathLike, visualId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const [owner, slot = 'avatar'] = visualId.split('#');
  return uploadAs('uploadImageOnVisual', path, owner, slot, userRole);
};

export const uploadFileOnStorageBucket = async (
  path: PathLike,
  storageBucketId: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => uploadAs('uploadFileOnStorageBucket', path, storageBucketId, 'attachment', userRole, 'url');

/** Legacy deleteDocument → Phoenix `deleteFile` (the file id). */
export const deleteDocument = async (ID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await deleteFile(ID, userRole);
  if ('error' in res && res.error) return { error: res.error, data: undefined };
  return { data: { deleteDocument: { id: (res as any).data.deleteFile.deletedId as string } }, error: undefined };
};

/** The files attached to `owner` (legacy profile storage-bucket documents), as `userRole` lists them. */
export const getProfileDocuments = async (owner: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readFiles(owner, userRole);
  if ('error' in res && res.error) return { error: res.error, data: undefined };
  const documents = (res as any).data.files.edges.map((e: any) => e.node);
  return { data: { lookup: { profile: { storageBucket: { id: owner, documents } } } }, error: undefined };
};

const noOrganizations = async (...args: unknown[]) => ({
  args,
  data: undefined,
  // PHOENIX GAP: organizations and innovation hubs cannot be created through Phoenix's API.
  error: { status: 0, errors: [{ message: 'PHOENIX GAP: no organizations / innovation hubs', code: 'UNAVAILABLE' }] },
});
export const getOrgReferenceUri = noOrganizations;
export const getOrgVisualUri = noOrganizations;
export const getOrgVisualUriInnovationHub = noOrganizations;

/** A user's attached files (legacy reference document URIs). */
export const getUserReferenceUri = async (userId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  getProfileDocuments(userId, userRole);
