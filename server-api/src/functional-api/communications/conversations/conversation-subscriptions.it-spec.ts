import { matrixUserId, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import {
  addConversationMember,
  createConversation,
  leaveConversation,
  removeConversationMember,
  renameConversation,
  setConversationAvatar,
  uploadConversationPicture,
} from './conversation.request.params';
import { listen, membership, roomAvatar, roomName, settledEvents, waitForEvents } from './conversation-events.helpers';

/**
 * Conversation events delivered live. Legacy: the `conversationEvents` GraphQL subscription. Phoenix has no GraphQL
 * subscriptions (WP-LIVE1); conversations are synced by default over Matrix classic `/sync`, and each legacy event is
 * the matching room event there (conversation-events.helpers.ts): MEMBER_ADDED / MEMBER_REMOVED = `m.room.member`
 * join / leave, CONVERSATION_UPDATED = `m.room.name` / `m.room.avatar`. Run-unique throwaway users.
 */
let A: TestUserAccount;
let B: TestUserAccount;
let C: TestUserAccount;
const as = (u: TestUserAccount) => ({ session: u.session });

beforeAll(async () => {
  [A, B, C] = await Promise.all(['csub-a', 'csub-b', 'csub-c'].map(prefix => registerTestUser({ prefix })));
});

const group = async (members: TestUserAccount[], name: string) => {
  const res = await createConversation(as(A), members.map(m => m.id), { isDirect: false, name });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.room_id as string;
};

describe('Conversation Event Subscriptions', () => {
  describe('MEMBER_ADDED event', () => {
    test('should receive MEMBER_ADDED event when a member is added to a group', async () => {
      const roomId = await group([B], 'Sub Add Test');
      const listener = await listen(as(B));
      const newcomer = await registerTestUser({ prefix: 'csub-new' });
      expect((await addConversationMember(as(A), roomId, newcomer.id)).status).toBe(200);
      const joined = membership(roomId, await matrixUserId(newcomer.id), 'join');
      await waitForEvents(listener, joined);
      expect(await settledEvents(listener, joined)).toHaveLength(1);
    });
  });

  describe('MEMBER_REMOVED event', () => {
    test('should receive MEMBER_REMOVED event when a member is removed', async () => {
      const roomId = await group([B, C], 'Sub Remove Test');
      const listener = await listen(as(B));
      expect((await removeConversationMember(as(A), roomId, C.id)).status).toBe(200);
      const left = membership(roomId, await matrixUserId(C.id), 'leave');
      await waitForEvents(listener, left);
      expect(await settledEvents(listener, left)).toHaveLength(1);
    });

    test('should receive MEMBER_REMOVED event when a member leaves', async () => {
      const roomId = await group([B, C], 'Sub Leave Test');
      const listener = await listen(as(A));
      expect((await leaveConversation(as(C), roomId)).status).toBe(200);
      const left = membership(roomId, await matrixUserId(C.id), 'leave');
      await waitForEvents(listener, left);
      const events = await settledEvents(listener, left);
      expect(events).toHaveLength(1);
      expect(events[0].event.sender).toBe(await matrixUserId(C.id));
    });
  });

  describe('CONVERSATION_UPDATED event', () => {
    test('should receive CONVERSATION_UPDATED event when displayName changes', async () => {
      const roomId = await group([B], 'Sub Update Before');
      const listener = await listen(as(B));
      expect((await renameConversation(as(A), roomId, 'Sub Update After')).status).toBe(200);
      const renamed = roomName(roomId, 'Sub Update After');
      await waitForEvents(listener, renamed);
      expect(await settledEvents(listener, renamed)).toHaveLength(1);
    });

    // The picture is uploaded Matrix media; the change arrives as the room's `m.room.avatar` event.
    test('should receive CONVERSATION_UPDATED event when avatarUrl changes', async () => {
      const roomId = await group([B], 'Sub Avatar');
      const listener = await listen(as(B));
      const picture = await uploadConversationPicture(as(A));
      expect((await setConversationAvatar(as(A), roomId, picture)).status).toBe(200);
      const changed = roomAvatar(roomId, picture);
      await waitForEvents(listener, changed);
      expect(await settledEvents(listener, changed)).toHaveLength(1);
    });
  });

  describe('CONVERSATION_DELETED event', () => {
    // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): a conversation cannot be deleted (no mutation and no Matrix
    // route, see delete-conversation.it-spec.ts), so there is no "conversation deleted" event to wait for. Matrix
    // carries only each member's own leave; once the last member left, the room is unreadable (403 "not a readable
    // room").
    // Re-checked 2026-12-14 on develop 3f4861a: still open (FC-PL-ROOM-ADMIN: "No delete-conversation action is
    // exposed"); the GraphQL `Subscription` type added since carries no conversation event ("rooms and conversations
    // stay on Matrix", server-go internal/adapter/graphql/schema/subscription.graphql).
    test.skip('should receive CONVERSATION_DELETED event when all members leave', async () => {});

    test('should notify member via subscription before they leave', async () => {
      const roomId = await group([B], 'Sub Delete Notify Test');
      const listener = await listen(as(B));
      expect((await leaveConversation(as(A), roomId)).status).toBe(200);
      const creatorLeft = membership(roomId, await matrixUserId(A.id), 'leave');
      await waitForEvents(listener, creatorLeft);
      expect(await settledEvents(listener, creatorLeft)).toHaveLength(1);
      expect((await leaveConversation(as(B), roomId)).status).toBe(200);
    });
  });
});
