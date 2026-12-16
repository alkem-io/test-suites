/**
 * A post holds at most one content document: adding a second one through `createDocument` is refused
 * (server-go#154, release 87).
 *
 * Defect fixed by server-go#154: `createDocument` with the role CONTENT was accepted for a post that already had a
 * content document. The post then held two documents while every read served one, so the second was stored and
 * never shown. Reaching it needs the right to update the post. Expected since the fix: an occupied slot answers
 * CONFLICT, a vacant slot takes one document, and the post keeps serving the document it had.
 *
 * State transitions on the content slot: occupied -> (create) refused; occupied -> (delete) vacant;
 * vacant -> (create) occupied; occupied again -> (create) refused. Equivalence classes on the second document: the
 * same type as the first, and another type. A member who may not update the post is the invalid class on the actor,
 * refused before the slot is looked at.
 */
import { createDocument, deleteDocument, errorCode, PhoenixErrorCode, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../journey/conversion/move.support';
import { createDocumentPost, readPostAs } from './phoenix-posts.helpers';

const ADMIN = TestUser.GLOBAL_ADMIN;

let space: SpaceRef;
let member: Person;

const contentOf = async (post: string): Promise<string | undefined> => (await readPostAs(post, ADMIN))?.content?.document?.id;
const addContent = (post: string, docType: 'EXCALIDRAW' | 'RICHTEXT', actor = ADMIN as Parameters<typeof createDocument>[1]) =>
  createDocument({ parent: post, displayName: `second-${uid()}`, docType, role: 'CONTENT' } as Parameters<typeof createDocument>[0], actor);

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
  member = await plainUser('docslot-member');
  await seat(member, [space]);
});

describe('a post whose content slot is occupied', () => {
  test.each([
    ['of the same type', 'EXCALIDRAW' as const],
    ['of another type', 'RICHTEXT' as const],
  ])('a second content document %s is refused, and the post keeps its document', async (_class, docType) => {
    const post = await createDocumentPost(space.id, `Whiteboard ${uid()}`, 'excalidraw', ADMIN);

    expect(errorCode(await addContent(post.id, docType))).toBe(PhoenixErrorCode.CONFLICT);
    expect(await contentOf(post.id)).toBe(post.documentId);
  });

  test('a member who may not update the post is refused, and the post keeps its document', async () => {
    const post = await createDocumentPost(space.id, `Whiteboard ${uid()}`, 'excalidraw', ADMIN);

    expect(errorCode(await addContent(post.id, 'EXCALIDRAW', member.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await contentOf(post.id)).toBe(post.documentId);
  });
});

test('a vacated slot takes exactly one new document: the first is served, a second is refused', async () => {
  const post = await createDocumentPost(space.id, `Whiteboard ${uid()}`, 'excalidraw', ADMIN);
  expect((await deleteDocument(post.documentId, ADMIN)).error).toBeUndefined();
  expect(await contentOf(post.id)).toBeUndefined();

  const first = await addContent(post.id, 'EXCALIDRAW');
  expect(first.error).toBeUndefined();
  const firstId = first.data!.createDocument.node!.id;
  expect(firstId).not.toBe(post.documentId);
  expect(await contentOf(post.id)).toBe(firstId);

  expect(errorCode(await addContent(post.id, 'EXCALIDRAW'))).toBe(PhoenixErrorCode.CONFLICT);
  expect(await contentOf(post.id)).toBe(firstId);
});
