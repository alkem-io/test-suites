import { registerTestUser, sendContactMessage, setSetting, UniqueIDGenerator, unwrap, type TestUserAccount } from '@alkemio/tests-lib';
import { inAppRows, mailsTo, setPrefs, settle } from '../notification.helpers';

/**
 * User-to-user contact messages: `sendContactMessage(actor: <recipient>, message)` → purpose `message_received` for
 * the recipient (mail "<sender> sent you a message!"). Phoenix differences:
 * - one recipient per call (legacy `sendMessageToUsers` took a list) — "to 2 users" is two calls;
 * - a user accepts contact only with the `email_contact` setting on (legacy `allowOtherUsersToContactViaEmail`; off by
 *   default — a contact to such a user is FORBIDDEN);
 * - "pref" is the recipient's `message_received.email` choice; the sender's own choice does not matter (no copy).
 * All users are throwaways (persona settings are never changed).
 */
const uniqueId = UniqueIDGenerator.getID();
let A: TestUserAccount;
let B: TestUserAccount;
let C: TestUserAccount;
const subject = () => `Sender ${uniqueId} sent you a message!`;
const receivePref = (u: TestUserAccount, email: boolean) => setPrefs(u, { message_received: { email } });
const send = async (to: TestUserAccount) =>
  unwrap(await sendContactMessage(to.id, 'Test message', { session: A.session }), `contact ${to.email}`);

beforeAll(async () => {
  A = await registerTestUser({ prefix: 'u2u-a', name: { first: 'Sender', last: uniqueId } });
  [B, C] = await Promise.all(['u2u-b', 'u2u-c'].map(prefix => registerTestUser({ prefix })));
  for (const u of [A, B, C]) {
    unwrap(await setSetting(u.id, 'core', 'email_contact', true, { session: u.session }), 'email_contact');
    await receivePref(u, true);
  }
});

describe('Notifications - user to user messages', () => {
  test("User 'A'(pref:true) send message to user 'B'(pref:true) - 2 messages are sent", async () => {
    const since = Date.now() - 1_000;
    const t0 = new Date(since).toISOString();
    await send(B);
    await settle();

    expect(await mailsTo(B, since, subject())).toHaveLength(1);
    expect(await mailsTo(A, since, 'sent you a message')).toEqual([]);
    expect(await inAppRows(B, t0, 'message_received')).toHaveLength(1);
  });

  test("User 'A'(pref:true) send message to 2 users: 'B' and 'C'(pref:true) - 2 messages are sent", async () => {
    const since = Date.now() - 1_000;
    await send(B);
    await send(C);
    await settle();

    expect(await mailsTo(B, since, subject())).toHaveLength(1);
    expect(await mailsTo(C, since, subject())).toHaveLength(1);
  });

  test("User 'A'(pref:true) send message to 2 users: 'B'(pref:true) and 'C'(pref:false) - 1 messages are sent", async () => {
    await receivePref(C, false);
    try {
      const since = Date.now() - 1_000;
      await send(B);
      await send(C);
      await settle();

      expect(await mailsTo(B, since, subject())).toHaveLength(1);
      expect(await mailsTo(C, since, subject())).toEqual([]);
    } finally {
      await receivePref(C, true);
    }
  });

  test("User 'A'(pref:true) send message to user 'B'(pref:false) - 1 messages are sent", async () => {
    await receivePref(B, false);
    try {
      const since = Date.now() - 1_000;
      await send(B);
      await settle();

      expect(await mailsTo(B, since, subject())).toEqual([]);
      expect(await mailsTo(A, since, 'sent you a message')).toEqual([]);
    } finally {
      await receivePref(B, true);
    }
  });

  test("User 'A'(pref:false) send message to user 'B'(pref:true) - 1 messages are sent", async () => {
    await receivePref(A, false);
    try {
      const since = Date.now() - 1_000;
      await send(B);
      await settle();

      expect(await mailsTo(B, since, subject())).toHaveLength(1);
    } finally {
      await receivePref(A, true);
    }
  });

  // Phoenix rule (FR-018): the contact gate is the recipient's `email_contact` consent.
  test('a user who has not opted in to contact cannot be messaged', async () => {
    const closed = await registerTestUser({ prefix: 'u2u-closed' });
    const res = await sendContactMessage(closed.id, 'Test message', { session: A.session });
    expect(res.error?.errors[0]?.code).toBe('FORBIDDEN');
  });
});
