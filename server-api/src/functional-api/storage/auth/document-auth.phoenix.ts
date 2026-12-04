 
import path from 'path';
import { readFileSync } from 'fs';
import {
  createPngFixture,
  downloadFile,
  readFiles,
  TestUser,
  uploadFile,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { expect } from 'vitest';
import {
  createCallout,
  createDocumentPost,
  createResponse,
  PostKind,
} from '../../callout/phoenix-posts.helpers';

/**
 * The legacy document-authorization matrices on Phoenix.
 *
 * Legacy model: every profile (space About, callout framing, contribution, visual) had its own storage bucket and
 * every document its own authorization policy, read as `myPrivileges`; the REST endpoint served the bytes by that
 * policy. Phoenix model: a file is attached to an owner (a space or a post) and its bytes are served by READ of that
 * owner (FC-D34); `files(resource)` lists the files of a resource the reader may read, with `File.can.delete`
 * (FILE_DELETE through the bucket owner, or the file's creator) and `File.folder` (the owner the file was uploaded
 * for, shown only with FILE_DELETE on it). Phoenix keeps one bucket per space (FC-D35-UPLOAD), so the legacy
 * "profile reference" and "About storage" rows are the same space bucket, and legacy visual / reference / link
 * documents of a callout or contribution are files attached to that post.
 *
 * Each legacy row is checked as:
 * - document rows (`privileges`, `expectedStatus`): the download status as that actor equals `expectedStatus`; the
 *   file is listed to the actor iff the legacy row had privileges, and `can.delete` iff they held DELETE;
 * - bucket rows (`privileges`, `parentEntityType`): the owner's files are listed iff the legacy row had privileges;
 *   the listed file shows its `folder` iff the legacy row held FILE_DELETE.
 * A row Phoenix answers differently is skipped (never asserted as the legacy value) with its marker and evidence in
 * the spec's `PHOENIX_ROWS` map.
 */

export const FILES_DIR = path.join(__dirname, '..', 'files-to-upload');

export type BlockKey =
  | 'Access to Space Profile visual'
  | 'Access to Space Profile reference'
  | 'Access to Space About (space storage)'
  | 'Access to Link collections'
  | 'Access to Call for Posts Post Card visual(banner) documents'
  | 'Access to Call for Posts Post Card reference documents'
  | 'Access to Call for Whitaboards Whiteboard visual(banner) documents'
  | 'Access to Call for Posts Callout reference documents'
  | 'Access to Call for Posts Callout visual(banner) documents'
  | 'Access to Whiteboard Callout visual(banner) documents'
  | 'Access to WhiteboardRt Callout visual(banner) documents';

export type SeededFile = { owner: string; fileId: string };

const pdf = () => readFileSync(path.join(FILES_DIR, 'doc.pdf'));

const attach = async (owner: string, name: string): Promise<SeededFile> => {
  const up = await uploadFile(
    { owner, mime: 'application/pdf', content: pdf(), fileName: `${name}.pdf`, displayName: name, destination: 'attachment' },
    TestUser.GLOBAL_ADMIN
  );
  return { owner, fileId: up.id };
};

/** Seeds the file a legacy block was about, on the space `spaceId` (the L0 or the subspace under test). */
export async function seedBlock(block: BlockKey, spaceId: string): Promise<SeededFile> {
  const admin = TestUser.GLOBAL_ADMIN;
  const tag = block.replace(/[^a-z]+/gi, '-').toLowerCase().slice(10, 40);
  switch (block) {
    case 'Access to Space Profile visual': {
      // The space's avatar image (legacy: the profile's first visual).
      const content = readFileSync(createPngFixture({ width: 200, height: 200 }) as unknown as string);
      const up = await uploadFile(
        { owner: spaceId, mime: 'image/png', content, fileName: 'avatar.png', displayName: 'avatar', destination: 'avatar' },
        admin
      );
      return { owner: spaceId, fileId: up.id };
    }
    case 'Access to Space Profile reference':
    case 'Access to Space About (space storage)':
      return attach(spaceId, tag);
    case 'Access to Link collections': {
      // PHOENIX: link responses are refused (VALIDATION AKB01), so the file goes on the link collection post.
      const post = await createCallout(spaceId, { displayName: `Link collection ${tag}`, responseKind: PostKind.LINK }, admin);
      return attach(post.id, tag);
    }
    case 'Access to Call for Posts Post Card visual(banner) documents':
    case 'Access to Call for Posts Post Card reference documents': {
      const post = await createCallout(spaceId, { displayName: `Post collection ${tag}`, responseKind: PostKind.TEXT }, admin);
      const card = await createResponse(post.id, { displayName: `card ${tag}` }, admin);
      return attach(card.id, tag);
    }
    case 'Access to Call for Whitaboards Whiteboard visual(banner) documents': {
      const post = await createCallout(
        spaceId,
        { displayName: `Whiteboard collection ${tag}`, responseKind: PostKind.DOCUMENT, responsePolicy: { allowed_document_types: ['excalidraw'] } },
        admin
      );
      const wb = await createDocumentPost(post.id, `whiteboard ${tag}`, 'excalidraw', admin);
      return attach(wb.id, tag);
    }
    case 'Access to Call for Posts Callout reference documents':
    case 'Access to Call for Posts Callout visual(banner) documents': {
      const post = await createCallout(spaceId, { displayName: `Post collection ${tag}`, responseKind: PostKind.TEXT }, admin);
      return attach(post.id, tag);
    }
    case 'Access to Whiteboard Callout visual(banner) documents':
    case 'Access to WhiteboardRt Callout visual(banner) documents': {
      const wb = await createDocumentPost(spaceId, `Whiteboard callout ${tag}`, 'excalidraw', admin);
      return attach(wb.id, tag);
    }
  }
}

/** A persona a spec plays with another actor (e.g. a disposable user standing in for a shared persona). */
export const actorAliases = new Map<string, GraphqlActor>();

const actorOf = (userRole: TestUser | undefined): GraphqlActor =>
  userRole ? (actorAliases.get(userRole) ?? userRole) : 'anonymous';

/** The seeded file as `actor` lists it among its owner's files (undefined: not listed or listing refused). */
export async function listedFile(seed: SeededFile, actor: GraphqlActor): Promise<any | undefined> {
  const res = await readFiles(seed.owner, actor);
  if ('error' in res && res.error) return undefined;
  return (res as any).data.files.edges.map((e: any) => e.node).find((n: any) => n.id === seed.fileId);
}

/** A legacy document row: download status, listing, and `can.delete`. */
export async function expectDocumentRow(
  seed: SeededFile,
  userRole: TestUser | undefined,
  privileges: string[] | undefined,
  expectedStatus: number,
  phoenix?: PhoenixRow
) {
  const changed = typeof phoenix === 'object' ? phoenix : undefined;
  const actor = actorOf(userRole);
  const download = await downloadFile(seed.fileId, actor);
  expect(download.status, `download status${changed?.status !== undefined ? ` (${changed.fc})` : ''}`).toBe(
    changed?.status ?? expectedStatus
  );
  const listed = await listedFile(seed, actor);
  const shouldList = changed?.listed ?? !!privileges;
  expect(!!listed, `the file is listed to the actor${changed?.listed !== undefined ? ` (${changed.fc})` : ''}`).toBe(shouldList);
  if (listed && privileges) expect(listed.can.delete, 'can.delete').toBe(privileges.includes('DELETE'));
}

/** A legacy bucket row: the owner's files are listed, with the folder shown to a FILE_DELETE holder. */
export async function expectBucketRow(
  seed: SeededFile,
  userRole: TestUser | undefined,
  privileges: string[] | undefined,
  parentEntityType: string | undefined,
  phoenix?: PhoenixRow
) {
  const changed = typeof phoenix === 'object' ? phoenix : undefined;
  const actor = actorOf(userRole);
  const listed = await listedFile(seed, actor);
  const shouldList = changed?.listed ?? !!privileges;
  expect(!!listed, `the owner files are listed to the actor${changed?.listed !== undefined ? ` (${changed.fc})` : ''}`).toBe(shouldList);
  if (listed && privileges) {
    expect(!!listed.folder, 'the folder is shown').toBe(privileges.includes('FILE_DELETE'));
    if (listed.folder) expect(listed.folder.id).toBe(seed.owner);
  }
  void parentEntityType;
}

/**
 * A row's Phoenix disposition: a string is a skip marker (PHOENIX GAP / DEFECT / COULD NOT MAKE WORK with evidence);
 * an object asserts a signed Phoenix change instead of the legacy value (`fc` cites the functional-changes row).
 */
export type PhoenixRow = string | { fc: string; status?: number; listed?: boolean };

/**
 * FC-D34 (CHANGED, signed): a file's bytes are served by READ of the owner it is attached to, and `files(resource)`
 * lists under the resource's own READ. An outsider (anonymous or a signed-in non-member) of a RESTRICTED space holds
 * only its face tier (READ_META), so it no longer reads the space's attached files nor lists them; profile images
 * (avatar/banner) stay served at the face tier.
 */
export const FC_D34_OUTSIDER_FILE = { fc: 'FC-D34', status: 403, listed: false } as const;
export const FC_D34_OUTSIDER_IMAGE = { fc: 'FC-D34', status: 200, listed: false } as const;
export const FC_D34_OUTSIDER_LISTING = { fc: 'FC-D34', listed: false } as const;

/** The `PHOENIX_ROWS` key of a row. */
export const rowKey = (block: BlockKey, table: 'document' | 'bucket', userRole: TestUser | undefined) =>
  `${block}|${table}|${userRole ?? 'anonymous'}`;
