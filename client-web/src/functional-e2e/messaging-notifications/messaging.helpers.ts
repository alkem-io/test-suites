import fs from 'fs';
import { expect, Page, Browser } from '@playwright/test';
import { listMails, markMailbox, matrixClient, registerTestUser, subscribePush, testConfig, UniqueIDGenerator, waitForMails, type Mail } from '@alkemio/tests-lib';
import { ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import { sessionActor } from '../helpers/lib-actor.helper';

/**
 * Shared fixtures for the 034-messaging-notifications acceptance walks (US1,
 * US2, US3). These used to be copy-pasted per suite, which is how the
 * settle-before-exact-count discipline below ended up applied to one copy and
 * not the other.
 *
 * Every suite here registers its personas INLINE through the real sign-up
 * flow rather than reusing the repo's session-based storage-state fixtures in
 * `.auth/`. That is deliberate and load-bearing, not an oversight: these
 * walks assert on notification SETTINGS DEFAULTS for a brand-new account
 * (US3-AS1) and on notification delivery to accounts whose read state and
 * digest tracks start empty. A persisted, reused session carries settings and
 * unread state from previous runs, which is exactly what would make a digest
 * assertion unreproducible.
 */

export const password = testConfig.password;
export const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

/**
 * Registration/setup steps wait on Kratos and the mail catcher, never on a
 * digest, so a fixed timeout is correct for them. Every step that waits on a
 * NOTIFICATION must derive its timeout from `digestWindow(...)` instead.
 */
export const SETUP_TIMEOUT_MS = 90_000;

export interface RegisteredUser {
  email: string;
  /** The accessible name Playwright's role locators will match on. */
  displayName: string;
}

/**
 * Registers + email-verifies a brand new user (lib `registerTestUser`: Kratos self-service registration and the
 * mailed verification link) and leaves `page`'s browser context signed in as them (the BFF session cookie planted
 * through `ensurePersonaState`), on the dashboard. The sign-up form itself is the authentication suite's subject.
 *
 * `firstName`/`lastName` MUST carry a run-unique component. Display names,
 * unlike emails, are otherwise identical across runs, and the people-picker
 * lookups in these walks locate a person by accessible name — against a
 * never-reset dev stack a fixed name resolves to a stale persona from an
 * earlier run (or trips Playwright's strict-mode violation).
 */
export async function registerAndVerifyUser(
  page: Page,
  emailLocalPart: string,
  firstName: string,
  lastName: string
): Promise<RegisteredUser> {
  const uniqueId = UniqueIDGenerator.getID();
  const userEmail = `test+${emailLocalPart}${uniqueId}@alkem.io`;
  await registerTestUser({ email: userEmail, name: { first: firstName, last: lastName }, password });
  await signIn(page, userEmail);
  return { email: userEmail, displayName: `${firstName} ${lastName}` };
}

/** Signs `page`'s context in as `email` (BFF session cookie + cookie consent) and opens the dashboard. */
export async function signIn(page: Page, email: string): Promise<void> {
  const browser = page.context().browser() as Browser;
  const statePath = await ensurePersonaState(browser, email, password);
  const state = JSON.parse(await fs.promises.readFile(statePath, 'utf8')) as {
    cookies: Parameters<ReturnType<Page['context']>['addCookies']>[0];
  };
  await page.context().addCookies(state.cookies);
  await page.goto(`${baseUrl}/home`);
}

/**
 * Registers a synthetic (fake) push subscription for the CURRENTLY logged-in
 * user via an authenticated same-origin GraphQL call — the push ADAPTER
 * no-ops for a recipient with zero active subscriptions (Operator Ruling
 * 3c / test-suites precondition pattern), so this is required before any
 * push-emit assertion can observe a publish for that recipient. Mirrors
 * test-suites/server-api's generateFakePushSubscription +
 * subscribeToPushNotifications helpers.
 */
export async function subscribeToPush(page: Page, label: string) {
  const uniqueId = `${label}-${Date.now()}`;
  const result = await subscribePush(
    {
      transport: 'webpush',
      endpoint: `https://fcm.googleapis.com/fcm/send/${uniqueId}`,
      keys: {
        p256dh: `BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8p8REfXPQ-${uniqueId}`,
        auth: `tBHItJI5svbpC7htN-${uniqueId.slice(0, 8)}`,
      },
    },
    await sessionActor(page)
  );
  if (result.error || !result.data?.subscribePush?.id) {
    throw new Error(
      `subscribePush returned no subscription for "${label}" — the push adapter would no-op for this recipient: ` +
        JSON.stringify(result.error?.errors ?? result.data)
    );
  }
}

/**
 * Plain-text chat goes browser -> Synapse, so Send only works once the page's
 * Matrix client exists; before that the client refuses with "Send was not
 * confirmed". The client publishes its session right before its first sync,
 * so that sync answering is the observable "chat is ready" event. Armed before
 * each navigation (a reload builds a new client) and awaited by sendMessage.
 *
 * A page that is armed but never sends (US2-AS3 opens D's panel only to read
 * it) closes with the wait still pending, which rejects it. Unobserved, that
 * rejection is an unhandled one and Playwright fails whichever test is running.
 * The no-op handler only marks it observed: `sendMessage` awaits the same
 * promise and still fails on a timeout or a closed page.
 */
const matrixReady = new WeakMap<Page, Promise<unknown>>();
const MATRIX_READY_TIMEOUT_MS = 60_000;
export function armMatrixReady(page: Page) {
  const ready = page.waitForResponse(
    r => r.url().includes('/_matrix/client/v3/sync') && r.ok(),
    { timeout: MATRIX_READY_TIMEOUT_MS }
  );
  ready.catch(() => {});
  matrixReady.set(page, ready);
}

export async function openChatPanel(page: Page) {
  armMatrixReady(page);
  await page.goto(`${baseUrl}/home`);
  await page.getByRole('button', { name: 'Open chat' }).click();
}

export async function openConversationByName(page: Page, name: string) {
  await openChatPanel(page);
  await page.getByRole('button', { name }).first().click();
}

export async function sendMessage(page: Page, text: string) {
  if (!matrixReady.has(page)) armMatrixReady(page);
  await matrixReady.get(page);
  // The chat composer has its own placeholder since client-web#10838 (was the comment box's "Add a comment...").
  const messageBox = page.getByRole('textbox', { name: 'Write a message…' });
  await messageBox.fill(text);
  await messageBox.press('Enter');
  await expect(page.getByText(text)).toBeVisible();
}

export async function newContextPage(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page };
}

/**
 * The mailboxes of a walk's own personas, marked at one instant. The mail sink
 * (Swarmail) is shared with every other suite on the stack, so these walks
 * never prune it and never count the whole inbox: every claim is "what arrived
 * for THIS persona since the mark" (lib `markMailbox` + `listMails({ to, since })`),
 * which also keeps each persona's own verification mail out of the count.
 *
 * Mark every persona the scenario makes a claim about — the intended recipient
 * AND everyone who must get nothing — immediately before the send.
 */
export type MailboxMark = { to: string; since: number };
export type Mailboxes = Record<string, MailboxMark>;
export type MailItem = Mail & { body: string };

const withBody = (mail: Mail): MailItem => ({ ...mail, body: mail.text ?? mail.html ?? '' });

export async function markMailboxes(addresses: Record<string, string>): Promise<Mailboxes> {
  const since = await markMailbox();
  return Object.fromEntries(Object.entries(addresses).map(([who, to]) => [who, { to, since }]));
}

/** New mail for every marked persona, read now. */
export async function newMailsOf(marks: Mailboxes): Promise<Record<string, MailItem[]>> {
  const entries = await Promise.all(
    Object.entries(marks).map(async ([who, mark]) => [who, (await listMails(mark, 250)).map(withBody)] as const)
  );
  return Object.fromEntries(entries);
}

/**
 * Waits until at least `atLeast` mails have arrived for `mark`'s recipient
 * since the mark, then — when `settleMs` is given — waits that much longer and
 * RE-READS before returning, so an "exactly N" caller also sees a late extra mail.
 */
export async function waitForNewMails(
  mark: MailboxMark,
  atLeast: number,
  { timeout, settleMs }: { timeout: number; settleMs?: number }
): Promise<MailItem[]> {
  const mails = await waitForMails(mark, { count: atLeast, timeoutMs: timeout });
  if (!settleMs) return mails.map(withBody);
   
  await new Promise(resolve => setTimeout(resolve, settleMs));
  return (await listMails(mark, 250)).map(withBody);
}

/**
 * Names of the conversations `email` can currently see, read through the
 * native Matrix C-S API core serves (one sync as that user). The browser is
 * not the oracle for "C no longer has the group": a UI read can only say what
 * the page last rendered. A failed sync throws (the lib's Matrix client
 * refuses non-2xx), so an error can never read as "no conversations".
 */
export async function conversationNamesOf(email: string): Promise<string[]> {
  const sync = await matrixClient({ email, password }).sync();
  return Object.values(sync.rooms?.join ?? {}).map(
    room =>
      ((room?.state?.events ?? []) as Array<{ type: string; content?: { name?: string } }>).find(
        event => event.type === 'm.room.name'
      )?.content?.name ?? ''
  );
}

// ─── digest windows (were in the legacy lib) ────────────────────────────────

/**
 * The legacy notifications service's MESSAGING_DIGEST_* debounce windows, moved here from the legacy
 * `@alkemio/tests-lib` (`utils/messaging-digest-windows.ts`) so the `@local-stack` walks still compile.
 * PHOENIX GAP (unverified on Phoenix): notifications are dispatched by core; whether it debounces message
 * notifications on these tracks and env vars is not established — the values are the legacy production defaults
 * unless the env overrides them.
 */
type DigestChannel = 'email' | 'push';
type DigestKind = 'direct' | 'group';
export type DigestWindow = {
  track: string;
  quietMs: number;
  maxDelayMs: number;
  quietGraceMs: number;
  maxDelayGraceMs: number;
  preFireProbeMs: number;
};
const DIGEST_DEFAULT_SECONDS: Record<string, [number, number]> = {
  'push:direct': [60, 300],
  'push:group': [300, 900],
  'email:direct': [300, 1800],
  'email:group': [1200, 3600],
};
const envSeconds = (name: string, fallback: number) => {
  const raw = process.env[name];
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};
export const digestWindow = (channel: DigestChannel, kind: DigestKind): DigestWindow => {
  const track = `${channel}:${kind}`;
  const prefix = `MESSAGING_DIGEST_${channel.toUpperCase()}_${kind.toUpperCase()}`;
  const [quietDefault, maxDefault] = DIGEST_DEFAULT_SECONDS[track];
  const quietMs = envSeconds(`${prefix}_QUIET_SECONDS`, quietDefault) * 1000;
  const maxDelayMs = envSeconds(`${prefix}_MAX_DELAY_SECONDS`, maxDefault) * 1000;
  const sweepMs = envSeconds('MESSAGING_DIGEST_SWEEP_INTERVAL_SECONDS', 10) * 1000;
  const settleMs = Math.max(5_000, sweepMs * 3);
  const quietGraceMs = quietMs + sweepMs + settleMs;
  return {
    track,
    quietMs,
    maxDelayMs,
    quietGraceMs,
    maxDelayGraceMs: Math.max(quietGraceMs, maxDelayMs + sweepMs + settleMs),
    preFireProbeMs: Math.max(0, quietMs - Math.min(1_000, Math.floor(quietMs / 4))),
  };
};
export const digestTestTimeoutMs = (
  windows: DigestWindow | DigestWindow[],
  { cycles = 2, baseMs = 60_000 }: { cycles?: number; baseMs?: number } = {}
): number => baseMs + cycles * [windows].flat().reduce((sum, w) => sum + w.maxDelayGraceMs, 0);

// ─── push publish counter ───────────────────────────────────────────────────

/**
 * PHOENIX GAP: the legacy walks counted publishes on the `alkemio-push-notifications` RabbitMQ queue through the
 * management API. Phoenix has no RabbitMQ — push is sent by core — and exposes no publish counter, so the push-emit
 * oracles cannot be read. Kept so the (skipped) walks compile.
 */
const PUSH_COUNTER_GAP =
  'PHOENIX GAP: no RabbitMQ push queue / publish counter on Phoenix (push is dispatched by core); push-emit oracles cannot be read';
export async function pushPublishedTotal(): Promise<number> {
  throw new Error(PUSH_COUNTER_GAP);
}
export async function settledPushDelta(
  _baseline: number,
  _atLeast: number,
  _options: { pollTimeoutMs: number; settleMs?: number }
): Promise<number> {
  throw new Error(PUSH_COUNTER_GAP);
}
export const PUSH_COUNTER_GAP_REASON = PUSH_COUNTER_GAP;
