// spec: client-web/src/functional-e2e/authentication/AUTHENTICATION_TEST_PLAN.md
//
// Password recovery, end to end against the CRD recovery LINK flow (both the
// local and the remote Kratos send a self-service recovery link, not a code).
//
// The account under test is a DISPOSABLE identity registered by this file and
// deleted again in `afterAll` — never a shared harness persona. Recovery
// changes the account's password, and a persona whose password was changed by
// a run that then failed before restoring it is exactly how every later
// sign-in of that persona went red on the nightly (login, restricted access,
// language offer…). A throwaway identity makes the walk independent of the
// rest of the suite and of previous runs.

import { test, expect, Page } from '@playwright/test';
import { deleteIdentity, LoginError, loginWithPassword, markMailbox, registerTestUser, testConfig, UniqueIDGenerator, waitForRecoveryLink } from '@alkemio/tests-lib';
import { navigateToLoginPageFromMenu } from './login-page-objects';
import {
  continueButton,
  dismissNewLookDialog,
  passwordField,
  recoveryEmailField,
  saveButton,
} from './common-authentication-page-elements';
import { expectSignedIn } from '../my-dashboard/my-dashboard-page-objects';
import { fillSecret } from '../helpers/login.helper';

const harnessPassword = process.env.AUTH_TEST_HARNESS_PASSWORD || testConfig.password;
const baseUrl = process.env.ALKEMIO_BASE_URL || testConfig.baseUrl;

const uniqueId = UniqueIDGenerator.getID();
const recoveryEmail = `recovery.${uniqueId}@alkem.io`;
/** Must differ from the registration password: Kratos refuses to "change" a
 * password to its current value. */
const recoveredPassword = `${harnessPassword}Rec${uniqueId}!`;

let recoveryIdentityId: string | undefined;

/**
 * Drives the recovery screen (already open) through to a saved new password:
 * request the link for `email`, follow it from the shared inbox, set
 * `newPassword`. The inbox is read scoped to this address and never pruned —
 * other flows' mail is theirs.
 */
async function recoverPassword(page: Page, email: string, newPassword: string) {
  const since = await markMailbox();
  await recoveryEmailField(page).fill(email);
  await continueButton(page).click();

  // The screen confirms the request before the mail is sent; from there the
  // link is a matter of delivery latency.
  await expect(page.getByText(/sent|check your/i).first()).toBeVisible();
  await page.goto(await waitForRecoveryLink(email, since));
  await expect(page.getByRole('heading', { name: 'Set new password' })).toBeVisible();
  await fillSecret(passwordField(page), newPassword);
  await saveButton(page).click();
}

test.describe('Authentication - Password Recovery Flows', () => {
  test.beforeAll(async () => {
    // Self-service registration + verification through Kratos, same path a real user takes; the first sign-in
    // creates the Alkemio user. The identity then exists with the harness password.
    const user = await registerTestUser({ email: recoveryEmail, name: { first: 'Recovery', last: uniqueId } });
    recoveryIdentityId = user.identityId;
  });

  test.afterAll(async () => {
    // PHOENIX GAP: no user deletion mutation — only the Kratos identity is removed; the Alkemio user stays.
    if (recoveryIdentityId) await deleteIdentity(recoveryIdentityId);
  });

  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  test('user successful password recovery', async ({ page }) => {
    // Entry via the sign-in screen's "Forgot password?" link.
    await navigateToLoginPageFromMenu(baseUrl, page);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(recoveryEmailField(page)).toBeVisible();

    await recoverPassword(page, recoveryEmail, recoveredPassword);

    // Saving the new password signs the user in.
    await dismissNewLookDialog(page);
    await expectSignedIn(page);

    // The NEW password is what the account accepts now — proven against the server, not inferred from the
    // redirect: a fresh sign-in with the new password succeeds, and with the old one Kratos refuses it.
    await expect
      .poll(() => signInOutcome(recoveryEmail, recoveredPassword), {
        message: 'sign-in with the recovered password',
        timeout: 20_000,
      })
      .toBe('signed-in');
    expect(await signInOutcome(recoveryEmail, harnessPassword)).toBe('refused');
  });
});

/** A fresh BFF sign-in with this pair: signed in, refused by Kratos, or an unexpected failure (thrown). */
async function signInOutcome(email: string, password: string): Promise<'signed-in' | 'refused'> {
  try {
    await loginWithPassword(email, password);
    return 'signed-in';
  } catch (e) {
    if (e instanceof LoginError && /refused by Kratos/.test(e.message)) return 'refused';
    throw e;
  }
}
