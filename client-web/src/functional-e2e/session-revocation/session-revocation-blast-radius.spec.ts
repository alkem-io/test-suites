// plan: client-web/src/functional-e2e/session-revocation/session-revocation-test-plan.md
//       (SRB-E3, SRB-E4, SRB-N2)
// feature: alkem-io/server#6324 — story server#6315
//
// What revocation must NOT do: touch anyone else's session, turn an
// already-ended session into an error, or make the session boundary an
// existence oracle.
//
// W2 Tier 0 item 2: GraphQL outcomes through the lib plus what the browser
// shows. The session cookie's name is derived from a real sign-in (SRB-N2),
// never hard-coded, and no anonymous-actor id is asserted.

import { expect, test } from '@playwright/test';
import type { GraphqlActor } from '@alkemio/tests-lib';
import {
  logoutMenuItem,
  userMenuAvatar,
} from '../authentication/common-authentication-page-elements';
import {
  baseUrl,
  closeSessions,
  credentialOf,
  DisposableUser,
  endAccount,
  endAccountIfPresent,
  waitUntilRefused,
  expectNotTheUser,
  expectRefused,
  expectResolvesTo,
  LoggedInSession,
  logInHeaderLink,
  notificationsButton,
  openLoggedInSession,
  provisionDisposableUser,
  sessionCookies,
  whoAmI,
} from './session-revocation.helpers';

test.describe('Session revocation — blast radius and boundaries (server#6315)', () => {
  // One fixture for the file; E3 and E4 each delete their own subject.
  test.describe.configure({ mode: 'serial' });

  let victim: DisposableUser | undefined;
  let bystander: DisposableUser | undefined;
  let signedOut: DisposableUser | undefined;
  let victimSession: LoggedInSession | undefined;
  let bystanderSession: LoggedInSession | undefined;
  let signedOutSession: LoggedInSession | undefined;
  /** The victim's credential, ended in SRB-E3 — SRB-N2's "ended" sample. */
  let victimEndedCredential: GraphqlActor | undefined;

  test.beforeAll(async ({ browser }) => {
    // Three registrations (verification mail each) + three SPA sign-ins.
    test.setTimeout(300_000);
    victim = await provisionDisposableUser('victim');
    bystander = await provisionDisposableUser('bystander');
    signedOut = await provisionDisposableUser('signedout');
    victimSession = await openLoggedInSession(browser, victim.email);
    bystanderSession = await openLoggedInSession(browser, bystander.email);
    signedOutSession = await openLoggedInSession(browser, signedOut.email);
  });

  test.afterAll(async () => {
    await closeSessions(victimSession, bystanderSession, signedOutSession);
    // Idempotent for the two subjects the walks already ended.
    // PHOENIX GAP: no user deletion — only the identities are removed.
    await endAccountIfPresent(victim);
    await endAccountIfPresent(bystander);
    await endAccountIfPresent(signedOut);
  });

  test('SRB-E3 — blast radius: a second, unrelated user is untouched', async () => {
    const victimCredential = await credentialOf(victimSession!.context);
    victimEndedCredential = victimCredential;
    const bystanderCredential = await credentialOf(bystanderSession!.context);

    // Both sessions are real before the deletion.
    expectResolvesTo(
      await whoAmI(victimCredential),
      victim!.userId,
      'victim before'
    );
    expectResolvesTo(
      await whoAmI(bystanderCredential),
      bystander!.userId,
      'bystander before'
    );

    // PHOENIX GAP: no deleteUser — the account is ended by removing its
    // identity (see `endAccount`).
    await endAccount(victim!);
    await waitUntilRefused(victimCredential);

    // The victim's session is refused…
    expectRefused(await whoAmI(victimCredential), 'victim after');

    // …and the bystander's is exactly as it was: the blast radius is one
    // account. Over the API, and in the bystander's own browser after a
    // reload.
    expectResolvesTo(
      await whoAmI(bystanderCredential),
      bystander!.userId,
      'bystander after'
    );
    await bystanderSession!.page.reload();
    await expect(notificationsButton(bystanderSession!.page)).toBeVisible();
    await expect(logInHeaderLink(bystanderSession!.page)).toHaveCount(0);
  });

  test('SRB-E4 — deleting an already-signed-out user is a clean no-op for that session', async () => {
    const { page, context } = signedOutSession!;
    const liveCredential = await credentialOf(context);
    expectResolvesTo(
      await whoAmI(liveCredential),
      signedOut!.userId,
      'before sign-out'
    );

    // Sign out the way a person does (A3). No fallback: if the menu cannot be
    // driven, the case is red for that reason, not quietly set up another way.
    await page.goto(`${baseUrl}/home`);
    await userMenuAvatar(page).click();
    await logoutMenuItem(page).click();
    await expect(logInHeaderLink(page)).toBeVisible();
    await expect(notificationsButton(page)).toHaveCount(0);

    // The ended session no longer resolves to the user — replayed from before
    // the sign-out, and as the browser holds it now.
    expectNotTheUser(
      await whoAmI(liveCredential),
      signedOut!.userId,
      'ended session'
    );
    expectNotTheUser(
      await whoAmI(await credentialOf(context)),
      signedOut!.userId,
      'browser after sign-out'
    );

    // PHOENIX GAP: no deleteUser — the account is ended by removing its
    // identity (see `endAccount`).
    await endAccount(signedOut!);

    // Revoking an index entry that no longer resolves surfaces no new failure
    // mode: still not the user, and no server error.
    expectNotTheUser(
      await whoAmI(liveCredential),
      signedOut!.userId,
      'ended session after the deletion'
    );
  });

  test('SRB-N2 — no existence oracle at the session boundary', async ({
    browser,
  }) => {
    // The cookies that carry a signed-in session, as the server under test
    // names them. Positive control: exactly these cookies ARE the bystander's
    // session, so forging them is meaningful.
    const cookies = await sessionCookies(bystanderSession!.context);
    expect(
      cookies.length,
      'the signed-in context holds session cookies'
    ).toBeGreaterThan(0);
    const genuine = cookies.map(c => `${c.name}=${c.value}`).join('; ');
    expectResolvesTo(
      await whoAmI({ cookieHeader: genuine }),
      bystander!.userId,
      'the genuine session cookies'
    );

    // The same cookies with never-issued values, no cookies at all, and an
    // ENDED session (the victim's, ended in SRB-E3).
    //
    // Phoenix behaviour: the BFF refuses every session cookie it cannot
    // resolve with 401 UNAUTHENTICATED — never-issued and ended alike — and
    // serves a request with no cookie as the anonymous viewer. (The legacy
    // server answered a never-issued cookie as anonymous.) So the
    // no-existence-oracle property is: a forged cookie and an ended one are
    // indistinguishable; no cookie at all is plain anonymous.
    const forged = cookies
      .map(({ name }) => `${name}=forged-${crypto.randomUUID()}`)
      .join('; ');
    const context = await browser.newContext();
    try {
      const withoutCookie = await whoAmI(await credentialOf(context));
      const withForgedCookie = await whoAmI({ cookieHeader: forged });
      const withEndedCookie = await whoAmI(victimEndedCredential!);

      expect(withoutCookie.status).toBe(200);
      expect(withoutCookie.errors).toEqual([]);
      expect(withoutCookie.userId).toBeNull();

      expectRefused(withEndedCookie, 'the ended session');
      // Byte-identical: nothing tells a caller whether a session id ever
      // existed. Each error carries its own reference number (errorId, unique
      // per request), so that one value is blanked before comparing.
      const withoutErrorId = (raw: string) =>
        raw.replace(/"errorId":"[0-9a-f-]{36}"/g, '"errorId":""');
      expect(withForgedCookie.status).toBe(withEndedCookie.status);
      expect(withoutErrorId(withForgedCookie.raw)).toBe(
        withoutErrorId(withEndedCookie.raw)
      );
    } finally {
      await context.close();
    }
  });
});
