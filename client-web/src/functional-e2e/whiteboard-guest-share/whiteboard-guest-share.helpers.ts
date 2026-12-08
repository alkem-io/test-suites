import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { readDocumentOffers, resolveActorCookie, testConfig, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { baseUrl, expectMutationAnswered } from '../helpers/space-access.helper';
import {
  openSettingsTab,
  saveSettings,
  serverSettings,
  settingSwitch,
} from '../space-settings-write/space-settings-write.helpers';
import { editorOf, readWhiteboardDocument } from '../whiteboard-collaboration/whiteboard-collaboration.helpers';

/**
 * Whiteboard guest share (W2 journey 5b): the Space's "Guest Contributions"
 * setting, the share dialog's guest toggle and link, and the public route
 * `/public/whiteboard/:whiteboardId` as an anonymous guest and as a signed-in
 * user. The board itself, its editor and the raw-document oracle are journey 5's
 * (`content-editing/`, `whiteboard-collaboration/`).
 *
 * How Phoenix gates it (FC-A1, FC-OFFER-LINKS; server `internal/app/offer.go`,
 * `internal/adapter/http/public_alias.go`; client `useWhiteboardGuestAccess`, `CrdPublicWhiteboardPage`):
 *   - the Space setting `allow_guests` ("Guest Contributions") gives the Space's admins PUBLIC_SHARE on the board
 *     (`Document.can.share`); only then does the share dialog render its guest section;
 *   - the share dialog's switch issues an OFFER of the role `guest-contributor` on the board (`createOffer`) and
 *     shows the link `/public/whiteboard/<id>#offer=<token>`; the token is returned once, when the offer is issued;
 *   - whoever opens the link exchanges the token (`POST /api/auth/offers/exchange`): a visitor with no session gets
 *     a GUEST session (its own actor, named "Guest"), a signed-in visitor keeps their session; either is granted
 *     the offered role on the board, and the collaboration room admits them by that grant;
 *   - switching the board's toggle off revokes its offers, and turning the Space setting off removes them: the
 *     grants made through an offer go with it, at once (no policy cache in between).
 * The bare URL without `#offer=` opens only for a viewer whose own grant reads the board (or a migrated legacy
 * share): Phoenix has no "everyone with the URL" rule.
 */

export const GUEST_PATH = '/public/whiteboard';

export const guestUrlOf = (whiteboardId: string): string =>
  `${baseUrl}${GUEST_PATH}/${whiteboardId}`;

/** A browser context with no session at all: no cookies, no storage. */
export const openAnonymousPage = async (
  browser: Browser
): Promise<{ page: Page; close: () => Promise<void> }> => {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    locale: 'en-US',
  });
  const page = await context.newPage();
  return { page, close: () => context.close() };
};

/** The role a board's guest offer carries. */
export const GUEST_ROLE = 'guest-contributor';

export type GuestAccess = { refused: false; canPublicShare: boolean; canUpdateContent: boolean } | { refused: true };

/**
 * The board as `actor` may see it, unwrapped to the facts the gate turns on. Never throws for a refusal: Phoenix
 * answers a board the actor may not read like one that does not exist (FC-D36), which is `refused` here; a
 * transport failure or an internal error still throws (`readWhiteboardDocument`).
 */
export const guestAccessAs = async (whiteboardId: string, actor: GraphqlActor): Promise<GuestAccess> => {
  const document = await readWhiteboardDocument(whiteboardId, actor);
  if (!document) return { refused: true };
  const canPublicShare = document.can.privileges.includes('PUBLIC_SHARE');
  // `can.share` is what the client gates the share dialog's guest section on: it must say the same.
  expect(document.can.share, 'Document.can.share mirrors PUBLIC_SHARE').toBe(canPublicShare);
  return { refused: false, canPublicShare, canUpdateContent: document.can.privileges.includes('UPDATE_CONTENT') };
};

/**
 * The board's live offers as `actor` reads them: "is this board shared with guests". Only a holder of PUBLIC_SHARE
 * is told (server `OfferService.List`); anyone else reads none, so read it as the Space admin.
 */
export const guestOffersOf = async (
  whiteboardId: string,
  actor: GraphqlActor = TestUser.SPACE_ADMIN
): Promise<{ id: string; roles: string[]; state: string | null }[]> => {
  const result = await readDocumentOffers(whiteboardId, actor);
  if (result.error) throw new Error(`guestOffersOf(${whiteboardId}) failed: ${JSON.stringify(result.error.errors)}`);
  return result.data.node?.offers ?? [];
};

/** The offer token an issued guest link carries in its fragment (`…#offer=<token>`); '' when it carries none. */
export const offerTokenOf = (guestLink: string): string =>
  new URLSearchParams(new URL(guestLink).hash.slice(1)).get('offer') ?? '';

export type OfferExchange =
  | { admitted: true; actorId: string; targetId: string; session?: { cookieHeader: string } }
  | { admitted: false; status: number; error: string };

/**
 * Exchange an offer as the public route does (`POST /api/auth/offers/exchange`): the token of an issued link, or the
 * bare whiteboard alias. `actor` is who opens the link: `'anonymous'` (no cookie) is answered with a GUEST session
 * (returned as `session`, usable as a lib actor and by the Node peer), a signed-in actor keeps their own session and
 * gets no cookie. A refusal carries the server's public reason (`offer_unavailable`, `invalid_offer`, …).
 */
export const exchangeOffer = async (
  offer: { token: string } | { whiteboard: string },
  actor: GraphqlActor = 'anonymous'
): Promise<OfferExchange> => {
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(`${testConfig.baseUrl}/api/auth/offers/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(offer),
  });
  const body = (await response.json().catch(() => ({}))) as { actorId?: string; targetId?: string; error?: string };
  if (!response.ok || !body.actorId || !body.targetId) {
    return { admitted: false, status: response.status, error: body.error ?? 'no error given' };
  }
  const issued = response.headers.getSetCookie().map(header => header.split(';')[0]);
  return {
    admitted: true,
    actorId: body.actorId,
    targetId: body.targetId,
    ...(issued.length > 0 ? { session: { cookieHeader: issued.join('; ') } } : {}),
  };
};

/**
 * Flip the Space's "Guest Contributions" switch to `on` in Settings › Settings and save; the save is checked three
 * ways (the browser's `updateSpaceSettings` answered without errors, the server reads the new value, the switch shows
 * it after a reload).
 */
export const setGuestContributions = async (
  page: Page,
  space: { id: string; nameId: string },
  on: boolean
) => {
  await openSettingsTab(page, space.nameId);
  const toggle = settingSwitch(page, 'Guest Contributions');
  await expect(
    toggle,
    'the switch starts from the other value'
  ).toHaveAttribute('aria-checked', String(!on));
  await toggle.click();
  await saveSettings(page);
  expect(
    (await serverSettings(space.id)).collaboration.allowGuestContributions,
    'server setting'
  ).toBe(on);
  await page.reload();
  await expect(settingSwitch(page, 'Guest Contributions')).toHaveAttribute(
    'aria-checked',
    String(on)
  );
};

/**
 * Open the editor's share dialog. Its own "Share URL" field is the positive control that the dialog rendered before
 * anything is asserted absent from it.
 */
export const openShareDialog = async (page: Page): Promise<Locator> => {
  const editor = await editorOf(page);
  await editor.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share', exact: true });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('textbox', { name: 'Share URL', exact: true })
  ).toBeVisible();
  return dialog;
};

/** The guest toggle in the share dialog (its name comes from the "Guest access" label it is described by). */
export const guestSwitch = (dialog: Locator): Locator =>
  dialog.getByRole('switch');

/** The guest link field, rendered only while the board is shared with guests. */
export const guestLinkField = (dialog: Locator): Locator =>
  dialog.getByRole('textbox', { name: 'Guest Access URL', exact: true });

/**
 * Turn the board's guest access on from the share dialog and return the link the dialog offers. The switch issues
 * the board's guest offer (`createOffer`); the link carries its token, which the server returns only now.
 */
export const enableBoardGuestAccess = async (
  page: Page,
  dialog: Locator
): Promise<string> => {
  const toggle = guestSwitch(dialog);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(
    guestLinkField(dialog),
    'no link before the board is shared'
  ).toHaveCount(0);
  const answered = expectMutationAnswered(page, 'createOffer');
  await toggle.click();
  await answered();
  await expect(guestSwitch(dialog)).toHaveAttribute('aria-checked', 'true');
  const field = guestLinkField(dialog);
  await expect(field).toBeVisible();
  return field.inputValue();
};

/**
 * The LEGACY join: open `url` with no name in the session, give `name` to the name prompt, and join. The Phoenix
 * client's public route has no name prompt (see G-3 in the spec), so only that skipped case calls this.
 */
export const joinAsGuest = async (
  page: Page,
  url: string,
  name: string
): Promise<void> => {
  await page.goto(url);
  const prompt = joinDialog(page);
  await expect(
    prompt,
    'an anonymous visitor is asked for a name'
  ).toBeVisible();
  await prompt
    .getByRole('textbox', { name: 'Guest display name', exact: true })
    .fill(name);
  await prompt
    .getByRole('button', { name: 'Join as Guest', exact: true })
    .click();
  await expect(prompt).toBeHidden();
};

/**
 * The public route's editor is mounted and editable: the toolbar exists only once the offer was exchanged, the
 * board was read and the room admitted the session with write access.
 */
export const expectGuestEditorReady = async (
  page: Page,
  timeout?: number
): Promise<void> => {
  const editor = page
    .getByRole('dialog')
    .filter({ has: page.getByText('Drawing canvas') })
    .last();
  await expect(editor).toBeVisible({ timeout });
  await expect(editor.getByTitle(/^Rectangle —/)).toBeVisible({ timeout });
};

/** The public route's name prompt (`JoinWhiteboardDialog`). */
export const joinDialog = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Join Whiteboard', exact: true });

/**
 * The public route's refusal: its full-page error state (`WhiteboardErrorState`, an h1) in place of the editor.
 * The product means it to read "Whiteboard Not Found" for a board that is not shared (spec 005 FR-013, FR-013a,
 * US "error messages" AC2), and that wording is pinned by its own case (G-1a). Either heading is a refusal: no
 * board content is served.
 */
export const refusalState = (page: Page): Locator =>
  page.getByRole('heading', {
    level: 1,
    name: /^(Whiteboard Not Found|Something Went Wrong)$/,
  });

/** The wording the product intends for a board that is not shared with guests. */
export const notFoundState = (page: Page): Locator =>
  page.getByRole('heading', {
    level: 1,
    name: 'Whiteboard Not Found',
    exact: true,
  });

/** The guest name the public route keeps for the session (`alkemio_guest_name`, read by the editor and the header link). */
export const storedGuestName = (page: Page): Promise<string | null> =>
  page.evaluate(() => globalThis.sessionStorage.getItem('alkemio_guest_name'));

/**
 * client-web's `anonymizeGuestName`, for the expected value: the first word of the first name, a space, and the
 * upper-cased initial of the last name, with everything outside letters, digits, space, `_` and `-` stripped.
 */
export const anonymizedName = (firstName: string, lastName: string): string => {
  const clean = (s: string) =>
    s
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  return `${clean(firstName).split(' ')[0]} ${clean(lastName).charAt(0).toUpperCase()}`;
};
