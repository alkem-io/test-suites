import {
  listMails,
  matrixUserId,
  personaEmail,
  readNotifications,
  TestUser,
  type GraphqlActor,
  type Mail,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { clientFor } from '@functional-api/communications/conversations/conversation.request.params';
import { updateNotificationPrefs } from '@functional-api/push-notifications/push-notifications.request.params';

/**
 * Notification observation on Phoenix.
 *
 * Core resolves a notification from an outbox fact and delivers it per channel: an in-app row (`notifications`,
 * field `type` = the purpose, `payload.refs` naming actors/spaces/posts/rooms/messages), an e-mail (Swarmail), a push
 * (to the user's registered push endpoint — not observable from the harness: there is no RabbitMQ queue).
 * The legacy NotificationEvent / user-settings rows map to purposes (`config.notificationKinds`); a user's choices
 * are one JSON setting `notification_prefs` (purpose → {email, inapp, push}).
 *
 * Producers that exist (phoenix internal/kind/notification_*.go): mention, comment_reply, space_communication_updates,
 * user_conversation_message_direct|group (digested), message_received, organization_message(_sender),
 * platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created, and the fixed
 * e-mail invitation to an address. Every other purpose listed in `config.notificationKinds` has no producer yet —
 * a spec about one is skipped with `PHOENIX GAP:` naming this list.
 *
 * Mail is always read per recipient since a mark taken before the action (`markMailbox()`); the inbox is never wiped.
 * Non-digested kinds have a debounce of 0 (config.notificationKinds.debounce), so a short settle proves a negative.
 */

/** No-producer evidence quoted by the GAP skips. */
export const NO_PRODUCER =
  'core registers notification handlers only for mention, comment_reply, space_communication_updates, ' +
  'user_conversation_message_direct|group, message_received, organization_message(_sender), ' +
  'platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the ' +
  'e-mail-address invitation (phoenix internal/kind/notification_*.go, 2026-12-03)';

/** Long enough for a debounce-0 notification to be delivered on the local stack (observed < 3 s). */
export const SETTLE_MS = 8_000;

export const settle = (ms = SETTLE_MS) => new Promise(resolve => setTimeout(resolve, ms));

/** A persona, a throwaway account, or a plain e-mail address (someone not on the platform). */
export type Recipient = TestUser | TestUserAccount | string;
const isAccount = (r: Recipient): r is TestUserAccount => typeof r === 'object';
export const emailOf = (r: Recipient) => (isAccount(r) ? r.email : r.includes('@') ? r : personaEmail(r as TestUser));
export const actorOf = (r: Recipient): GraphqlActor => (isAccount(r) ? { session: r.session } : (r as TestUser));

/** Mails to one recipient since `since` (optionally whose subject contains `subject`), newest first. */
export const mailsTo = async (r: Recipient, since: number, subject?: string): Promise<Mail[]> =>
  (await listMails({ to: emailOf(r), since }, 250)).filter(m => !subject || m.subject.includes(subject));

/** Polls until `r` has at least `count` matching mails (or the timeout passes); returns what is there. */
export const waitForMailsTo = async (r: Recipient, since: number, subject: string, count = 1, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  let mails = await mailsTo(r, since, subject);
  while (mails.length < count && Date.now() < deadline) {
    await settle(500);
    mails = await mailsTo(r, since, subject);
  }
  return mails;
};

/** The plain text of a mail (its HTML with tags removed). */
export const mailText = (m: Mail) =>
  (m.text ?? m.html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export type InAppRow = {
  id: string;
  type: string;
  category: string;
  payload: { refs?: Record<string, string[]> } | null;
  createdAt: string;
};

/**
 * The in-app rows of `r` created at or after `sinceIso`, optionally of one purpose.
 *
 * The two moments are compared as times, to the millisecond, never as text: the server stamps a row to the
 * microsecond and the mark has milliseconds, so as text a row written in the very millisecond of the mark sorts
 * BEFORE it ("…10.459772Z" < "…10.459Z") and is lost for good. Seen 2026-12-08 on a local stack: the decline was
 * stamped 14:33:10.459772, the mark was 14:33:10.459, both rows were stored and the 30 s wait still read none.
 * "At or after" is safe because a row of an earlier event is waited for before the mark is taken, and a row only
 * becomes readable some hundreds of milliseconds after its stamp, so it cannot carry the mark's millisecond.
 */
export const inAppRows = async (r: Recipient, sinceIso: string, type?: string): Promise<InAppRow[]> => {
  const res = await readNotifications(actorOf(r));
  if (res.error) throw new Error(`read notifications: ${JSON.stringify(res.error)}`);
  const since = Date.parse(sinceIso);
  return (res.data.notifications.edges.map(e => e.node) as InAppRow[]).filter(
    n => Date.parse(n.createdAt) >= since && (!type || n.type === type)
  );
};

/** Rows whose refs name `id` (under any ref kind). */
export const naming = (id: string) => (row: InAppRow) =>
  Object.values(row.payload?.refs ?? {}).some(ids => ids.includes(id));

/** Sets channels of purposes for a throwaway user (a self-write; never call it for a shared persona). */
export const setPrefs = (user: TestUserAccount, changes: Record<string, Partial<Record<'email' | 'inapp' | 'push', boolean>>>) =>
  updateNotificationPrefs(user.id, changes as never, { session: user.session });

/** Posts a comment in a Matrix room mentioning `mentioned` (actor ids); returns its event id. */
export const sendMention = async (author: GraphqlActor, roomId: string, mentioned: string[], text = 'hello') => {
  const ids = await Promise.all(mentioned.map(id => matrixUserId(id)));
  const res = await clientFor(author).sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.text',
    body: `${text} ${ids.join(' ')}`,
    'm.mentions': { user_ids: ids },
  });
  return res;
};

/** A message event id in the Matrix form (`$<uuid>`) → the uuid that in-app refs carry. */
export const messageUuid = (eventId: string) => eventId.replace(/^\$/, '').split(':')[0];
