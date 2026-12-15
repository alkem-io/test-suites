import { execute, registerTestUser, UniqueIDGenerator, unwrap, uuidOf, type Mail, type TestUserAccount } from '@alkemio/tests-lib';
import { createConversation, sendMessageToConversation } from '@functional-api/communications/conversations/conversation.request.params';
import { readNotificationPrefs } from '@functional-api/push-notifications/push-notifications.request.params';
import { mailsTo, mailText, setPrefs, waitForMailsTo } from '../notification.helpers';
import { mark, named, type Mark } from '../_support/observed';
import { chatLink, chatMailed, chatMails, digestWaitMs, DIRECT, GROUP, groupChat, mailMe, once, say, windows } from './messaging.support';

/**
 * Who is told about a chat message, and how (notifications knowledge NTF-70, NTF-71, NTF-74; legacy 034 US1-AS1,
 * US1-AS2, US1-AS5, US2-AS1, US2-AS2). Windows, what can be observed and why: messaging.support.ts.
 *
 * The rule: a chat message is notified by push only unless the recipient switched the e-mail channel on; the e-mail
 * is a digest "<counterpart> sent you a message" (direct) or "New message in <group>" (group) after the quiet period,
 * with no message text and a `/?chat=<room>` deep link.
 *
 * Running, on ONE direct e-mail digest (one quiet period, about 5 minutes for the file): the direct e-mail opt-in,
 * the hostile-content check, and the e-mail half of "push only by default" — a second recipient with the default
 * settings, written to by the same sender a moment earlier, has no mail once the opted-in recipient has theirs.
 * Not asserted anywhere: the push itself, which cannot be observed.
 * Written and skipped, PHOENIX GAP: the two group cases (the group e-mail window is 20 minutes).
 */
const uniqueId = UniqueIDGenerator.getID();
const HOSTILE = `HOSTILE-${uniqueId}`;
let sender: TestUserAccount;
let recipient: TestUserAccount;
/** A recipient who left the settings as they are (e-mail off, push on), written to by the same sender. */
let byDefault: TestUserAccount;
let roomId = '';
let digest: Mail[] = [];
let sinceMark: Mark;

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
  byDefault = await registerTestUser({ prefix: 'msg-pos-c' });
  await setPrefs(recipient, { user_conversation_message_direct: { email: true } });
  sinceMark = mark();
  const since = sinceMark.ms;
  // The default recipient is written to first: were a digest pending for them, it would be due before the other's.
  const defaultRoom = (await createConversation({ session: sender.session }, [byDefault.id])).body.room_id as string;
  await sendMessageToConversation({ session: sender.session }, defaultRoom, 'hello');
  roomId = (await createConversation({ session: sender.session }, [recipient.id])).body.room_id as string;
  await sendMessageToConversation({ session: sender.session }, roomId, `<script>alert('x')</script> ${HOSTILE} <b>bold</b>`);
  digest = await waitForMailsTo(recipient, since, 'sent you', 1, ((await quietSeconds()) + 120) * 1_000);
}, 900_000);

/**
 * The group of the two skipped group cases: an owner, two members with the default settings and one who switched the
 * group e-mail on; one hostile message; then the opted-in member's digest, 1200 s later.
 */
const groupScenario = once(async () => {
  const [owner, plainOne, plainTwo, mailed] = await Promise.all(['Gowner', 'Gplainone', 'Gplaintwo', 'Gmailed'].map(named));
  await mailMe(mailed);
  const name = `Group ${owner.displayName}`;
  const room = await groupChat(owner, [plainOne, plainTwo, mailed], name);
  const since = mark();
  await say(owner, room, 1, `<script>alert('x')</script> ${HOSTILE}`);
  const mails = await chatMailed(mailed, since, 1, digestWaitMs((await windows()).group.email));
  return { owner, plainOne, plainTwo, mailed, name, room, since, mails };
});

describe('Conversation-message notifications — positive matrix', () => {
  describe('Default settings: push only, no email', () => {
    // The push half ("produces a push emit") is not asserted: a push cannot be observed (messaging.support.ts). The
    // e-mail half is: the recipient with the default settings has no mail, read once the digest of the opted-in
    // recipient — written to by the same sender a moment later — has arrived.
    test('direct message produces a push emit for the recipient and no email (US1-AS1)', async () => {
      expect(digest.map(m => m.subject)).toEqual([`Sender ${uniqueId} sent you a message`]);
      const prefs = await readNotificationPrefs(byDefault.id, { session: byDefault.session });
      expect(prefs[DIRECT]).toEqual({ email: false, push: true });

      expect((await chatMails(byDefault, sinceMark)).map(m => m.subject)).toEqual([]);
    });

    // PHOENIX GAP: not run — the window cannot be shortened from a spec. The control of "no email" in a group is the
    // digest of a member who has the e-mail on, and the group e-mail digest waits 1200 s after the last message (max
    // 3600 s; seed of user_conversation_message_group in server-go migrations/0001_initial.up.sql, read back from
    // config.notificationKinds): about 21.5 minutes. The push half cannot be observed at all. Written in full and
    // never run: unverified against the server.
    // NEVER ENABLE (QA lead, 2026-12-14): the wait is far too long for any run. Leave it out of bulk unskip runs too.
    test.skip('group message produces one push emit per non-sender member and no email (US2-AS1)', async () => {
      const g = await groupScenario();
      expect(g.mails.map(m => m.subject)).toEqual([`New message in ${g.name}`]);
      for (const member of [g.plainOne, g.plainTwo]) {
        expect((await readNotificationPrefs(member.id, member.actor))[GROUP]).toEqual({ email: false, push: true });
        expect((await chatMails(member, g.since)).map(m => m.subject), member.firstName).toEqual([]);
      }
      expect((await chatMails(g.owner, g.since)).map(m => m.subject)).toEqual([]);
    }, 1_500_000);
  });

  describe('Email opt-in (US1-AS2, US2-AS2)', () => {
    test('direct message: exactly one email naming the sender, no message text, deep link + settings footer', async () => {
      expect(digest.map(m => m.subject)).toEqual([`Sender ${uniqueId} sent you a message`]);
      expect(mailText(digest[0])).not.toContain(HOSTILE);
      expect(digest[0].links.some(l => l.includes(`/?chat=${uuidOf(roomId)}`)), JSON.stringify(digest[0].links)).toBe(true);
      expect(await mailsTo(sender, Date.now() - 900_000, 'sent you')).toEqual([]);
    });

    // PHOENIX GAP: not run — the window cannot be shortened from a spec. The group e-mail digest waits 1200 s after
    // the last message (max 3600 s; seed of user_conversation_message_group in server-go
    // migrations/0001_initial.up.sql, read back from config.notificationKinds): about 21.5 minutes. Written in full
    // and never run: unverified against the server.
    // NEVER ENABLE (QA lead, 2026-12-14): the wait is far too long for any run. Leave it out of bulk unskip runs too.
    test.skip('group message: exactly one email naming the conversation, no message text, deep link', async () => {
      const g = await groupScenario();
      expect(g.mails.map(m => m.subject)).toEqual([`New message in ${g.name}`]);
      const [mail] = g.mails;
      expect(mail.recipients.map(r => r.toLowerCase())).toEqual([g.mailed.email.toLowerCase()]);
      for (const part of [mail.subject, mail.html ?? '', mail.text ?? '']) {
        expect(part).not.toContain(HOSTILE);
        expect(part).not.toContain('alert(');
      }
      expect(mail.links.some(l => l.includes(chatLink(g.room))), JSON.stringify(mail.links)).toBe(true);
    }, 1_500_000);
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
