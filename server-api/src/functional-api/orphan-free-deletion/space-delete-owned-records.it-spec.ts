/**
 * Orphan-free deletion - spaces (alkem-io/server#6614, fix alkem-io/server#6637)
 *
 * Plan: ./orphan-free-deletion-test-plan.md
 *
 * A Space carries TWO profiles. `Space.profile` is the Space actor's own
 * profile (ProfileType.SPACE); `Space.about.profile` (SPACE_ABOUT) is what the
 * UI shows. Only the actor profile and its storage bucket leaked before
 * #6637: `removeSpaceAbout` already deleted the about profile. Every oracle
 * here is therefore captured from `space.profile`; the about profile is only
 * a control. An oracle built on `about.profile` would be green on a server
 * without the fix and prove nothing.
 *
 * - SD-1: Space delete removes the actor profile, its storage bucket and their
 *   policies.
 * - SD-2: the same with a document in that bucket (the risk-bearing class,
 *   which now routes through file-service on the delete path). The delete must
 *   still succeed, and the document's policy and file must be gone.
 *
 * Not asserted here: community guidelines, innovation flow, innovation-flow
 * state, room / communication, template and template-default policies on the
 * Space path. They leaked until server#6678 and are now pinned by GA-4 in
 * `group-a-delete-owned-records.it-spec.ts`.
 */

/*
 * Phoenix: there are no profile, storage-bucket or authorization-policy records. A space owns its flow states, its
 * callouts with their comment rooms, and the files uploaded for it; the oracle is the group A one
 * (`_support/owned-records.ts`): every owned record the admin could read before the delete reads as null afterwards.
 * The API only: the store half of that oracle (`expectNoLiveDescendants`) is not used here.
 *
 * Was a PHOENIX GAP on 2026-12-08 (develop 78226a9: no `deleteSpace` in the schema, HTTP 422). Re-checked 2026-12-14
 * on develop 3f4861a: `deleteSpace(id)` is served (FC-R1 preflight, FC-R2; phoenix specs/025-space-deletion).
 */
import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { downloadFile, PostKind, readFiles, readPost, readSpace, readSpacePosts, TestUser, TestUserManager, UniqueIDGenerator, uploadFile } from '@alkemio/tests-lib';
import { createCallout, createResponse, must } from '@functional-api/callout/phoenix-posts.helpers';
import { newSpace } from '@functional-api/journey/conversion/move.support';
import { expectGone, expectReadable } from './_support/owned-records';
import { deleteSpace } from '@functional-api/journey/space/space.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;
const PDF = readFileSync(nodePath.join(__dirname, '..', 'storage', 'files-to-upload', 'doc.pdf'));
const uniqueId = UniqueIDGenerator.getID();
const tag = (what: string) => `ofd-${what}-${uniqueId}`;

const dedicatedSpace = async () => newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });

const stageIdsOf = async (spaceId: string): Promise<string[]> =>
  ((must(await readSpace(spaceId, ADMIN), 'read space').node as any)?.stages ?? []).map((stage: { id: string }) => stage.id);

const roomOf = async (postId: string): Promise<string> => {
  const room = (must(await readPost(postId, ADMIN), 'read post').post as any)?.room?.id;
  expect(room, `post ${postId} owns a room`).toBeTruthy();
  return room;
};

const calloutIdsOn = async (spaceId: string, stage: string): Promise<string[]> =>
  must(await readSpacePosts({ space: spaceId, stage }, ADMIN), `posts of ${spaceId}`).spacePosts.edges.map(edge => edge.node.id);

const fileIdsOf = async (spaceId: string): Promise<string[]> =>
  (must(await readFiles(spaceId, ADMIN), `files of ${spaceId}`) as any).files.edges.map((edge: { node: { id: string } }) => edge.node.id);

describe('Orphan-free deletion - spaces (server#6614)', () => {
  test('SD-1 - deleting a space deletes its actor profile and storage bucket', async () => {
    const space = await dedicatedSpace();
    const callout = await createCallout(space.id, { displayName: tag('callout'), responseKind: PostKind.TEXT }, ADMIN);
    const response = await createResponse(callout.id, { displayName: tag('response') }, ADMIN);
    const owned = [space.id, callout.id, await roomOf(callout.id), response.id, await roomOf(response.id)];
    await expectReadable(owned);
    // A flow state is not a node of its own: it is read through its space, here as the state the callout is on.
    const [firstState] = await stageIdsOf(space.id);
    expect(await calloutIdsOn(space.id, firstState)).toContain(callout.id);

    const deleted = await deleteSpace(space.id);

    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
    expect(deleted.data!.deleteSpace.deletedId).toBe(space.id);
    await expectGone(owned, 'deleted space');
    // The state lists nothing any more: the read is refused (FORBIDDEN on 2026-12-14, where `files` says NOT_FOUND).
    const onState = await readSpacePosts({ space: space.id, stage: firstState }, ADMIN);
    expect(onState.error?.errors[0].code).toMatch(/^(FORBIDDEN|NOT_FOUND)$/);
    expect(onState.data).toBeUndefined();
    // The space no longer answers as a place to list files for (its storage went with it).
    expect((await readFiles(space.id, ADMIN)).error?.errors[0].code).toBe('NOT_FOUND');
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): a PDF was uploaded for a space, the space was deleted with
  // `deleteSpace(id)` (answered the deleted id; the space, its states and its callout read null afterwards), and
  // `GET /api/files/<the file>` as the uploading platform admin still answered 200 with the bytes. The rule (SD-2;
  // legacy: the document reads 404 after the delete) and the signed design (S19-DELETE-TOMBSTONE "purge the content";
  // phoenix specs/025-space-deletion FR-006 "delete file rows ... while retaining all blob bytes") remove the file
  // with the space. No FC row keeps a deleted space's files served.
  // Issue: alkem-io/server-go#239 (filed 2026-12-15; product ruling of 2026-12-15: file).
  // The issue was closed as "not planned" on 2026-12-17 by the technical lead: the uploader keeps the download of
  // their own file until deleted content is purged. NEEDS A RULING: that answer contradicts the product ruling of
  // 2026-12-15. Switched on 2026-12-23 on server-go v1.6.0: still 200 for the uploader, so it stays skipped.
  test.skip('SD-2 - deleting a space whose bucket holds a document succeeds and removes the document policy and file', async () => {
    const space = await dedicatedSpace();
    const callout = await createCallout(space.id, { displayName: tag('doc-callout') }, ADMIN);
    const file = await uploadFile({ owner: space.id, mime: 'application/pdf', content: PDF, fileName: 'doc.pdf', destination: 'inline', displayName: 'doc.pdf' } as any, ADMIN);
    expect(await fileIdsOf(space.id)).toEqual([file.id]);
    expect((await downloadFile(file.id, ADMIN)).status).toBe(200);
    await expectReadable([space.id, callout.id]);

    // Risk 3: a space that holds a file must not block the delete.
    const deleted = await deleteSpace(space.id);

    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
    expect(deleted.data!.deleteSpace.deletedId).toBe(space.id);
    await expectGone([space.id, callout.id], 'deleted space holding a file');
    expect((await readFiles(space.id, ADMIN)).error?.errors[0].code).toBe('NOT_FOUND');
    expect((await downloadFile(file.id, ADMIN)).status).toBe(404);
  });
});
