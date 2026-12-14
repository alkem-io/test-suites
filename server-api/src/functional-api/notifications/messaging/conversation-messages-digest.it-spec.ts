/**
 * Debounce and digest of chat-message notifications (notifications knowledge NTF-70, NTF-74, NTF-75; legacy 034 R4,
 * US1-AS3, US1-AS7, US1-AS8, US2-AS6, US2-AS7). Windows, what can be observed and why: messaging.support.ts.
 *
 * The rule: a chat message is not notified at once. The messages to one person are collected and go out as ONE digest
 * after a quiet period, or at the latest a maximum delay after the first message not yet notified. Direct chats and
 * group chats are digested apart, and each digest sums up every waiting chat of its kind for that person, with a
 * count per chat and never the text of a message.
 *
 * Running, on the direct e-mail track (both scenarios are started together and share one quiet period, about
 * 5 minutes for the file): the burst of five and the two counterparts.
 *
 * "Exactly ONE" is read once more when the digest of a control has arrived: a recipient written to after both
 * scenarios. The server takes the digests that are due one at a time, in the order they fall due
 * (TakeDueNotificationDigest in server-go internal/adapter/postgres/sqlc/notification_timing.sql.go), so when the
 * control's is in the mail sink, every digest armed by the two scenarios has gone out. A digest armed anew could only
 * come a further quiet period later; no message is sent that could arm one, and the file does not wait that long.
 * Written and skipped, PHOENIX GAP: the two groups and the two tracks (the group e-mail window is 20 minutes) and the
 * max-delay cap (30 minutes).
 *
 * Wording (QA lead, 2026-12-14: the tests keep the OLD platform's wording). Read from alkem-io/notifications develop
 * 18a7226: the subject is built in service/src/services/notification/notification.email.payload.builder.service.ts
 * (createConversationDigestSubjectLine: "<name> sent you a message", "<name> sent you <n> messages", "<n> new messages
 * from <k> people", "New message in <group>", "<n> new messages in <group>", "<n> new messages in <k> conversations"),
 * and a row of the body is `<b><name></b> — <count>`
 * (service/src/email-templates/conversation.message.template.blocks.js), read here as "<name> — <count>". The rows
 * were asserted as "<name> (<count>)" until 2026-12-14, the wording of server-go before its #113 ("Restore legacy
 * notification email and push copy").
 */
import { type Mail } from '@alkemio/tests-lib';
import { mailText } from '../notification.helpers';
import { mark, named, type Mark, type Named } from '../_support/observed';
import { chatLink, chatMailed, chatMails, DELIVERY_SLACK_MS, digestWaitMs, directChat, EARLY_MARGIN_MS, groupChat, mailMe, say, windows, type Windows } from './messaging.support';

let w: Windows;
let waitMs = 0;

/** The burst: one sender, five messages in a row to one recipient. */
let burstSender: Named;
let burstRecipient: Named;
let burstRoom = '';
let burstSince: Mark;
let burstLastSentMs = 0;

/** The two counterparts: two senders, two and three messages, to one recipient. */
let first: Named;
let second: Named;
let both: Named;
let firstRoom = '';
let secondRoom = '';
let bothSince: Mark;

/** The control: one message to a recipient of its own, sent after everything else. */
let tail: Named;
let tailSince: Mark;
/** Waits for the control's digest: by then every digest armed before it has gone out. */
const allSent = () => chatMailed(tail, tailSince, 1, waitMs);

beforeAll(async () => {
  [burstSender, burstRecipient, first, second, both, tail] = await Promise.all(['Burster', 'Bursted', 'Firstpeer', 'Secondpeer', 'Bothpeers', 'Tailcontrol'].map(named));
  await mailMe(burstRecipient, both, tail);
  w = await windows();
  waitMs = digestWaitMs(w.direct.email);
  [burstRoom, firstRoom, secondRoom] = [await directChat(burstSender, burstRecipient), await directChat(first, both), await directChat(second, both)];
  const tailRoom = await directChat(burstSender, tail);

  bothSince = mark();
  await say(first, firstRoom, 2);
  await say(second, secondRoom, 3);
  burstSince = mark();
  burstLastSentMs = (await say(burstSender, burstRoom, 5)).sentMs;
  tailSince = mark();
  await say(burstSender, tailRoom);
});

describe('Conversation-message notifications — debounce & digest (R4)', () => {
  describe('US1-AS3 / SC-003: a burst inside one quiet period yields exactly ONE digest', () => {
    // "Zero before the quiet period elapses" is read from the moment the mail sink received the one mail: it cannot
    // be earlier than the quiet period after the last of the five.
    test('zero emails before the quiet period elapses, then exactly one reporting a count of 5', async () => {
      const mails = await chatMailed(burstRecipient, burstSince, 1, waitMs);

      expect(mails.map(m => m.subject)).toEqual([`${burstSender.displayName} sent you 5 messages`]);
      expect(mails[0].receivedMs - burstLastSentMs, 'the digest came before the quiet period was over').toBeGreaterThanOrEqual(w.direct.email.quiet * 1_000 - EARLY_MARGIN_MS);
      expect(mailText(mails[0])).toContain(`${burstSender.displayName} — 5`);
      expect(mails[0].links.some(l => l.includes(chatLink(burstRoom))), JSON.stringify(mails[0].links)).toBe(true);

      // Still exactly one once the control's digest, armed after the burst, has arrived.
      await allSent();
      expect((await chatMails(burstRecipient, burstSince)).map(m => m.subject)).toEqual([`${burstSender.displayName} sent you 5 messages`]);
    }, 480_000);
  });

  describe('US1-AS8: unread from two counterparts aggregates into ONE per-recipient email', () => {
    test('ONE email lists both counterparts with their own counts, not one email per conversation', async () => {
      // Read after the control's digest, which was armed last: by then every mail of this scenario is there.
      await allSent();
      const mails = await chatMailed(both, bothSince, 1, waitMs);

      expect(mails.map(m => m.subject)).toEqual(['5 new messages from 2 people']);
      const text = mailText(mails[0]);
      expect(text).toContain(`${first.displayName} — 2`);
      expect(text).toContain(`${second.displayName} — 3`);
      for (const room of [firstRoom, secondRoom]) expect(mails[0].links.some(l => l.includes(chatLink(room))), JSON.stringify(mails[0].links)).toBe(true);
    }, 480_000);
  });

  // PHOENIX GAP: not run — the window cannot be shortened from a spec. The group e-mail digest waits 1200 s after the
  // last message (max 3600 s; seed of user_conversation_message_group in server-go migrations/0001_initial.up.sql,
  // read back from config.notificationKinds), about 21.5 minutes for this case. Written in full and never run:
  // unverified against the server.
  describe('US2-AS6: unread in two groups aggregates into ONE email', () => {
    // NEVER ENABLE (QA lead, 2026-12-14): the wait is far too long for any run. Leave it out of bulk unskip runs too.
    test.skip('ONE email lists both groups with their own counts', async () => {
      const [owner, member] = await Promise.all(['Twogroups', 'Ingroups'].map(named));
      await mailMe(member);
      const [one, two] = [`One ${owner.displayName}`, `Two ${owner.displayName}`];
      const [roomOne, roomTwo] = [await groupChat(owner, [member], one), await groupChat(owner, [member], two)];
      const since = mark();
      await say(owner, roomOne, 2);
      await say(owner, roomTwo, 3);

      const mails = await chatMailed(member, since, 1, digestWaitMs(w.group.email));

      expect(mails.map(m => m.subject)).toEqual(['5 new messages in 2 conversations']);
      const text = mailText(mails[0]);
      expect(text).toContain(`${one} — 2`);
      expect(text).toContain(`${two} — 3`);
      for (const room of [roomOne, roomTwo]) expect(mails[0].links.some(l => l.includes(chatLink(room))), JSON.stringify(mails[0].links)).toBe(true);
    }, 1_500_000);
  });

  // PHOENIX GAP: not run — the window cannot be shortened from a spec. The second of the two mails is the group
  // digest, 1200 s after the message (seed, as above), about 21.5 minutes for this case. Written in full and never
  // run: unverified against the server.
  describe('US2-AS7: the direct and group email tracks run on independent schedules', () => {
    // NEVER ENABLE (QA lead, 2026-12-14): the wait is far too long for any run. Leave it out of bulk unskip runs too.
    test.skip('two emails arrive, each on its own track, and the direct one is not held back by the longer group window', async () => {
      const [sender, recipient] = await Promise.all(['Twotracks', 'Ontracks'].map(named));
      await mailMe(recipient);
      const name = `Track ${sender.displayName}`;
      const [direct, group] = [await directChat(sender, recipient), await groupChat(sender, [recipient], name)];
      const since = mark();
      const groupSentMs = (await say(sender, group)).sentMs;
      const directSentMs = (await say(sender, direct)).sentMs;

      // The direct digest comes on its own, one direct quiet period after the message, while the group one is pending.
      const early: Mail[] = await chatMailed(recipient, since, 1, waitMs);
      expect(early.map(m => m.subject)).toEqual([`${sender.displayName} sent you a message`]);
      expect(early[0].receivedMs - directSentMs).toBeLessThan(w.group.email.quiet * 1_000);

      const mails = await chatMailed(recipient, since, 2, digestWaitMs(w.group.email));
      expect(mails.map(m => m.subject)).toEqual([`${sender.displayName} sent you a message`, `New message in ${name}`]);
      expect(mails[1].receivedMs - groupSentMs).toBeGreaterThanOrEqual(w.group.email.quiet * 1_000 - EARLY_MARGIN_MS);
    }, 1_500_000);
  });

  // PHOENIX GAP: not run — the window cannot be shortened from a spec. The cap of the direct e-mail digest is 1800 s
  // after the first message not yet notified (quiet 300 s; seed of user_conversation_message_direct in server-go
  // migrations/0001_initial.up.sql, read back from config.notificationKinds), about 31.5 minutes for this case.
  // Written in full and never run: unverified against the server.
  describe('US1-AS7 / SC-009: the max-delay cap bounds a debounce that never settles', () => {
    // NEVER ENABLE (QA lead, 2026-12-14): the wait is far too long for any run. Leave it out of bulk unskip runs too.
    test.skip('an email still arrives within the max delay while messages keep resetting the quiet period', async () => {
      const [sender, recipient] = await Promise.all(['Restless', 'Patient'].map(named));
      await mailMe(recipient);
      const room = await directChat(sender, recipient);
      const { quiet, max } = w.direct.email;
      const since = mark();
      const firstSentMs = (await say(sender, room)).sentMs;

      // A message every third of the quiet period keeps resetting it; without the cap no mail would ever be due.
      let sent = 1;
      let mails: Mail[] = [];
      while (mails.length === 0 && Date.now() < firstSentMs + max * 1_000 + DELIVERY_SLACK_MS) {
        await vi
          .waitFor(async () => expect(await chatMails(recipient, since)).not.toHaveLength(0), { timeout: (quiet * 1_000) / 3, interval: 5_000 })
          .catch(() => undefined);
        mails = await chatMails(recipient, since);
        if (mails.length === 0) {
          await say(sender, room);
          sent++;
        }
      }

      expect(mails.map(m => m.subject)).toEqual([`${sender.displayName} sent you ${sent} messages`]);
      expect(mails[0].receivedMs - firstSentMs, 'the digest came before the max delay').toBeGreaterThanOrEqual(max * 1_000 - EARLY_MARGIN_MS);
      expect(mails[0].receivedMs - firstSentMs, 'the digest came later than the max delay').toBeLessThanOrEqual(max * 1_000 + DELIVERY_SLACK_MS);
    }, 2_100_000);
  });
});
