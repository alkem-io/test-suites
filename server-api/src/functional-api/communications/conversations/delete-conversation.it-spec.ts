import { registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import { createConversation, leaveConversation, myConversations, clientFor } from './conversation.request.params';
import { pollUntil } from './conversation-events.helpers';

/**
 * Deleting a conversation on Phoenix. A conversation is a native Matrix room; it goes away for a member when that
 * member leaves, and once the last member left nobody can read it (403 "not a readable room").
 * PHOENIX GAP: there is no explicit `deleteConversation` — the Matrix C-S subset core serves has no room-deletion
 * route and GraphQL has no conversation surface — so the deleteConversation authorization cases cannot run.
 */
let A: TestUserAccount;
let B: TestUserAccount;
const as = (u: TestUserAccount) => ({ session: u.session });

beforeAll(async () => {
  [A, B] = await Promise.all(['cdel-a', 'cdel-b'].map(prefix => registerTestUser({ prefix })));
});

const group = async (name: string) => {
  const res = await createConversation(as(A), [B.id], { isDirect: false, name });
  expect(res.status).toBe(200);
  return res.body.room_id as string;
};
const listed = async (u: TestUserAccount, roomId: string) => (await myConversations(as(u))).some(c => c.roomId === roomId);

describe('Delete Conversation', () => {
  describe('Implicit deletion — all members leave', () => {
    test('should remove GROUP conversation when all members leave', async () => {
      const roomId = await group('Implicit Delete Test');
      expect((await leaveConversation(as(B), roomId)).status).toBe(200);
      expect((await leaveConversation(as(A), roomId)).status).toBe(200);
      await pollUntil(async () => ((await listed(A, roomId)) ? undefined : true), () => 'still listed for A');
      expect(await listed(B, roomId)).toBe(false);
      const read = await clientFor(as(A)).request('GET', `/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=5`);
      expect(read.status).toBe(403);
    });

    test('should remove GROUP conversation from remaining member after last member leaves', async () => {
      const roomId = await group('Implicit Delete Remaining');
      expect((await leaveConversation(as(A), roomId)).status).toBe(200);
      expect(await listed(B, roomId)).toBe(true);
      expect((await leaveConversation(as(B), roomId)).status).toBe(200);
      await pollUntil(async () => ((await listed(B, roomId)) ? undefined : true), () => 'still listed for B');
    });
  });

  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): there is nothing to call. The GraphQL schema has no
  // deleteConversation (no conversation surface at all) and the Matrix routes core serves have no room deletion:
  // `DELETE /_matrix/client/v3/rooms/{id}` as the creator answers 404 M_UNRECOGNIZED "unrecognized request". The four
  // legacy cases are about who may call that mutation, so no body can be written until a deletion exists.
  // Re-checked 2026-12-14 on develop 3f4861a: still open and signed — FC-PL-ROOM-ADMIN: "No delete-conversation action
  // is exposed." `deleteConversation` answers HTTP 422 VALIDATION; `DELETE /_matrix/client/v3/rooms/{id}` and
  // `POST …/forget` as the creator answer 404 M_UNRECOGNIZED.
  describe('deleteConversation mutation — authorization', () => {
    test.skip('should fail to delete conversation as GLOBAL_ADMIN (no delete privilege)', () => {});
    test.skip('should fail to delete conversation by non-member', () => {});
    test.skip('should fail to delete conversation when unauthenticated', () => {});
    test.skip('should fail to delete a non-existent conversation', () => {});
  });
});
