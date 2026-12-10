import { testConfig } from '../config/config';

/**
 * The mail sink of a Phoenix stack is Swarmail (Kratos's courier and core's notifications both send to it).
 * Its API (`GET {MAIL_API_URL}/openapi.json`) filters server-side by recipient, sender, subject and time, and
 * can long-poll (`await`) until N messages match — so the harness never pages through the whole store, never
 * sleeps, and never wipes the shared inbox.
 *
 * Read mail by recipient, after a mark: take `markMailbox()` before the action, then wait with `since` set to it.
 */
export type Mail = {
  id: string;
  subject: string;
  from: string;
  /** Header recipients. */
  to: string[];
  /** Envelope recipients. */
  recipients: string[];
  receivedMs: number;
  html: string | null;
  text: string | null;
  /** Every link Swarmail extracted from the body. */
  links: string[];
  /** One-time codes Swarmail extracted from the body. */
  codes: string[];
};

export type MailFilter = {
  /** Exact recipient (Swarmail matches substrings; the lib re-checks the address exactly). */
  to?: string;
  from?: string;
  /** Case-insensitive substring of the subject (Swarmail semantics). */
  subject?: string;
  /** Only mail received at or after this epoch-ms mark (`markMailbox()`). */
  since?: number;
};

type RawMail = {
  id: string;
  subject: string | null;
  from: { address: string } | null;
  to: { address: string }[] | null;
  recipients: string[] | null;
  received_ms: number;
  html: string | null;
  text: string | null;
  links: string[] | null;
  codes: string[] | null;
};

const toMail = (raw: RawMail): Mail => ({
  id: raw.id,
  subject: raw.subject ?? '',
  from: raw.from?.address ?? '',
  to: (raw.to ?? []).map(t => t.address),
  recipients: raw.recipients ?? [],
  receivedMs: raw.received_ms,
  html: raw.html,
  text: raw.text,
  links: raw.links ?? [],
  codes: raw.codes ?? [],
});

const inboxUrl = (path: string, params: Record<string, string | number | undefined>) => {
  const url = new URL(`${testConfig.mailApiUrl}/api/v1/inboxes/${encodeURIComponent(testConfig.mailInbox)}/${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  return url.toString();
};

const filterParams = (filter: MailFilter) => ({
  to: filter.to,
  from: filter.from,
  subject: filter.subject,
  since_ms: filter.since,
});

/**
 * The mark to read "mail from now on" against: just after the newest mail Swarmail holds (its own clock), or the
 * local clock when the inbox is empty or newer. Never earlier than the newest stored mail, so an older mail can
 * never satisfy a wait that starts after the mark.
 */
export const markMailbox = async (): Promise<number> => {
  const response = await fetch(inboxUrl('messages', { limit: 1 }));
  const newest = response.ok ? ((await response.json()) as { emails: RawMail[] }).emails[0]?.received_ms : undefined;
  return Math.max(Date.now() - 250, (newest ?? 0) + 1);
};

/** Matching mail, newest first (at most 250). */
export const listMails = async (filter: MailFilter = {}, limit = 100): Promise<Mail[]> => {
  const response = await fetch(inboxUrl('messages', { ...filterParams(filter), limit: filter.to ? 250 : limit }));
  if (!response.ok) throw new Error(`Swarmail list failed: ${response.status} ${await response.text()}`);
  const body = (await response.json()) as { emails: RawMail[] };
  const mails = body.emails.map(toMail);
  return (filter.to ? mails.filter(m => mailIsAddressedTo(m, filter.to as string)) : mails).slice(0, limit);
};

/** Matching mail count (recipient matched exactly). */
export const countMails = async (filter: MailFilter = {}): Promise<number> => {
  if (filter.to) return (await listMails(filter, 250)).length;
  const response = await fetch(inboxUrl('count', filterParams(filter)));
  if (!response.ok) throw new Error(`Swarmail count failed: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { count: number }).count;
};

/**
 * Waits until `count` mails match (Swarmail's push-based long poll) and returns them, newest first.
 * Throws when they do not arrive within `timeoutMs` (at most 60 s per Swarmail request; longer waits loop).
 */
export const waitForMails = async (
  filter: MailFilter,
  options: { count?: number; timeoutMs?: number } = {},
): Promise<Mail[]> => {
  const count = options.count ?? 1;
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  // Swarmail's `to` is a substring match (`space.admin@…` also matches `subspace.admin@…`): wait for one more
  // server-side match each round until enough of them are addressed exactly to the recipient.
  let serverCount = count;
  for (;;) {
    const remaining = Math.max(1, Math.min(60_000, deadline - Date.now()));
    const response = await fetch(
      inboxUrl('await', { ...filterParams(filter), count: serverCount, timeout_ms: remaining, limit: 250 }),
    );
    if (response.ok) {
      const mails = ((await response.json()) as { emails: RawMail[] }).emails.map(toMail);
      const exact = filter.to ? mails.filter(m => mailIsAddressedTo(m, filter.to as string)) : mails;
      if (exact.length >= count) return exact;
      serverCount = mails.length + (count - exact.length);
      if (serverCount > 250) throw new Error(`Swarmail: too many near-matches for ${filter.to}; narrow the filter with since/subject`);
      continue;
    }
    if (response.status !== 408 || Date.now() >= deadline) {
      const body = await response.text();
      throw new Error(
        `Swarmail: ${count} mail(s) matching ${JSON.stringify(filter)} did not arrive (${response.status}): ${body.slice(0, 300)}`,
      );
    }
  }
};

/** The newest matching mail, waited for. */
export const waitForMail = async (filter: MailFilter, timeoutMs?: number): Promise<Mail> =>
  (await waitForMails(filter, { count: 1, timeoutMs }))[0];

/**
 * Asserts that no matching mail arrives within `settleMs` — wait out the product's own window before
 * calling a negative "none was sent" proven.
 */
export const expectNoMail = async (filter: MailFilter, settleMs: number): Promise<void> => {
  let mails: Mail[];
  try {
    mails = await waitForMails(filter, { count: 1, timeoutMs: settleMs });
  } catch (e) {
    if (String(e).includes('did not arrive (408)')) return;
    throw e;
  }
  throw new Error(`expected no mail matching ${JSON.stringify(filter)}, got: ${mails.map(m => m.subject).join(' | ')}`);
};

export const mailIsAddressedTo = (mail: Mail, email: string): boolean => {
  const address = email.toLowerCase();
  return [...mail.to, ...mail.recipients].some(a => a.toLowerCase() === address);
};

/** The first link of a mail that contains `fragment`. */
export const linkIn = (mail: Mail, fragment: string | RegExp): string | undefined =>
  mail.links.find(l => (typeof fragment === 'string' ? l.includes(fragment) : fragment.test(l)));

/**
 * Waits for the first mail to `email` (after `since`) that carries a link containing `fragment`. Other mail to the
 * same address (core's "Registration successful" arrives asynchronously) is skipped, not mistaken for it.
 */
export const waitForLink = async (
  email: string,
  fragment: string,
  options: { since?: number; timeoutMs?: number } = {},
): Promise<string> => {
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  for (let count = 1; count <= 50; count++) {
    const mails = await waitForMails({ to: email, since: options.since }, { count, timeoutMs: Math.max(1, deadline - Date.now()) });
    const link = mails.map(m => linkIn(m, fragment)).find(Boolean);
    if (link) return link;
  }
  throw new Error(`no mail to ${email} with a link containing ${fragment}`);
};

/**
 * How long a set-up step waits for a Kratos mail. Measured on a full platform-roles run (10 December 2026): with
 * every role file registering users at once, a verification mail reached Swarmail up to 41 s after Kratos queued
 * it, because Swarmail was saturated; the 30 s default failed 25 to 50 set-up steps per run. This is a set-up wait,
 * not an assertion on delivery time.
 */
const IDENTITY_MAIL_TIMEOUT_MS = 120_000;

/** The Kratos verification link mailed to `email`. */
export const waitForVerificationLink = (email: string, since?: number): Promise<string> =>
  waitForLink(email, '/self-service/verification', { since, timeoutMs: IDENTITY_MAIL_TIMEOUT_MS });

/** The Kratos recovery link mailed to `email`. */
export const waitForRecoveryLink = (email: string, since?: number): Promise<string> =>
  waitForLink(email, '/self-service/recovery', { since, timeoutMs: IDENTITY_MAIL_TIMEOUT_MS });
