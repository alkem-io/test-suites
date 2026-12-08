 
import {
  attachFile,
  createPngFixture,
  detachFile,
  execute,
  readPlatformConfig,
  TestUser,
  uploadFile,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { readFileSync } from 'fs';

/**
 * Visuals on Phoenix.
 *
 * Legacy: a profile owned typed Visual rows (AVATAR, BANNER, BANNER_WIDE, CARD) with their own stored constraints and
 * a free `uri` written by `updateVisual`. Phoenix: an image is a stored file attached to its owner (a space, a post, a
 * user) in a slot (`avatar`, `banner`, `banner_wide`, `card`, `gallery`): uploaded with `requestUpload` + PUT
 * (destination = slot), or an existing file attached with `attachFile(owner, file, destination, aspectRatio, alt)`,
 * removed with `detachFile`. The slot's bounds are one platform table, `config.visualConstraints` (no per-row copy),
 * and it is read back as the owner's `About.facets` entry `{ namespace: 'profile', name: <slot>, value: { file_id,
 * alt, aspect_ratio } }`. There is no free image address: only a stored file id can be attached.
 */

export type ImageSlot = 'avatar' | 'banner' | 'banner_wide' | 'card';
export type StoredImage = { file_id: string; alt: string | null; aspect_ratio: number | null } | null;

const FACETS = `query ImageFacets($id: UUID!) {
  node(id: $id) {
    id
    ... on Space { about { facets(namespace: "profile") { namespace name value } } }
    ... on User { about { facets(namespace: "profile") { namespace name value } } }
  }
}`;

/** The image stored in `slot` of `owner`, as `actor` reads it (null when empty or unreadable). */
export const readImage = async (owner: string, slot: ImageSlot, actor: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<StoredImage> => {
  const res = await execute<any, any>(FACETS, { id: owner }, actor);
  if ('error' in res && res.error) throw new Error(`facets of ${owner}: ${JSON.stringify(res.error.errors)}`);
  const facet = ((res as any).data?.node?.about?.facets ?? []).find((f: any) => f.namespace === 'profile' && f.name === slot);
  return (facet?.value ?? null) as StoredImage;
};

/** A slot's bounds from the platform configuration (`config.visualConstraints`). */
export const getVisualTypeConstraints = async (slot: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readPlatformConfig(actor);
  return { error: res.error, constraints: res.data?.config.visualConstraints.find(c => c.name === slot) };
};

/** A PNG of the given size, as bytes. */
export const png = (width: number, height: number): Buffer =>
  readFileSync(createPngFixture({ width, height }) as unknown as string);

/** Uploads `content` into `slot` of `owner`; `{ id }` or `{ error }` (the file container's refusal). */
export const uploadImage = async (
  owner: string,
  slot: ImageSlot | 'attachment',
  content: Buffer,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN,
  mime = 'image/png'
): Promise<{ id?: string; url?: string; mime?: string; error?: string }> => {
  try {
    const up = await uploadFile({ owner, mime, content, fileName: `image.${mime.split('/')[1]}`, displayName: slot, destination: slot }, actor);
    return { id: up.id, url: up.url, mime: up.mime };
  } catch (e) {
    return { error: String((e as Error).message ?? e) };
  }
};

/** Attaches the stored file `file` to `slot` of `owner` (legacy updateVisual uri / aspectRatio / alternativeText). */
export const attachImage = (
  owner: string,
  slot: ImageSlot,
  file: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN,
  extra: { aspectRatio?: number; alt?: string } = {}
) => attachFile({ owner, file, destination: slot, displayName: slot, ...extra }, actor);

export const detachImage = (owner: string, slot: ImageSlot, file: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  detachFile(owner, file, slot, actor);
