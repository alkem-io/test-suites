/**
 * A group conversation may have no name (alkem-io/server-go#253, release 88; refs server-go#234).
 *
 * The rule, from the change: "A group's name, topic and photo are now independent of each other. Clearing a group's
 * name keeps its topic and photo, and a group can be created, or given a photo, without a name." A name is cleared by
 * writing an empty or whitespace-only `m.room.name`; "the authorization check is the same as for a rename"; "a name,
 * when given, is still 3 to 128 characters". After a clear the sync carries the room summary (`m.heroes`: the other
 * members), so each client names the group after the members other than its reader.
 *
 * Techniques: state transition (named → unnamed → named; unnamed → unnamed), boundary values on the name length
 * (2 | 3 | 128 | 129), and the rename permission cases repeated for the clear. Before the fix a clear was refused
 * while the group had a photo, and a photo could not be set on a group without a name.
 */
import { matrixUserId, registerTestUser, type MatrixEvent, type TestUserAccount } from '@alkemio/tests-lib';
import {
  clientFor,
  conversationAvatar,
  createConversation,
  myConversations,
  renameConversation,
  setConversationAvatar,
  uploadConversationPicture,
} from './conversation.request.params';

let A: TestUserAccount;
let B: TestUserAccount;
let C: TestUserAccount;
let D: TestUserAccount;
const as = (u: TestUserAccount) => ({ session: u.session });

beforeAll(async () => {
  [A, B, C, D] = await Promise.all(['grp-a', 'grp-b', 'grp-c', 'grp-d'].map(prefix => registerTestUser({ prefix })));
});

const group = async (name?: string) => {
  const res = await createConversation(as(A), [B.id, C.id], { isDirect: false, name });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.room_id as string;
};

/** The group's name as `reader` gets it in one sync; a cleared name reads as none. */
const nameFor = async (reader: TestUserAccount, roomId: string) =>
  (await myConversations(as(reader))).find(c => c.roomId === roomId)?.name || undefined;

const topicFor = async (reader: TestUserAccount, roomId: string) => {
  const joined = (await clientFor(as(reader)).sync()).rooms?.join?.[roomId];
  const events = [...((joined?.state?.events ?? []) as MatrixEvent[]), ...((joined?.timeline?.events ?? []) as MatrixEvent[])];
  return [...events].reverse().find(e => e.type === 'm.room.topic')?.content?.topic || undefined;
};

const heroesFor = async (reader: TestUserAccount, roomId: string): Promise<string[]> =>
  [...(((await clientFor(as(reader)).sync()).rooms?.join?.[roomId]?.summary?.['m.heroes'] ?? []) as string[])].sort();

describe('clearing the name of a group', () => {
  test.each([
    ['an empty name', ''],
    ['a name of spaces only', '   '],
  ])('%s clears it for every member', async (_label, name) => {
    const room = await group('Named group');
    expect(await nameFor(B, room)).toBe('Named group');

    expect((await renameConversation(as(A), room, name)).status).toBe(200);

    for (const reader of [A, B, C]) expect(await nameFor(reader, room)).toBeUndefined();
  });

  test('the photo stays when the name is cleared', async () => {
    const room = await group('With a photo');
    const picture = await uploadConversationPicture(as(A));
    expect((await setConversationAvatar(as(A), room, picture)).status).toBe(200);

    expect((await renameConversation(as(A), room, '')).status).toBe(200);

    expect(await nameFor(B, room)).toBeUndefined();
    expect(await conversationAvatar(as(B), room)).toBe(picture);
  });

  // A topic is given when the group is created: writing `m.room.topic` afterwards is not served (404).
  test('the topic stays when the name is cleared', async () => {
    const invite = await Promise.all([B, C].map(u => matrixUserId(u.id)));
    const created = await clientFor(as(A)).request<{ room_id: string }>('POST', '/v3/createRoom', { invite, preset: 'private_chat', name: 'With a topic', topic: 'What we talk about' });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const room = created.body.room_id;
    expect(await topicFor(B, room)).toBe('What we talk about');
    expect(await nameFor(B, room)).toBe('With a topic');

    expect((await renameConversation(as(A), room, '')).status).toBe(200);

    expect(await nameFor(B, room)).toBeUndefined();
    expect(await topicFor(B, room)).toBe('What we talk about');
  });

  test('each member is given the other members to name the group after', async () => {
    const room = await group('Soon unnamed');
    expect((await renameConversation(as(A), room, '')).status).toBe(200);

    const [a, b, c] = await Promise.all([A, B, C].map(u => matrixUserId(u.id)));
    expect(await heroesFor(A, room)).toEqual([b, c].sort());
    expect(await heroesFor(B, room)).toEqual([a, c].sort());
  });

  test('clearing a group that has no name succeeds, and a name can be set again', async () => {
    const room = await group('Cleared twice');
    expect((await renameConversation(as(A), room, '')).status).toBe(200);

    expect((await renameConversation(as(A), room, '')).status).toBe(200);
    expect(await nameFor(C, room)).toBeUndefined();

    expect((await renameConversation(as(A), room, 'Named again')).status).toBe(200);
    expect(await nameFor(C, room)).toBe('Named again');
  });

  test('a member who is not an admin of the group cannot clear its name; a non-member neither', async () => {
    const room = await group('Kept name');

    for (const who of [C, D]) {
      const res = await renameConversation(as(who), room, '');
      expect(res.status).toBe(403);
      expect(res.errcode).toBe('M_FORBIDDEN');
    }
    expect(await nameFor(B, room)).toBe('Kept name');
  });
});

describe('a group without a name', () => {
  test('is created without one, and takes a photo', async () => {
    const room = await group();
    expect(await nameFor(B, room)).toBeUndefined();
    const picture = await uploadConversationPicture(as(A));

    expect((await setConversationAvatar(as(A), room, picture)).status).toBe(200);

    expect(await conversationAvatar(as(C), room)).toBe(picture);
    expect(await nameFor(C, room)).toBeUndefined();
  });

  test('is created with a topic and no name', async () => {
    const invite = await Promise.all([B, C].map(u => matrixUserId(u.id)));

    const res = await clientFor(as(A)).request<{ room_id: string }>('POST', '/v3/createRoom', { invite, preset: 'private_chat', topic: 'Topic only' });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await topicFor(B, res.body.room_id)).toBe('Topic only');
    expect(await nameFor(B, res.body.room_id)).toBeUndefined();
  });
});

describe('a name, when given, is 3 to 128 characters', () => {
  test.each([
    [3, 200],
    [128, 200],
  ])('a name of %i characters is saved', async (length, status) => {
    const room = await group('Bounds');
    const name = 'n'.repeat(length);

    expect((await renameConversation(as(A), room, name)).status).toBe(status);
    expect(await nameFor(B, room)).toBe(name);
  });

  test.each([[2], [129]])('a name of %i characters is refused and the old name stays', async length => {
    const room = await group('Bounds');

    const res = await renameConversation(as(A), room, 'n'.repeat(length));

    expect(res.status).toBe(400);
    expect(await nameFor(B, room)).toBe('Bounds');
  });
});
