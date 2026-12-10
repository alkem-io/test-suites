/**
 * Shared set-up and observation for the conversation-message notification specs (034; notifications knowledge
 * NTF-70 … NTF-76).
 *
 * On Phoenix a chat message is never notified on arrival. Each recipient has one pending digest per purpose
 * (`user_conversation_message_direct` / `_group`) and per channel (e-mail, push); it goes out at
 * min(last message + quiet, first message not yet notified + max) and reports what is still unread at that moment,
 * over all the recipient's chats of that kind. The windows are the purpose's registry values, read here from
 * `config.notificationKinds`; in the seed (server-go migrations/0001_initial.up.sql, 2026-12-10, develop 8483734):
 *
 *   direct   e-mail quiet 300 s / max 1800 s    push quiet 5 s / max 60 s
 *   group    e-mail quiet 1200 s / max 3600 s   push quiet 5 s / max 120 s
 *
 * A spec cannot shorten them. A case on the direct e-mail track therefore lasts one quiet period (about 5 minutes) and
 * polls for the mail; a case that needs the group e-mail track (20 minutes), two cycles or the max delay is written in
 * full and skipped with `PHOENIX GAP:`.
 *
 * What can be read: the e-mail (subject, text, links, the moment the mail sink received it). What cannot: the push —
 * core posts web-push itself to the endpoint of the subscription, which must be an `https` address
 * (internal/app/notification_device.go) with a certificate the server's default HTTP client trusts
 * (cmd/core/notification_transports.go); a listener on the local machine cannot be that, there is no queue and no
 * count of pushes sent, and the two purposes have no in-app channel.
 *
 * People are throwaway users with run-unique names (`named`), each recipient used by one scenario only: a digest sums
 * every unread chat of its recipient, so a recipient shared by two scenarios would mix them.
 */
import { execute, listMails, unwrap, uuidOf, type Mail } from '@alkemio/tests-lib';
import { clientFor, createConversation, sendMessageToConversation } from '@functional-api/communications/conversations/conversation.request.params';
import { emailOf, setPrefs, type Recipient } from '../notification.helpers';
import { eventually, type Mark, type Named } from '../_support/observed';

export const DIRECT = 'user_conversation_message_direct';
export const GROUP = 'user_conversation_message_group';

export type Window = { quiet: number; max: number };
export type Windows = Record<'direct' | 'group', { email: Window; push: Window }>;
type KindWindows = { type: string; email: Window; push: Window };

/** The digest windows of the two purposes, in seconds, as the registry gives them. */
export const windows = async (): Promise<Windows> => {
  const kinds = unwrap(
    await execute<{ config: { notificationKinds: KindWindows[] } }>(
      'query MessagingWindows { config { notificationKinds { type email: debounce(channel: "email") { quiet max } push: debounce(channel: "push") { quiet max } } } }',
      {},
      'anonymous'
    ),
    'notification kinds'
  ).config.notificationKinds;
  const of = (type: string) => {
    const kind = kinds.find(k => k.type === type);
    if (!kind) throw new Error(`no notification kind ${type}`);
    return { email: kind.email, push: kind.push };
  };
  return { direct: of(DIRECT), group: of(GROUP) };
};

/** How long after the last message a digest mail may take: the quiet period, the delivery worker and the mail sink. */
export const DELIVERY_SLACK_MS = 90_000;
export const digestWaitMs = (window: Window) => window.quiet * 1_000 + DELIVERY_SLACK_MS;
/**
 * A digest cannot be due before the quiet period has passed since the message was taken in, a moment after it was
 * sent; the suite, the server and the mail sink share one clock on a stack. The margin is for that moment only.
 */
export const EARLY_MARGIN_MS = 2_000;

/** Switches the e-mail channel of both chat purposes on for a throwaway user (it is off by default, NTF-71). */
export const mailMe = (...people: Named[]) => Promise.all(people.map(who => setPrefs(who, { [DIRECT]: { email: true }, [GROUP]: { email: true } })));

/** A direct chat between two people; returns the room id. */
export const directChat = async (from: Named, to: Named): Promise<string> => {
  const res = await createConversation(from.actor, [to.id]);
  if (res.status >= 400) throw new Error(`direct chat ${from.firstName} → ${to.firstName}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.room_id;
};

/** A named group chat of `owner` and `members`; returns the room id. */
export const groupChat = async (owner: Named, members: Named[], name: string): Promise<string> => {
  const res = await createConversation(
    owner.actor,
    members.map(m => m.id),
    { isDirect: false, name }
  );
  if (res.status >= 400) throw new Error(`group chat ${name}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.room_id;
};

/** `from` posts `count` messages in the room, one after the other; returns the event ids and when the last was sent. */
export const say = async (from: Named, roomId: string, count = 1, text = 'a message') => {
  const events: string[] = [];
  for (let n = 1; n <= count; n++) events.push(await sendMessageToConversation(from.actor, roomId, `${text} ${n}`));
  return { events, last: events[events.length - 1], sentMs: Date.now() };
};

/** `who` reads the room up to `eventId` (read receipt and read marker); fails unless the room then has no unread. */
export const reads = async (who: Named, roomId: string, eventId: string) => {
  const client = clientFor(who.actor);
  const res = await client.readMarker(roomId, eventId);
  if (res.status >= 400) throw new Error(`read ${roomId}: ${res.status} ${JSON.stringify(res.body)}`);
  expect(await unreadIn(who, roomId), `unread of ${who.firstName} after reading`).toBe(0);
};

/** The unread count of a room as `who` sees it in one sync. */
export const unreadIn = async (who: Named, roomId: string): Promise<number> =>
  (await clientFor(who.actor).sync()).rooms?.join?.[roomId]?.unread_notifications?.notification_count ?? 0;

/**
 * Every mail about chat messages to `who` since the mark, oldest first: any subject that speaks of a message or of
 * messages. Wider than the digest wordings on purpose, so that a digest worded otherwise is not overlooked by a
 * negative. A throwaway user gets no other mail with such a subject.
 */
export const chatMails = async (who: Recipient, since: Mark): Promise<Mail[]> =>
  (await listMails({ to: emailOf(who), since: since.ms }, 250)).filter(m => /\bmessages?\b/i.test(m.subject)).sort((a, b) => a.receivedMs - b.receivedMs);

/** Waits until `who` has exactly `count` chat mails since the mark and returns them. */
export const chatMailed = async (who: Recipient, since: Mark, count: number, timeoutMs: number): Promise<Mail[]> => {
  await eventually(async () => (await chatMails(who, since)).length, count, timeoutMs, 5_000);
  return chatMails(who, since);
};

/** The deep link of a chat as a digest carries it. */
export const chatLink = (roomId: string) => `/?chat=${uuidOf(roomId)}`;

/** Runs `make` once, however many cases ask for its result. */
export const once = <T>(make: () => Promise<T>) => {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
};
