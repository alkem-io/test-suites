/**
 * Who is NOT told about a chat message (notifications knowledge NTF-72, NTF-15, NTF-02; legacy 034 US1-AS4, US2-AS3,
 * US2-AS4, US2-AS5, US4-AS1). Windows, what can be observed and why: messaging.support.ts.
 *
 * The rule: a chat digest goes to the current members of the chat except the sender; someone who is not in the chat
 * gets nothing, someone removed gets nothing more, a channel that is switched off is left out while the others go on,
 * and a message from a bot never notifies.
 *
 * Running, on the direct e-mail track (one quiet period, about 5 minutes for the file): the non-member and the
 * sender. Both are read from ONE message, after the digest of the member who must be told has arrived AND after the
 * digest of a control: a recipient of their own whom the sender writes to after that message. The server takes the
 * digests that are due one at a time, in the order they fall due (TakeDueNotificationDigest in server-go
 * internal/adapter/postgres/sqlc/notification_timing.sql.go), so when the control's is in the mail sink, a digest
 * armed for the outsider or for the sender by the earlier message would have gone out before it. The negatives are
 * not watched for the maximum delay (1800 s in the seed): nothing is sent that could arm a later digest.
 * Written and skipped, PHOENIX GAP: the removed member (group track, two 20-minute windows), the switched-off push
 * (push cannot be observed) and the bot sender (a spec cannot make a virtual contributor post).
 */
import { removeConversationMember, joinedMembers } from '@functional-api/communications/conversations/conversation.request.params';
import { matrixUserId, type Mail } from '@alkemio/tests-lib';
import { mark, named, type Mark, type Named } from '../_support/observed';
import { chatMailed, chatMails, digestWaitMs, directChat, groupChat, mailMe, say, windows } from './messaging.support';

/** A sends one direct message to B. D is on the platform with the e-mail channel on, and is in no chat with them. */
let a: Named;
let b: Named;
let d: Named;
/** The control: A writes to it in a chat of its own, after the message to B. */
let tail: Named;
let since: Mark;
let tailSince: Mark;
let waitMs = 0;

/** The digest of the member, once the control's has arrived as well: every negative below is read after both. */
const memberTold = async (): Promise<Mail[]> => {
  await chatMailed(b, since, 1, waitMs);
  await chatMailed(tail, tailSince, 1, waitMs);
  return chatMails(b, since);
};

beforeAll(async () => {
  [a, b, d, tail] = await Promise.all(['Asender', 'Bmember', 'Doutsider', 'Tailcontrol'].map(named));
  // The sender and the outsider have the channel on as well: they are left out for who they are, not by their settings.
  await mailMe(a, b, d, tail);
  waitMs = digestWaitMs((await windows()).direct.email);
  const [room, tailRoom] = [await directChat(a, b), await directChat(a, tail)];
  since = mark();
  await say(a, room);
  tailSince = mark();
  await say(a, tailRoom);
});

describe('Conversation-message notifications — negative matrix', () => {
  // The legacy case had D outside a group of A, B and C. The same rule is shown here on a direct chat, because the
  // group e-mail window (1200 s in the seed) cannot be waited out; D is as much a non-member of a direct chat.
  describe('Non-member never receives anything, even with the channel enabled (US2-AS3)', () => {
    test('D (never invited) receives nothing while B (a real member) does', async () => {
      const mails = await memberTold();
      expect(mails.map(m => m.subject)).toEqual([`${a.displayName} sent you a message`]);

      expect((await chatMails(d, since)).map(m => m.subject)).toEqual([]);
    }, 480_000);
  });

  // PHOENIX GAP: not run — the window cannot be shortened from a spec. Removal only exists in a group chat, and the
  // group e-mail digest waits 1200 s after the last message (max 3600 s; seed of user_conversation_message_group in
  // server-go migrations/0001_initial.up.sql, read back from config.notificationKinds). The case needs two such
  // windows, about 42 minutes. Written in full and never run: unverified against the server.
  describe('Removed member stops receiving — membership re-read at send time (US2-AS4)', () => {
    // NEVER ENABLE (QA lead, 2026-12-14): the wait is far too long for any run. Leave it out of bulk unskip runs too.
    test.skip('C receives one email while a member, zero more once removed', async () => {
      const [owner, stays, c] = await Promise.all(['Gowner', 'Gstays', 'Cremoved'].map(named));
      await mailMe(stays, c);
      const groupWaitMs = digestWaitMs((await windows()).group.email);
      const name = `Removal ${owner.displayName}`;
      const room = await groupChat(owner, [stays, c], name);
      const from = mark();

      await say(owner, room);
      expect((await chatMailed(stays, from, 1, groupWaitMs)).map(m => m.subject)).toEqual([`New message in ${name}`]);
      expect((await chatMailed(c, from, 1, groupWaitMs)).map(m => m.subject)).toEqual([`New message in ${name}`]);

      expect((await removeConversationMember(owner.actor, room, c.id)).status).toBe(200);
      expect(await joinedMembers(owner.actor, room)).not.toContain(await matrixUserId(c.id));
      await say(owner, room);

      // The member who stayed has not read anything: the second digest counts both messages.
      const second = await chatMailed(stays, from, 2, groupWaitMs);
      expect(second.map(m => m.subject)).toEqual([`New message in ${name}`, `2 new messages in ${name}`]);
      expect((await chatMails(c, from)).map(m => m.subject)).toEqual([`New message in ${name}`]);
    }, 2_700_000);
  });

  describe('Sender never notified of their own message (US1-AS4)', () => {
    test('A (sender, email enabled) never appears as an email recipient', async () => {
      const mails = await memberTold();
      expect(mails).toHaveLength(1);
      expect(mails[0].recipients.map(r => r.toLowerCase())).toEqual([b.email.toLowerCase()]);

      expect((await chatMails(a, since)).map(m => m.subject)).toEqual([]);
    }, 480_000);
  });

  // PHOENIX GAP: not observable. The case is about the push channel alone, and a push cannot be read: core posts
  // web-push itself to the `https` endpoint of the subscription, there is no queue and no count of pushes sent
  // (messaging.support.ts). The e-mail twin of the rule — a recipient with the channel off gets no mail while another
  // gets theirs — is "direct message produces … no email" in conversation-messages-positive.it-spec.ts.
  // Re-checked 2026-12-14 on develop 3f4861a: still open; `PushSubscription` is still id, transport, status,
  // userAgent and the schema has no count of pushes sent.
  describe('A disabled channel produces zero emits for that channel while others proceed (US2-AS5)', () => {
    test.skip('B (push disabled) gets no push while C (default) still does', () => {});
  });

  // PHOENIX GAP: cannot be produced from a spec. A virtual contributor has no session; its chat messages are written
  // by the server after an engine answers (internal/app/ai_invocation.go), and the local stack runs no engine. The
  // server leaves out a sender of type `virtual_contributor` or `agent` (chatParticipants in
  // internal/kind/notification_chat.go); nothing in this suite proves it. Legacy delegated the case to the
  // guidance-bot suite, which has no Phoenix twin.
  // Re-checked 2026-12-14 on develop 3f4861a: still open; the local stack (compose project server-go-local) runs no
  // engine, and the sender check is unchanged (internal/kind/notification_chat.go:111).
  test.skip('VC/guidance-bot sender produces zero notifications (US4-AS1) — delegated, not fabricated here', () => {});
});
