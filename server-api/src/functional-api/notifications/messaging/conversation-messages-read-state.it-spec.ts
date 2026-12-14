/**
 * Reading a chat cancels its pending digest (notifications knowledge NTF-73; legacy 034 US5, US1-AS6, FR-018).
 * Windows, what can be observed and why: messaging.support.ts.
 *
 * The rule: a digest covers only what is still unread when it goes out. Reading everything first cancels it, reading
 * two of three chats leaves a digest that names only the third, and a message that comes after a digest was sent and
 * read starts a new cycle of its own.
 *
 * A chat is read with a Matrix read receipt and read marker (`POST /rooms/{id}/read_markers`); each read is checked
 * at once on the room's unread count, so a read that did not register fails there and not five minutes later.
 *
 * All on the direct e-mail track. The first two cases are started together and share one quiet period; the third
 * builds on the digest of the second and waits one more — about 11 minutes for the file. The push half of the first
 * case is not asserted: a push cannot be observed.
 */
import { mailText } from '../notification.helpers';
import { mark, named, type Mark, type Named } from '../_support/observed';
import { chatLink, chatMailed, chatMails, digestWaitMs, directChat, EARLY_MARGIN_MS, mailMe, reads, say, unreadIn, windows, type Windows } from './messaging.support';

let w: Windows;
let waitMs = 0;

/** Case 1: one sender writes to a reader, who reads at once, and then to a control, who does not. */
let sender: Named;
let reader: Named;
let control: Named;
let readerSince: Mark;

/** Cases 2 and 3: three people write to one person, who reads the chats of the first two. */
let one: Named;
let two: Named;
let three: Named;
let partial: Named;
let partialSince: Mark;
let roomThree = '';
let lastOfThree = '';

beforeAll(async () => {
  [sender, reader, control, one, two, three, partial] = await Promise.all(['Rsender', 'Reader', 'Rcontrol', 'Peerone', 'Peertwo', 'Peerthree', 'Partial'].map(named));
  await mailMe(reader, control, partial);
  w = await windows();
  waitMs = digestWaitMs(w.direct.email);
  const [readerRoom, controlRoom, roomOne, roomTwo] = [await directChat(sender, reader), await directChat(sender, control), await directChat(one, partial), await directChat(two, partial)];
  roomThree = await directChat(three, partial);

  partialSince = mark();
  const saidOne = await say(one, roomOne, 1);
  const saidTwo = await say(two, roomTwo, 2);
  lastOfThree = (await say(three, roomThree, 3)).last;
  await reads(partial, roomOne, saidOne.last);
  await reads(partial, roomTwo, saidTwo.last);

  // The reader's message first, the control's after: when the control's digest is there, the reader's was due.
  readerSince = mark();
  const said = await say(sender, readerRoom);
  await reads(reader, readerRoom, said.last);
  await say(sender, controlRoom);
});

describe('Conversation-message notifications — read state cancels the digest (US5)', () => {
  describe('US1-AS6 / SC-008: reading before the timer fires cancels every channel', () => {
    // The push half ("zero push publishes") is not asserted: a push cannot be observed (messaging.support.ts). The
    // control is a second recipient of the same sender, written to a moment later, who does not read.
    test('send, read before the quiet period elapses, then zero emails AND zero push publishes', async () => {
      const told = await chatMailed(control, readerSince, 1, waitMs);
      expect(told.map(m => m.subject)).toEqual([`${sender.displayName} sent you a message`]);

      expect((await chatMails(reader, readerSince)).map(m => m.subject)).toEqual([]);
    }, 480_000);
  });

  describe('US5-AS4: reading two of three conversations leaves a digest naming only the third', () => {
    test('the digest names only the unread conversation, with its count', async () => {
      const mails = await chatMailed(partial, partialSince, 1, waitMs);

      expect(mails.map(m => m.subject)).toEqual([`${three.displayName} sent you 3 messages`]);
      const text = mailText(mails[0]);
      // The old platform's row, `<b><name></b> — <count>` (wording and source: conversation-messages-digest.it-spec.ts).
      expect(text).toContain(`${three.displayName} — 3`);
      expect(text).not.toContain(one.displayName);
      expect(text).not.toContain(two.displayName);
      const chatLinks = mails[0].links.filter(l => l.includes('/?chat='));
      expect(chatLinks, JSON.stringify(mails[0].links)).not.toHaveLength(0);
      expect(chatLinks.every(l => l.includes(chatLink(roomThree))), JSON.stringify(mails[0].links)).toBe(true);
    }, 480_000);
  });

  describe('US5-AS3: reading AFTER a digest was dispatched starts a fresh cycle', () => {
    // Builds on the digest of the case above (three unread, mailed). The person then reads that chat and gets one
    // more message: the new digest must count that one message only — "sent you a message", not four — and must not
    // come before a quiet period of its own. One more quiet period, about 5 minutes.
    test('a message after the read receipt advances produces a NEW digest', async () => {
      await chatMailed(partial, partialSince, 1, waitMs);
      await reads(partial, roomThree, lastOfThree);
      const again = mark();
      const said = await say(three, roomThree);
      expect(await unreadIn(partial, roomThree)).toBe(1);

      const mails = await chatMailed(partial, again, 1, waitMs);

      expect(mails.map(m => m.subject)).toEqual([`${three.displayName} sent you a message`]);
      expect(mails[0].receivedMs - said.sentMs, 'the new digest came before a quiet period of its own').toBeGreaterThanOrEqual(w.direct.email.quiet * 1_000 - EARLY_MARGIN_MS);
      expect(await chatMails(partial, partialSince)).toHaveLength(2);
      // One more quiet period has passed since the first case: the reader still has no mail, the control still one.
      expect((await chatMails(reader, readerSince)).map(m => m.subject)).toEqual([]);
      expect(await chatMails(control, readerSince)).toHaveLength(1);
    }, 480_000);
  });
});
