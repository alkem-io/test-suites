// Shared helpers for the 033-chat-avatars acceptance walks (client-web#9949).
//
// ENVIRONMENT NOTES (verified 2026-08-07 against https://test-alkem.io):
//   - The chat popup is a plain `div[role="dialog"] aria-label="Chat"` — its
//     title is a <span>, NOT a heading. `getByRole('heading', {name: 'Chat'})`
//     never matches; always locate the panel by its dialog role.
//   - The "New message" recipient picker and the group-settings dialog are
//     Radix modals rendered OUTSIDE the panel. While one is open Radix marks
//     the rest of the page `aria-hidden`, so the panel locator stops matching.
//     Interactions with those dialogs are therefore scoped to `page`, not to
//     the panel.
//   - Phoenix: accounts are registered through the lib (`registerTestUser`:
//     Kratos self-service + Swarmail verification link) and signed in by
//     planting the BFF session cookie as storage state; chat is native Matrix
//     served by core (no Synapse).
//   - The 64×64 PNG fixture below is a thin wrapper around the shared,
//     parameterised `createPngFixture` in `@alkemio/tests-lib` (lifted out for
//     the 10178 space-banner suite, which needs non-square sizes). This keeps
//     the pre-existing `createPngFixture(variant)` call sites in this file
//     unchanged.

import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { createPngFixture as createSizedPngFixture, deleteIdentity, registerTestUser } from '@alkemio/tests-lib';
import { ensurePersonaState } from '../fixtures/authenticated-session.fixture';

import { acceptCookiesIfVisible } from '../helpers/cookies.helper';
export const BASE_URL = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
export const PASSWORD = process.env.AUTH_TEST_HARNESS_PASSWORD || 'ChatAvatars!Test2026';


// ─────────────────────── accounts and sessions ───────────────────────

/**
 * An account this suite created. Enough for a walk that only needs the person
 * to EXIST — to be findable in the people picker and to appear in a group's
 * avatar composite. No browser session is kept for these.
 */
export type TestAccount = {
  email: string;
  /** "First Last", exactly as the chat surfaces render it. */
  displayName: string;
  /** Alkemio user id, captured at creation so cleanup deletes by id, not by search. */
  id: string;
};

/** An account plus the signed-in browser session a walk drives. */
export type TestPerson = TestAccount & {
  context: BrowserContext;
  page: Page;
  /** URL slug for this user's own settings pages (read from the app, not derived). */
  slug: string;
};

export type PersonSpec = { email: string; firstName: string; lastName: string };

/**
 * Answers the cookie banner, waiting for it to appear the first time.
 *
 * `locator.isVisible({ timeout })` does NOT wait — the option is inert, so the
 * old form was an immediate check that silently no-ops if the SPA has not
 * rendered the banner yet, leaving it to intercept a later click. This waits
 * explicitly, but only while the consent cookie is absent, so contexts that
 * already answered pay nothing.
 */
export async function acceptCookiesIfPresent(page: Page): Promise<void> {
  await acceptCookiesIfVisible(page);
}

/**
 * Every account is a disposable Phoenix user: Kratos self-service registration + mailed verification through the lib
 * (`registerTestUser`), signed in by planting the BFF session cookie as the context's storage state
 * (`ensurePersonaState`) — no sign-up or login form; the authentication suite covers those.
 */
async function createAccount(spec: PersonSpec): Promise<TestAccount & { identityId: string }> {
  const created = await registerTestUser({
    email: spec.email,
    name: { first: spec.firstName, last: spec.lastName },
    password: PASSWORD,
  });
  const account = {
    email: spec.email,
    displayName: `${spec.firstName} ${spec.lastName}`,
    id: created.id,
    identityId: created.identityId,
  };
  createdAccounts.push(account);
  return account;
}

/**
 * Waits until the signed-in page's chat session is up: the first successful Matrix sync, which is when it can send
 * and receive messages.
 */
async function waitForChatSession(page: Page, email: string): Promise<void> {
  let synced = false;
  const onResponse = (response: Response) => {
    if (response.ok() && /\/_matrix\/client\/v3\/sync/.test(response.url())) synced = true;
  };
  page.on('response', onResponse);
  try {
    await page.goto(`${BASE_URL}/home`);
    await acceptCookiesIfPresent(page);
    await expect
      .poll(() => synced, { message: `no successful Matrix sync for ${email}`, timeout: 90000 })
      .toBe(true);
  } finally {
    page.off('response', onResponse);
  }
}

/** Reads the signed-in user's URL slug from the dashboard's "My Account" link. */
async function readSettingsSlug(page: Page): Promise<string> {
  const accountLink = page.getByRole('link', { name: 'My Account' });
  await expect(accountLink).toBeVisible({ timeout: 30000 });
  const href = (await accountLink.getAttribute('href')) ?? '';
  const slug = href.match(/\/user\/([^/]+)\//)?.[1];
  expect(slug, `could not read the settings slug from "My Account" href: ${href}`).toBeTruthy();
  return slug as string;
}

/**
 * Everything this file creates is recorded the moment it exists, so teardown does not depend on what the caller
 * managed to receive.
 */
const createdAccounts: Array<TestAccount & { identityId: string }> = [];
const openContexts = new Set<BrowserContext>();

async function closeTracked(context: BrowserContext): Promise<void> {
  openContexts.delete(context);
  await context.close().catch(() => undefined);
}

/** Creates a verified account without a browser session (people who only need to exist in the picker). */
export async function registerAccount(_browser: Browser, spec: PersonSpec): Promise<TestAccount> {
  const { identityId: _identityId, ...account } = await createAccount(spec);
  return account;
}

/** Creates a verified account and keeps it signed in, for a walk that drives it. */
export async function registerAndSignIn(browser: Browser, spec: PersonSpec): Promise<TestPerson> {
  const { identityId: _identityId, ...account } = await createAccount(spec);
  const context = await browser.newContext({
    storageState: await ensurePersonaState(browser, spec.email, PASSWORD),
    locale: 'en-US',
  });
  openContexts.add(context);
  try {
    const page = await context.newPage();
    await waitForChatSession(page, spec.email);
    return { ...account, context, page, slug: await readSettingsSlug(page) };
  } catch (error) {
    await closeTracked(context);
    throw error;
  }
}

/** Creates accounts concurrently. */
export async function registerAccounts(browser: Browser, specs: PersonSpec[]): Promise<TestAccount[]> {
  return Promise.all(specs.map(spec => registerAccount(browser, spec)));
}

/** Creates accounts concurrently and signs each one in. */
export async function registerAndSignInAll(browser: Browser, specs: PersonSpec[]): Promise<TestPerson[]> {
  return Promise.all(specs.map(spec => registerAndSignIn(browser, spec)));
}

// ─────────────────────────── image fixtures ───────────────────────────

/**
 * Writes a small, valid, distinctly-striped 512×512 PNG and returns its path.
 * `variant` shifts the palette so two successive uploads are distinguishable.
 *
 * Thin wrapper preserving this file's original call shape — the actual PNG
 * generation (including the hand-rolled CRC-32; Node 20.9.0 has no
 * `zlib.crc32`) now lives in `@alkemio/tests-lib`'s `createPngFixture`, shared
 * with the 10178 space-banner suite, which needs non-square sizes.
 */
export function createPngFixture(variant: 'a' | 'b' = 'a'): string {
  // The Phoenix client's crop dialog refuses a selection under 190×190 px ("Selected area is 64×64px. At least
  // 190×190px is required"), so the fixture is large enough for the 15–85 % drag in `completeCrop`.
  return createSizedPngFixture({ width: 512, height: 512, variant });
}

/**
 * Drags across the crop preview so ReactCrop reports a completed crop — the
 * crop dialog's Save button stays disabled until it does.
 */
async function completeCrop(page: Page, from = 0.15, to = 0.85): Promise<void> {
  const preview = page.getByAltText('Crop preview');
  await expect(preview).toBeVisible({ timeout: 15000 });
  const box = await preview.boundingBox();
  expect(box, 'crop preview has no bounding box').toBeTruthy();
  const { x, y, width, height } = box as { x: number; y: number; width: number; height: number };
  await page.mouse.move(x + width * from, y + height * from);
  await page.mouse.down();
  await page.mouse.move(x + width * to, y + height * to, { steps: 10 });
  await page.mouse.up();
}

/**
 * Uploads a profile picture for the signed-in user through the real settings UI
 * and returns the resulting image `src`, so callers can assert that exactly this
 * picture is the one the chat surfaces render.
 */
export async function uploadProfileAvatar(person: TestPerson, variant: 'a' | 'b' = 'a'): Promise<string> {
  const { page } = person;
  await page.goto(`${BASE_URL}/user/${person.slug}/settings/profile`);
  await acceptCookiesIfPresent(page);

  // The file input is hidden and click-forwarded from the button, so drive it
  // through the file chooser rather than guessing which input[type=file] it is.
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Change Avatar' }).click(),
  ]);
  await chooser.setFiles(createPngFixture(variant));

  const cropTitle = page.getByRole('heading', { name: 'Crop avatar' });
  await expect(cropTitle).toBeVisible({ timeout: 15000 });
  await completeCrop(page);

  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled({ timeout: 10000 });
  await save.click();
  await expect(cropTitle).toHaveCount(0, { timeout: 30000 });

  // The "Profile Picture" card (client-web#10437: a non-collapsible
  // SettingsSection — `<section><h3>Profile Picture</h3>…`) now shows the
  // uploaded image. Scoped by the card's heading rather than the avatar's size
  // class, which changed from 128px to 96px in the same redesign.
  const settingsAvatar = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Profile Picture', exact: true }) })
    .locator('[data-slot="avatar-image"]');
  await expect(settingsAvatar).toBeVisible({ timeout: 30000 });
  const src = await settingsAvatar.getAttribute('src');
  expect(src, 'the uploaded profile picture should have a src').toBeTruthy();

  await page.goto(`${BASE_URL}/home`);
  return src as string;
}

/**
 * Why no chat surface shows a profile picture a user uploaded, as reproduced on 2026-12-07 against phoenix `78226a9`
 * and client-web `60a2f211f`. The upload itself works again: `uploadProfileAvatar` goes through Settings › Profile
 * (`requestUpload` destination `avatar` + PUT) and the picture is on the user's profile for everyone
 * (`about.avatar` facet → `{ file_id }`, served as `/api/files/<id>`).
 *
 * PHOENIX DEFECT: that picture never reaches Phoenix's Matrix surface. For a user who just uploaded one,
 * `GET /_matrix/client/v3/profile/@<user>:<server>` answers `{ "displayname": … }` with no `avatar_url`, and the
 * user's `m.room.member` content in a room created afterwards is `{ "displayname": …, "membership": "join" }`
 * (same 35 s later). The chat list row and the thread header take a direct chat's picture from that Matrix member
 * (`useUnifiedConversations` › `member.getMxcAvatarUrl()`), so both show initials. In the source, Matrix serves an
 * avatar only through an `mxc_avatar` link on the actor (`native_projection.sql`), and only the importer
 * (`cmd/importer/files/profile_avatar_locators.sql`) and a room's own photo create one; the native avatar upload
 * does not.
 *
 * When it is fixed: the chat renders Matrix media as `blob:` object URLs (`useNativeAvatarUrls`), so "the same picture"
 * can no longer be an equal `src` with the settings page (`/api/files/<id>?size=small`); compare the image instead.
 */
export const PROFILE_AVATAR_GAP =
  'PHOENIX DEFECT: a profile picture uploaded in Settings is on the profile (about.avatar) but not on the Matrix member or profile (no avatar_url), so the chat list row and thread header show initials';

/** Sets (or replaces) the open group conversation's custom photo via Group settings. */
export async function setGroupPhoto(page: Page, variant: 'a' | 'b' = 'a'): Promise<void> {
  await chatPanel(page).getByRole('button', { name: 'Group settings' }).click();
  const settingsTitle = page.getByRole('heading', { name: 'Group settings' });
  await expect(settingsTitle).toBeVisible({ timeout: 15000 });

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Change photo' }).click(),
  ]);
  await chooser.setFiles(createPngFixture(variant));

  const cropTitle = page.getByRole('heading', { name: 'Crop photo' });
  await expect(cropTitle).toBeVisible({ timeout: 15000 });
  await completeCrop(page, variant === 'a' ? 0.15 : 0.1, variant === 'a' ? 0.85 : 0.9);

  const cropSave = page.getByRole('button', { name: 'Save', exact: true });
  await expect(cropSave).toBeEnabled({ timeout: 10000 });
  await cropSave.click(); // uploads the photo eagerly
  await expect(cropTitle).toHaveCount(0, { timeout: 30000 });

  // ...then persist the conversation change and close the settings dialog.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(settingsTitle).toHaveCount(0, { timeout: 30000 });
}

// ───────────────────────────── chat panel ─────────────────────────────

/**
 * The chat popup itself.
 *
 * Located by the close button it always carries rather than by accessible name:
 * `ChatPanel` sets `aria-label={title}`, and the title is "Chat" only in the
 * conversation-list view — once a thread is open the dialog is named after the
 * conversation. Matching on a CSS attribute (not the ARIA tree) also keeps this
 * working while a Radix modal above it marks the rest of the page aria-hidden.
 */
export function chatPanel(page: Page): Locator {
  return page.locator('[role="dialog"]').filter({ has: page.locator('button[aria-label="Close chat"]') });
}

/**
 * Opens the chat popup if it is not already open.
 *
 * Idempotent: once the panel is open the launcher relabels itself to "Close
 * chat", so an unconditional click would hang waiting for a button that no
 * longer exists.
 */
export async function openChatPanel(page: Page): Promise<void> {
  await acceptCookiesIfPresent(page);
  // Instantaneous by design — this asks whether the panel is open right now,
  // so no wait is wanted (and `isVisible`'s timeout option would not wait anyway).
  if (await chatPanel(page).isVisible().catch(() => false)) {
    return;
  }
  await page.getByRole('button', { name: 'Open chat' }).click();
  await expect(chatPanel(page)).toBeVisible({ timeout: 20000 });
}

// The chat composer has its own placeholder since client-web#10838 (was the comment box's "Add a comment...").
export function composer(page: Page): Locator {
  return chatPanel(page).getByPlaceholder(/Write a message/i);
}

/** The panel's own header — where the conversation identity avatar lives. */
export function panelHeader(page: Page): Locator {
  return chatPanel(page).locator('header');
}

/**
 * Puts the panel in the conversation-list view, from either view.
 *
 * Idempotent on purpose: the back affordance only exists in the thread view, so
 * an unconditional click makes a test depend on which view the PREVIOUS test
 * happened to leave behind — and that breaks under `--grep`, shards and retries.
 */
export async function ensureConversationList(page: Page): Promise<void> {
  const back = chatPanel(page).getByRole('button', { name: 'Back to conversations' });
  // Instantaneous by design — which view are we in right now?
  if (await back.isVisible().catch(() => false)) {
    await back.click();
  }
  // "List view reached" is either a row or the list's own empty state: since
  // client-web#10434 (v0.169.1) hid the pinned guidance conversation, a fresh
  // persona has no rows at all, and the old row-only wait timed out on every
  // first createConversation (nightly 2026-10-20).
  await expect(
    conversationRows(page).first().or(chatPanel(page).getByText('No conversations yet'))
  ).toBeVisible({ timeout: 15000 });
}

/** Every conversation row in the list view. */
export function conversationRows(page: Page): Locator {
  return chatPanel(page).locator('ul[role="list"] > li > button');
}

/** The single list row carrying all of `names` (order-independent). */
export function conversationRow(page: Page, names: string[]): Locator {
  let rows = conversationRows(page);
  for (const name of names) rows = rows.filter({ hasText: name });
  return rows;
}

export async function openConversation(page: Page, names: string[]): Promise<void> {
  await ensureConversationList(page);
  const row = conversationRow(page, names);
  await expect(row).toHaveCount(1, { timeout: 20000 });
  await row.click();
  await expect(composer(page)).toBeVisible({ timeout: 20000 });
}

/** Creates a conversation with `names` through the real "New message" picker. */
export async function createConversation(page: Page, names: string[]): Promise<void> {
  await ensureConversationList(page);
  await chatPanel(page).getByRole('button', { name: 'New message' }).click();
  const picker = page.getByRole('dialog', { name: 'New message' });
  await expect(picker).toBeVisible({ timeout: 15000 });

  for (const name of names) {
    await picker.getByPlaceholder(/Search people/).fill(name);
    // Only the result button carries the name as text; the selected-chip's
    // remove button is icon-only, so this never matches an already-picked user.
    const result = picker.locator('li button').filter({ hasText: name });
    await expect(result).toHaveCount(1, { timeout: 20000 });
    await result.click();
  }

  await picker.getByRole('button', { name: names.length > 1 ? 'Start group chat' : 'Start chat' }).click();
  await expect(picker).toHaveCount(0, { timeout: 20000 });
  await expect(composer(page)).toBeVisible({ timeout: 20000 });
}

export async function sendMessage(page: Page, text: string): Promise<void> {
  const input = composer(page);
  await input.fill(text);
  await input.press('Enter');
  await expect(messageColumn(page, text)).toHaveCount(1, { timeout: 20000 });
}

/** Waits for a message sent by someone else to arrive over the room subscription. */
export async function expectMessageReceived(page: Page, text: string): Promise<void> {
  await expect(messageColumn(page, text)).toHaveCount(1, { timeout: 30000 });
}

// ─────────────────────── environment precondition ───────────────────────

export type MatrixSendPath = { reachable: true } | { reachable: false; reason: string };

/**
 * Whether the browser can reach the Matrix homeserver the client is built
 * against. Since client-web#10365 the composer sends straight to Matrix
 * (`window._env_.VITE_APP_MATRIX_HOMESERVER_URL`), so a homeserver the browser
 * cannot resolve turns every send into the alert "Send was not confirmed" —
 * an environment fact, not a product one. test-alkem.io has had no
 * `matrix.` DNS record since 2026-10-21 (alkem-io/infrastructure-provisioning#51);
 * ACC and the local stack resolve theirs.
 *
 * The probe runs from Node (no CORS) and only asks whether the host answers at
 * all: any HTTP status counts as reachable, a transport failure (NXDOMAIN,
 * refused, TLS, time-out) does not. An unset URL is reported reachable so the
 * walk still runs — and still fails honestly — on a stack that is configured
 * differently. Callers `test.skip` on `reachable === false`; the skip lifts
 * itself the moment the record exists.
 */
export async function matrixSendPath(page: Page): Promise<MatrixSendPath> {
  type EnvWindow = { _env_?: { VITE_APP_MATRIX_HOMESERVER_URL?: string } };
  const homeserverUrl = await page.evaluate(
    () => (window as unknown as EnvWindow)._env_?.VITE_APP_MATRIX_HOMESERVER_URL?.trim() ?? ''
  );
  if (!homeserverUrl) return { reachable: true };
  try {
    await fetch(`${homeserverUrl}/_matrix/client/versions`, { signal: AbortSignal.timeout(10000) });
    return { reachable: true };
  } catch (error) {
    // Only a missing DNS record is the environment's problem. A refused
    // connection, a bad certificate, a time-out or a malformed URL could be a
    // product/config regression (the client is built with this URL), so those
    // run the walk and go red honestly instead of skipping.
    const { cause } = error as { cause?: { code?: string } };
    if (cause?.code !== 'ENOTFOUND') return { reachable: true };
    let host = homeserverUrl;
    try {
      host = new URL(homeserverUrl).host;
    } catch {
      // keep the raw value in the reason
    }
    const ticket = host.endsWith('test-alkem.io')
      ? ' — alkem-io/infrastructure-provisioning#51'
      : '';
    return {
      reachable: false,
      reason:
        `Matrix homeserver ${host} has no DNS record (ENOTFOUND) from this environment; ` +
        `browser sends cannot be confirmed${ticket}`,
    };
  }
}

/**
 * Same probe from a throw-away page at `BASE_URL`, for a `beforeAll` that
 * wants to know BEFORE registering anyone whether the file's sends can be
 * confirmed — the US1 set-up (three sign-ups, an avatar upload, a group
 * conversation on three pages) is not worth running for eight skips.
 */
export async function probeMatrixSendPath(browser: Browser): Promise<MatrixSendPath> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(BASE_URL);
    return await matrixSendPath(page);
  } finally {
    await context.close();
  }
}

// ─────────────────────── message-bubble selectors ───────────────────────
// These map 1:1 onto ChatMessageBubble.tsx:
//   <div data-chat-message>                         ← message row (ChatThreadView)
//     <span class="sr-only">exact time</span>       ← the time, for screen readers
//     <div class="flex items-start gap-2">          ← gutter row (group, incoming)
//       <div class="flex w-8 ...">[Avatar?]</div>   ← avatar gutter cell
//       <div class="group flex flex-col ...">       ← message column
//         <span ...><span class="truncate">name</span></span>  ← run-head name
//         <span class="sr-only">name</span>                    ← continuation attribution
//         <div tabindex="0">text</div>              ← bubble, the time tooltip's trigger
//         ...reactions
// Since client-web#10442 the time is not a line in the column; since #10583 it
// is a tooltip opened from the bubble itself.

/** The message column for `text`. One per message. */
export function messageColumn(page: Page, text: string): Locator {
  return chatPanel(page).locator('div.group').filter({ hasText: text });
}

/**
 * The gutter row wrapping the message — absent for own messages and non-group
 * threads, which `ChatMessageBubble` renders as a bare column.
 *
 * Filtered by the message text rather than `has: messageColumn(...)`: a
 * `has:` locator is matched RELATIVE to each candidate row, so passing a
 * panel-rooted column locator (which starts at `[role="dialog"]`) can never
 * match and silently yields zero rows.
 */
export function gutterRow(page: Page, messageText: string): Locator {
  return chatPanel(page).locator('div.flex.items-start.gap-2').filter({ hasText: messageText });
}

/** The sender avatar in the gutter — present only on the first message of a run. */
export function gutterAvatar(row: Locator): Locator {
  return row.locator('div.w-8 [data-slot="avatar"]');
}

/** The visible sender name — present only on the first message of a run. */
export function visibleAuthorName(column: Locator): Locator {
  return column.locator('span.truncate');
}

/** The screen-reader-only sender attribution carried by run continuations. */
export function srOnlyAuthorName(column: Locator): Locator {
  return column.locator('span.sr-only');
}

/** The message's bubble: the box that opens its time tooltip on hover or focus. */
export function messageBubble(column: Locator, text: string): Locator {
  return column.locator('div[tabindex="0"]').filter({ hasText: text });
}

/** The message's exact time as its own row announces it to screen readers. */
export function messageExactTime(page: Page, text: string): Locator {
  return chatPanel(page).locator('[data-chat-message]').filter({ hasText: text }).locator(':scope > span.sr-only');
}

/** A reaction count pill inside this message's own column. */
export function reactionPills(column: Locator): Locator {
  return column.locator('button[aria-pressed]');
}

/**
 * Asserts `locator` is in the DOM but visually hidden.
 *
 * NOT `expect(...).not.toBeVisible()`: Tailwind's `sr-only` clips the element
 * to 1×1 rather than removing it from layout, and Playwright counts anything
 * with a non-empty box as visible. The clipped box is the actual contract.
 */
export async function expectVisuallyHidden(locator: Locator): Promise<void> {
  await expect(locator).toHaveCount(1);
  const box = await locator.boundingBox();
  expect(box, 'expected the element to be laid out (sr-only, not display:none)').toBeTruthy();
  expect((box as { width: number }).width).toBeLessThanOrEqual(1);
  expect((box as { height: number }).height).toBeLessThanOrEqual(1);
}

/** Adds the first emoji of the quick bar as a reaction to `column`'s message. */
export async function addReaction(page: Page, column: Locator): Promise<void> {
  await column.hover();
  await column.getByRole('button', { name: 'Add reaction' }).click();
  // Reacting opens a short bar of emoji ending in a "More emojis" button
  // (client-web#10624); the full picker only mounts behind that button. The
  // bar is portaled to the body, outside the chat panel.
  const quickBar = page
    .locator('[data-slot="popover-content"]')
    .filter({ has: page.getByRole('button', { name: 'More emojis' }) });
  await expect(quickBar).toBeVisible({ timeout: 15000 });
  await quickBar.getByRole('button').first().click();
  await expect(quickBar).toHaveCount(0, { timeout: 15000 });
}

// ───────────────────── conversation-identity avatars ─────────────────────

/**
 * The avatar composition inside `scope`: image sources and fallback-initials
 * texts in DOM order, read off the CRD avatar primitives' stable `data-slot`
 * markers. Comparing the header's composition with the list row's is what
 * "the header shows the same identity as the list" means concretely.
 */
export async function avatarComposite(scope: Locator): Promise<{ imgSrcs: string[]; fallbackTexts: string[] }> {
  const imgSrcs = await scope
    .locator('[data-slot="avatar-image"]')
    .evaluateAll(nodes => nodes.map(node => node.getAttribute('src') ?? ''));
  const fallbackTexts = await scope
    .locator('[data-slot="avatar-fallback"]')
    .evaluateAll(nodes => nodes.map(node => node.textContent?.trim() ?? ''));
  return { imgSrcs, fallbackTexts };
}

/**
 * `avatarComposite`, read once the composition has stopped changing.
 *
 * Radix swaps `AvatarFallback` for `AvatarImage` only once the image loads, so a
 * composite read too early reports an initials tile where the settled DOM shows
 * a picture. Comparing a list row captured before a click with a header captured
 * after it can therefore differ for timing reasons alone. Two identical
 * consecutive reads mean the swap is done.
 */
export async function settledAvatarComposite(scope: Locator): Promise<{ imgSrcs: string[]; fallbackTexts: string[] }> {
  let previous = JSON.stringify(await avatarComposite(scope));
  await expect
    .poll(
      async () => {
        const current = JSON.stringify(await avatarComposite(scope));
        const stable = current === previous;
        previous = current;
        return stable;
      },
      { timeout: 20000, intervals: [250, 250, 500] }
    )
    .toBe(true);
  return JSON.parse(previous);
}

/** Total avatar cells (image or initials) rendered inside `scope`. */
export async function avatarCellCount(scope: Locator): Promise<number> {
  const { imgSrcs, fallbackTexts } = await avatarComposite(scope);
  return imgSrcs.length + fallbackTexts.length;
}

/**
 * The "+N" overflow tile of a group composite (client-web#10427: from five
 * members on, GroupAvatar draws three faces and a fourth quarter counting the
 * rest). Empty when the composite has no overflow tile.
 */
export function overflowCountTile(scope: Locator): Locator {
  return scope.getByText(/^\+\d+$/);
}

/**
 * The overflow tile's text, asserted VISIBLE first: `textContent` alone would
 * read a hidden tile and let a composite that users cannot see pass.
 */
export async function overflowCountText(scope: Locator): Promise<string> {
  const tile = overflowCountTile(scope);
  await expect(tile).toBeVisible();
  return (await tile.allTextContents()).map(text => text.trim()).join(',');
}

// ────────────────────────────── cleanup ──────────────────────────────

/**
 * Removes the Kratos identity of every account this file created. PHOENIX GAP: there is no user deletion mutation,
 * so the Alkemio user stays (run-unique names keep runs apart).
 */
export async function teardownAccounts(): Promise<void> {
  const contexts = [...openContexts];
  openContexts.clear();
  await Promise.allSettled(contexts.map(context => context.close()));

  const targets = createdAccounts.splice(0);
  const results = await Promise.allSettled(targets.map(account => deleteIdentity(account.identityId)));
  const failures = results
    .map((result, index) => ({ result, account: targets[index] }))
    .filter(entry => entry.result.status === 'rejected')
    .map(entry => `${entry.account.email}: ${(entry.result as PromiseRejectedResult).reason?.message}`);
  if (failures.length > 0) {
    throw new Error(`chat-avatars cleanup failed for ${failures.length} account(s):\n${failures.join('\n')}`);
  }
}
