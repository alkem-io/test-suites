import { execute, registerTestUser, UniqueIDGenerator, unwrap, uuidOf, type Mail, type TestUserAccount } from '@alkemio/tests-lib';
import { createConversation, sendMessageToConversation } from '@functional-api/communications/conversations/conversation.request.params';
import { mailsTo, mailText, setPrefs, waitForMailsTo } from '../notification.helpers';

/**
 * Conversation-message notifications — positive matrix (034) on Phoenix. Messages are digested per recipient (core
 * chatDigest): one mail "<counterpart> sent you a message" after the e-mail quiet period, carrying no message text and
 * a `/?chat=<room>` deep link. On the local stack the windows are the production ones (config.notificationKinds
 * debounce: e-mail direct quiet 300 s / max 1800 s, group 1200 s / 3600 s; push direct 60 s, group 300 s).
 *
 * Ported: the direct e-mail opt-in and the hostile-content check, both proved on ONE direct digest (one quiet period).
 * COULD NOT MAKE WORK: the group e-mail case (a 1200 s quiet period per run). PHOENIX GAP: the push cases — legacy
 * observed a RabbitMQ publish; Phoenix posts web-push itself, with no queue the harness can read.
 */
const uniqueId = UniqueIDGenerator.getID();
const HOSTILE = `HOSTILE-${uniqueId}`;
let sender: TestUserAccount;
let recipient: TestUserAccount;
let roomId = '';
let digest: Mail[] = [];

const quietSeconds = async () =>
  unwrap(
    await execute<{ config: { notificationKinds: { type: string; debounce: { quiet: number } }[] } }>(
      'query DirectEmailWindow { config { notificationKinds { type debounce(channel: "email") { quiet } } } }',
      {},
      'anonymous'
    ),
    'kinds'
  ).config.notificationKinds.find(k => k.type === 'user_conversation_message_direct')!.debounce.quiet;

beforeAll(async () => {
  sender = await registerTestUser({ prefix: 'msg-pos-a', name: { first: 'Sender', last: uniqueId } });
  recipient = await registerTestUser({ prefix: 'msg-pos-b' });
  await setPrefs(recipient, { user_conversation_message_direct: { email: true } });
  const since = Date.now() - 1_000;
  roomId = (await createConversation({ session: sender.session }, [recipient.id])).body.room_id as string;
  await sendMessageToConversation({ session: sender.session }, roomId, `<script>alert('x')</script> ${HOSTILE} <b>bold</b>`);
  digest = await waitForMailsTo(recipient, since, 'sent you', 1, ((await quietSeconds()) + 120) * 1_000);
}, 900_000);

describe('Conversation-message notifications — positive matrix', () => {
  // PHOENIX GAP: push is not observable (no RabbitMQ queue; core posts web-push to the subscription endpoint).
  describe('Default settings: push only, no email', () => {
    test.skip('direct message produces a push emit for the recipient and no email (US1-AS1)', () => {});
    test.skip('group message produces one push emit per non-sender member and no email (US2-AS1)', () => {});
  });

  describe('Email opt-in (US1-AS2, US2-AS2)', () => {
    test('direct message: exactly one email naming the sender, no message text, deep link + settings footer', async () => {
      expect(digest.map(m => m.subject)).toEqual([`Sender ${uniqueId} sent you a message`]);
      expect(mailText(digest[0])).not.toContain(HOSTILE);
      expect(digest[0].links.some(l => l.includes(`/?chat=${uuidOf(roomId)}`)), JSON.stringify(digest[0].links)).toBe(true);
      expect(await mailsTo(sender, Date.now() - 900_000, 'sent you')).toEqual([]);
    });

    // COULD NOT MAKE WORK: the group e-mail quiet period is 1200 s on the local stack (see header).
    test.skip('group message: exactly one email naming the conversation, no message text, deep link', () => {});
  });

  describe('Hostile message content never leaks into email (US1-AS5, SC-004)', () => {
    test('subject and body contain none of the message-derived text', () => {
      expect(digest).toHaveLength(1);
      for (const part of [digest[0].subject, digest[0].html ?? '', digest[0].text ?? '']) {
        expect(part).not.toContain(HOSTILE);
        expect(part).not.toContain('alert(');
      }
    });
  });
});
