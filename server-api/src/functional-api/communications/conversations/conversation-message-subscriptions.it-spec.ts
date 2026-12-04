import { registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import { createConversation, clientFor } from './conversation.request.params';
import { listen, redactionOf, textMessage, waitForEvents } from './conversation-events.helpers';

/**
 * Conversation message events delivered live. Legacy: MESSAGE_RECEIVED / MESSAGE_REMOVED on the
 * `conversationEvents` GraphQL subscription. Phoenix has no GraphQL subscriptions (WP-LIVE1); conversation messages
 * reach members over Matrix classic `/sync` as `m.room.message`, and a deletion as `m.room.redaction`.
 */
let A: TestUserAccount;
let B: TestUserAccount;
let roomId: string;
const as = (u: TestUserAccount) => ({ session: u.session });

beforeAll(async () => {
  [A, B] = await Promise.all(['cmsg-a', 'cmsg-b'].map(prefix => registerTestUser({ prefix })));
  const res = await createConversation(as(A), [B.id], { isDirect: false, name: 'Message events' });
  expect(res.status).toBe(200);
  roomId = res.body.room_id;
});

describe('Conversation Message Subscriptions', () => {
  describe('MESSAGE_RECEIVED event', () => {
    test('should receive MESSAGE_RECEIVED event when a message is sent', async () => {
      const listener = await listen(as(B));
      const eventId = await clientFor(as(B)).sendMessage(roomId, 'Hello subscription!');
      const [got] = await waitForEvents(listener, textMessage(roomId, 'Hello subscription!'));
      expect(got?.roomId).toBe(roomId);
      expect(got?.event.event_id).toBe(eventId);
    });

    test('should receive MESSAGE_RECEIVED event for other member messages', async () => {
      const listener = await listen(as(B));
      await clientFor(as(A)).sendMessage(roomId, 'Message from admin');
      const [got] = await waitForEvents(listener, textMessage(roomId, 'Message from admin'));
      expect(got?.event.content.body).toBe('Message from admin');
    });
  });

  describe('MESSAGE_REMOVED event', () => {
    test('should receive MESSAGE_REMOVED event when a message is deleted', async () => {
      const messageId = await clientFor(as(A)).sendMessage(roomId, 'to be removed');
      const listener = await listen(as(B));
      expect((await clientFor(as(A)).redact(roomId, messageId)).status).toBe(200);
      const [got] = await waitForEvents(listener, redactionOf(roomId, messageId));
      expect(got?.roomId).toBe(roomId);
    });
  });
});
