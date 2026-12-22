import { registerTestUser, TestUser, type GraphqlActor, type TestUserAccount } from '@alkemio/tests-lib';
import { clientFor, createConversation } from './conversation.request.params';

/**
 * Who may remove a chat message (Release 90: alkem-io/alkemio#2273, server-go#373, migration 0039).
 *
 * A message is removed by a Matrix redaction. The sender removes their own message in any chat. In a direct chat
 * nobody else does: both parties hold the room's admin role, and until server-go#373 that role's room-wide DELETE
 * let each of them remove the other's messages. The rule now applies to group chats only, where the group's admin
 * still moderates. Platform roles give no right in a chat they are not part of.
 *
 * Oracle: the refusal (403 M_FORBIDDEN) and the message still readable by both parties afterwards, with its text.
 */
const as = (u: TestUserAccount): GraphqlActor => ({ session: u.session });
/** The readable (not removed) text messages of a room as `reader` sees them: event id -> text. */
const readable = async (reader: GraphqlActor, roomId: string) =>
  new Map((await clientFor(reader).textMessages(roomId, 100)).map(m => [m.eventId, m.body]));

let A: TestUserAccount;
let B: TestUserAccount;
let C: TestUserAccount;
let direct: string;
let group: string;

beforeAll(async () => {
  [A, B, C] = await Promise.all(['cmrm-a', 'cmrm-b', 'cmrm-c'].map(prefix => registerTestUser({ prefix })));
  const dm = await createConversation(as(A), [B.id], { isDirect: true });
  expect(dm.status).toBe(200);
  direct = dm.body.room_id;
  // A creates the group, so A is its admin; B and C are plain members.
  const grp = await createConversation(as(A), [B.id, C.id], { isDirect: false, name: 'Message removal' });
  expect(grp.status).toBe(200);
  group = grp.body.room_id;
});

describe('Direct chat: only the sender removes a message', () => {
  test('the other party is refused, and the message stays for both', async () => {
    const text = 'from A, B tries to remove it';
    const messageId = await clientFor(as(A)).sendMessage(direct, text);

    const res = await clientFor(as(B)).redact(direct, messageId);

    expect(res.status).toBe(403);
    expect(res.errcode).toBe('M_FORBIDDEN');
    expect((await readable(as(A), direct)).get(messageId)).toBe(text);
    expect((await readable(as(B), direct)).get(messageId)).toBe(text);
  });

  test.each([
    ['the platform admin', TestUser.GLOBAL_ADMIN],
    ['Platform Support', TestUser.GLOBAL_SUPPORT_ADMIN],
    ['a registered user outside the chat', TestUser.QA_USER],
  ])('%s, not a party to the chat, is refused, and the message stays', async (_who, outsider) => {
    const text = 'from A, an outsider tries to remove it';
    const messageId = await clientFor(as(A)).sendMessage(direct, text);

    const res = await clientFor(outsider).redact(direct, messageId);

    // An outsider may be told the room is unknown instead of forbidden; either way nothing is removed.
    expect([403, 404]).toContain(res.status);
    expect((await readable(as(A), direct)).get(messageId)).toBe(text);
    expect((await readable(as(B), direct)).get(messageId)).toBe(text);
  });

  test('the sender removes their own message, and it is gone for both', async () => {
    const kept = await clientFor(as(B)).sendMessage(direct, 'from B, stays');
    const messageId = await clientFor(as(B)).sendMessage(direct, 'from B, removed by B');

    expect((await clientFor(as(B)).redact(direct, messageId)).status).toBe(200);

    for (const reader of [A, B]) {
      const seen = await readable(as(reader), direct);
      expect(seen.has(messageId)).toBe(false);
      expect(seen.get(kept)).toBe('from B, stays');
    }
  });
});

describe('Group chat: the sender and the group admin remove a message, a plain member does not', () => {
  test('a plain member is refused another member’s message, and it stays', async () => {
    const text = 'from B, C tries to remove it';
    const messageId = await clientFor(as(B)).sendMessage(group, text);

    const res = await clientFor(as(C)).redact(group, messageId);

    expect(res.status).toBe(403);
    expect(res.errcode).toBe('M_FORBIDDEN');
    expect((await readable(as(B), group)).get(messageId)).toBe(text);
  });

  test('a plain member removes their own message', async () => {
    const messageId = await clientFor(as(C)).sendMessage(group, 'from C, removed by C');

    expect((await clientFor(as(C)).redact(group, messageId)).status).toBe(200);

    expect((await readable(as(B), group)).has(messageId)).toBe(false);
  });

  test('the group admin removes a member’s message (moderation is unchanged)', async () => {
    const messageId = await clientFor(as(B)).sendMessage(group, 'from B, removed by the group admin');

    expect((await clientFor(as(A)).redact(group, messageId)).status).toBe(200);

    expect((await readable(as(B), group)).has(messageId)).toBe(false);
    expect((await readable(as(C), group)).has(messageId)).toBe(false);
  });
});
