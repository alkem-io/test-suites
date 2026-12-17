/**
 * An activity row for a whiteboard or memo added to a collection names the contribution and its collection
 * (alkem-io/alkemio#2263; server-go#187, release 87: `Activity.parentPost`).
 *
 * The row's subject is the contribution's document, which has no name of its own. The schema's contract for the new
 * field: "The post that directly holds the activity's document, when readable. For a response document this is the
 * response post, whose parentPost is the collection. [...] Null for subjects without a holding post." Without it the
 * Dashboard and Space feeds showed such a row with an avatar, an icon and a time, and no text.
 *
 * Equivalence classes on the subject: a document held by a response post (whiteboard, memo — named), and a subject
 * that is not a document (a published callout — no holding post, the control for "null"). Readers: the admin, a
 * member who did not make the contribution, and the same row through the reader's own feed (`activity`), which the
 * Dashboard uses. Activity is written in the background (ACT-16), so every read waits for the row.
 *
 * A reader who may not read the contribution: the contract says the field is null "when [not] readable". No state was
 * found in which such a reader gets the row at all (probed 2026-12-16 on develop 4298429: an unpublished collection, a
 * contribution in a private subspace read through the parent's feed). So the cases at the end pin the stronger
 * property the field relies on: that reader gets no row about the contribution, and so no name; a reader who may
 * read it is the control.
 */
import { ANONYMOUS, execute, PostEvent, setPostStatus, TestUser, TestUserManager, updatePost, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../_support/platform-users';
import { createCallout, createDocumentPost, PostKind, readPostAs, type CreatedPost } from '../callout/phoenix-posts.helpers';
import { newSpace, seat, uid, type SpaceRef } from '../journey/conversion/move.support';
import { ActivityType } from './activity-log-params';

const ADMIN = TestUser.GLOBAL_ADMIN;

const ROW = 'id type subject { id entityType } parentPost { id about { displayName } parentPost { id about { displayName } } }';
const SPACE_FEED = `query SpaceActivityNames($space: UUID!) { spaceActivity(space: $space, first: 100) { edges { node { ${ROW} } } } }`;
const OWN_FEED = `query ActivityNames($space: UUID!) { activity(space: $space, first: 100) { edges { node { ${ROW} } } } }`;

type Named = { id: string; about: { displayName: string }; parentPost?: Named | null };
type Row = { id: string; type: string; subject: { id: string; entityType: string } | null; parentPost: Named | null };

const rows = async (feed: 'spaceActivity' | 'activity', space: string, reader: GraphqlActor): Promise<Row[]> => {
  const res = await execute<any, any>((feed === 'spaceActivity' ? SPACE_FEED : OWN_FEED) as any, { space }, reader);
  expect(res.error, `reading ${feed}`).toBeUndefined();
  return res.data[feed].edges.map((e: any) => e.node);
};

/** The row about `subject` in a feed, waited for; undefined when it never arrives. */
const rowAbout = async (feed: 'spaceActivity' | 'activity', subject: string, reader: GraphqlActor, timeoutMs = 15_000, feedSpace = space.id) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = (await rows(feed, feedSpace, reader)).find(r => r.subject?.id === subject);
    if (found || Date.now() > deadline) return found;
    await new Promise(r => setTimeout(r, 500));
  }
};

let space: SpaceRef;
let author: Person;
let member: Person;
let collection: CreatedPost;
let whiteboard: CreatedPost & { documentId: string };
let memo: CreatedPost & { documentId: string };

const named = (post: CreatedPost): Named => ({
  id: post.id,
  about: { displayName: post.displayName },
  parentPost: { id: collection.id, about: { displayName: collection.displayName } },
});

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
  [author, member] = await Promise.all([plainUser('actname-author'), plainUser('actname-member')]);
  for (const person of [author, member]) await seat(person, [space]);
  collection = await createCallout(
    space.id,
    {
      displayName: `Collection ${uid()}`,
      responseKind: PostKind.DOCUMENT,
      responsePolicy: { allowed_document_types: ['excalidraw', 'richtext'] },
    },
    ADMIN
  );
  whiteboard = await createDocumentPost(collection.id, `Whiteboard ${uid()}`, 'excalidraw', author.actor);
  memo = await createDocumentPost(collection.id, `Memo ${uid()}`, 'richtext', author.actor);
});

describe('a whiteboard or memo added to a collection', () => {
  test.each([
    ['whiteboard', ActivityType.WhiteboardCreated, () => whiteboard],
    ['memo', ActivityType.MemoCreated, () => memo],
  ])('the %s row names the contribution and the collection it is in', async (_kind, type, contribution) => {
    const row = await rowAbout('spaceActivity', contribution().documentId, ADMIN);

    expect(row?.type).toBe(type);
    expect(row?.subject?.entityType).toBe('document');
    expect(row?.parentPost).toEqual(named(contribution()));
  });

  test('a member who did not add it reads the same names', async () => {
    const row = await rowAbout('spaceActivity', whiteboard.documentId, member.actor);
    expect(row?.parentPost).toEqual(named(whiteboard));
  });

  test("the reader's own feed, which the Dashboard shows, names it too", async () => {
    const row = await rowAbout('activity', memo.documentId, member.actor);
    expect(row?.type).toBe(ActivityType.MemoCreated);
    expect(row?.parentPost).toEqual(named(memo));
  });

  test('after the contribution is renamed, the existing row shows the new name', async () => {
    const renamed = `Renamed ${uid()}`;
    const before = await rowAbout('spaceActivity', whiteboard.documentId, ADMIN);
    expect(before?.parentPost?.about.displayName).toBe(whiteboard.displayName);

    expect((await updatePost(whiteboard.id, { about: { displayName: renamed } }, author.actor)).error).toBeUndefined();
    expect((await readPostAs(whiteboard.id, ADMIN))?.about?.displayName).toBe(renamed);

    const after = await rowAbout('spaceActivity', whiteboard.documentId, ADMIN);
    expect(after?.id).toBe(before?.id);
    expect(after?.parentPost?.about.displayName).toBe(renamed);
  });
});

test('control: a row whose subject is not a document has no holding post', async () => {
  const row = await rowAbout('spaceActivity', collection.id, ADMIN);
  expect(row?.type).toBe(ActivityType.CalloutPublished);
  expect(row?.parentPost).toBeNull();
});

describe('a reader who may not read the contribution gets no row about it, and so no name', () => {
  const collectionIn = (where: SpaceRef) =>
    createCallout(
      where.id,
      { displayName: `Collection ${uid()}`, responseKind: PostKind.DOCUMENT, responsePolicy: { allowed_document_types: ['excalidraw'] } },
      ADMIN
    );
  const mentions = (list: Row[], contribution: CreatedPost & { documentId: string }) =>
    list.filter(r => r.subject?.id === contribution.documentId || r.parentPost?.id === contribution.id);

  test('a contribution in a private subspace: the parent\'s feed shows it to a subspace member, and not to a member of the parent only or a signed-out visitor', async () => {
    const parent = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const subspace = await newSpace({ parent: parent.id }, 'RESTRICTED');
    const [inside, parentOnly] = await Promise.all([plainUser('actname-inside'), plainUser('actname-parent-only')]);
    await seat(inside, [parent, subspace]);
    await seat(parentOnly, [parent]);
    const secret = await createDocumentPost((await collectionIn(subspace)).id, `Whiteboard ${uid()}`, 'excalidraw', inside.actor);

    // Control, and the wait for the background write: the subspace member reads the named row in the parent's feed.
    const control = await rowAbout('spaceActivity', secret.documentId, inside.actor, 15_000, parent.id);
    expect(control?.parentPost?.about.displayName).toBe(secret.displayName);

    for (const reader of [parentOnly.actor, ANONYMOUS] as GraphqlActor[]) {
      expect(mentions(await rows('spaceActivity', parent.id, reader), secret)).toEqual([]);
    }
    expect(mentions(await rows('activity', parent.id, parentOnly.actor), secret)).toEqual([]);
  });

  test('a collection taken back to draft: its contribution leaves a member\'s feed, and the admin still reads it by name', async () => {
    const hidden = await collectionIn(space);
    const contribution = await createDocumentPost(hidden.id, `Whiteboard ${uid()}`, 'excalidraw', author.actor);
    expect((await rowAbout('spaceActivity', contribution.documentId, member.actor))?.parentPost?.id).toBe(contribution.id);

    expect((await setPostStatus(hidden.id, PostEvent.UNPUBLISH, ADMIN)).error).toBeUndefined();

    expect(mentions(await rows('spaceActivity', space.id, member.actor), contribution)).toEqual([]);
    expect(mentions(await rows('activity', space.id, member.actor), contribution)).toEqual([]);
    const forAdmin = mentions(await rows('spaceActivity', space.id, ADMIN), contribution);
    expect(forAdmin.map(r => r.parentPost?.about.displayName)).toEqual([contribution.displayName]);
  });
});
