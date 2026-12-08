/**
 * Observing what a notification event produced, for the specs that prove "who is told".
 *
 * Two channels can be read from the harness (push cannot: there is no queue to read, see notification.helpers.ts):
 *  - the in-app row — written within a second or two of the event; read through `notifications` as the recipient.
 *    Every row names what it is about in `payload.refs` (the space or organisation, the people, the request), so a
 *    row is matched on the purpose AND on the subject of this very case, never on "any row since".
 *  - the e-mail — sent by one worker for the whole stack, so it can arrive long after the in-app row when other
 *    suites are mailing. E-mail is therefore asserted in a case of its own, waited for with a poll.
 *
 * A negative ("X is not told") is only read after the positive of the same event has been seen: both are resolved
 * from the one event, so once the row or mail of the recipient who must be told is there, the others' would be too.
 *
 * People are throwaway users with a run-unique name, so a subject that carries the name cannot match another run.
 */
import { listMails, registerTestUser, UniqueIDGenerator, type Mail } from '@alkemio/tests-lib';
import { type Person } from '../../_support/platform-users';
import { emailOf, inAppRows, naming, type InAppRow, type Recipient } from '../notification.helpers';

export type Named = Person & { displayName: string; firstName: string };

/** A registered user called "<first> <run-unique last name>". */
export const named = async (first: string): Promise<Named> => {
  const last = `N${UniqueIDGenerator.getID()}`.replace(/[^a-z0-9]/gi, '');
  const user = await registerTestUser({ prefix: `ntf-${first.toLowerCase()}`, name: { first, last } });
  return { ...user, actor: { session: user.session }, displayName: `${first} ${last}`, firstName: first };
};

/**
 * The moment before an action. In-app rows are compared with the exact moment (the server and the suite share a
 * clock); mail with a second of margin, as the mail sink stamps on receipt. When an earlier step of the same case
 * writes rows of the same purpose for the same people, wait for those rows BEFORE taking the mark — a row is written
 * up to a second or two after its event, and one that lands after the mark would be counted as the new event's.
 */
export type Mark = { ms: number; iso: string };
export const mark = (): Mark => {
  const now = Date.now();
  return { ms: now - 1_000, iso: new Date(now).toISOString() };
};

const IN_APP_WAIT_MS = 30_000;
/** How long an e-mail may take. Raise NOTIFICATION_MAIL_WAIT_MS when the stack's mail worker is behind. */
export const MAIL_WAIT_MS = Number(process.env.NOTIFICATION_MAIL_WAIT_MS ?? 90_000);

/**
 * Polls `read` until it gives `wanted` (then returns) or the time is up (then fails with the last value read).
 * `vi.waitFor` rather than `expect.poll`, which may not be called from a `beforeAll`.
 */
export const eventually = (read: () => Promise<number>, wanted: number, timeout: number, interval: number) =>
  vi.waitFor(async () => expect(await read()).toBe(wanted), { timeout, interval });

/** The in-app rows of `who` of one purpose, since the mark, that name every id in `about`. */
export const rowsAbout = async (who: Recipient, since: Mark, purpose: string, ...about: string[]): Promise<InAppRow[]> =>
  (await inAppRows(who, since.iso, purpose)).filter(row => about.every(id => naming(id)(row)));

/** Waits until `who` has exactly `count` such rows and returns them. */
export const toldInApp = async (who: Recipient, since: Mark, purpose: string, about: string[], count = 1): Promise<InAppRow[]> => {
  await eventually(async () => (await rowsAbout(who, since, purpose, ...about)).length, count, IN_APP_WAIT_MS, 500);
  return rowsAbout(who, since, purpose, ...about);
};

/**
 * Mails to `who` since the mark whose subject contains every fragment. The first fragment is given to the mail sink as
 * its subject filter, so a recipient who is being mailed by the whole stack (a platform role holder) is not cut off at
 * the sink's page size.
 */
export const mailsLike = async (who: Recipient, since: Mark, ...fragments: string[]): Promise<Mail[]> =>
  (await listMails({ to: emailOf(who), subject: fragments[0], since: since.ms }, 250)).filter(m => fragments.every(f => m.subject.includes(f)));

/** Mails to `who` since the mark whose subject is exactly `subject`. */
export const mailsWith = async (who: Recipient, since: Mark, subject: string): Promise<Mail[]> =>
  (await mailsLike(who, since, subject)).filter(m => m.subject === subject);

/** Waits until `who` has exactly `count` mails with that subject and returns them. */
export const toldByMail = async (who: Recipient, since: Mark, subject: string, count = 1): Promise<Mail[]> => {
  await eventually(async () => (await mailsWith(who, since, subject)).length, count, MAIL_WAIT_MS, 2_000);
  return mailsWith(who, since, subject);
};

/** Waits until `who` has exactly `count` mails whose subject contains every fragment. */
export const toldByMailLike = async (who: Recipient, since: Mark, fragments: string[], count = 1): Promise<Mail[]> => {
  await eventually(async () => (await mailsLike(who, since, ...fragments)).length, count, MAIL_WAIT_MS, 2_000);
  return mailsLike(who, since, ...fragments);
};

/** Every mail with exactly this subject since the mark, whoever it went to. */
export const mailsBySubject = async (subject: string, since: Mark): Promise<Mail[]> =>
  (await listMails({ subject, since: since.ms }, 250)).filter(m => m.subject === subject);
