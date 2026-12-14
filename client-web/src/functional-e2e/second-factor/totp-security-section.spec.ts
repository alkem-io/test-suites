// plan: second-factor-test-plan.md
//
// The authenticator app, end to end in the browser: enrolled from Security,
// asked for at the second sign-in step, reflected in what the server says of
// the session, and removed again. The member is covered by no rule.
//
// Ported to server-go on 2026-12-14 (develop 3f4861a). What the server says
// of a sign-in is read through the browser's own session (`sessionSecondFactor`):
// no store is read. The legacy FR-007 half (the stored token made due over
// Redis, then `/api/auth/oidc/refresh`) cannot be built without a store and
// is not in this file.
import { expect, test } from '@playwright/test';
import {
  createThrowawayUser,
  deleteThrowawayUsers,
  type ThrowawayUser,
} from '../../../../server-api/src/functional-api/second-factor/_support/throwaway';
import { secondFactorCredentialsLeft } from '../../../../server-api/src/functional-api/second-factor/_support/kratos';
import {
  totpCode,
  wrongTotpCode,
} from '../../../../server-api/src/functional-api/second-factor/_support/totp';
import {
  goToHomeButton,
  signInSignUpLink,
} from '../authentication/common-authentication-page-elements';
import { fillUpSignInPageElements } from '../identity-flows/signin-page-objects';
import {
  COPY,
  baseUrl,
  block,
  enrolAuthenticatorOnPage,
  expectSignedIn,
  freshPage,
  generateRecoveryCodesOnPage,
  handleOf,
  openSecurityTab,
  password,
  secondStepCodeField,
  secondStepHeading,
  sessionSecondFactor,
  submitPassword,
  submitSecondStep,
} from './second-factor.helpers';

test.describe.configure({ mode: 'serial' });

let user: ThrowawayUser | undefined;
let handle = '';
let secret = '';

test.describe('US1 — the authenticator app in Security', () => {
  test.beforeAll(async () => {
    user = await createThrowawayUser('totpui');
    handle = await handleOf(user);
  });

  test.afterAll(async () => {
    await deleteThrowawayUsers([user]);
  });

  test('US1-AS1/AS2 setup shows the QR code and the key; a computed code makes the app active', async ({
    browser,
  }) => {
    const { context, page } = await freshPage(browser);
    try {
      await submitPassword(page, user!.email);
      // No factor yet: the password alone signs in, with no second step.
      await expectSignedIn(page);
      await openSecurityTab(page, handle);

      expect(await secondFactorCredentialsLeft(user!.identityId)).toEqual([]);
      secret = await enrolAuthenticatorOnPage(page);

      const authenticator = block(page, COPY.authenticatorTitle);
      await expect(
        authenticator.getByText(COPY.authenticatorActive, { exact: true })
      ).toBeVisible();
      await expect(
        authenticator.getByRole('button', { name: COPY.remove, exact: true })
      ).toBeVisible();
      // D55: the first factor confirmed, the section suggests a second way.
      await expect(
        page.getByText(COPY.secondWaySuggested, { exact: true })
      ).toBeVisible();
      // The second angle: the identity provider holds the credential.
      expect(await secondFactorCredentialsLeft(user!.identityId)).toEqual([
        'totp',
      ]);
    } finally {
      await context.close();
    }
  });

  test('US1-AS4/AS7 the next sign-in asks for a code: a wrong one is refused, the right one lands on the page asked for, and the session is second-factor', async ({
    browser,
    browserName,
  }) => {
    const { context, page } = await freshPage(browser);
    try {
      // The page asked for: a restricted page, signed out.
      await page.goto(`${baseUrl}/admin/spaces`);
      await signInSignUpLink(page).click();
      await fillUpSignInPageElements(user!.email, password, page);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();

      await expect(secondStepHeading(page)).toBeVisible();
      const secondStepForm = page
        .locator('form')
        .filter({ has: secondStepCodeField(page) });
      // Once the field is rendered and before the wrong code, the form carries
      // neither verdict, so either one after it is the answer to that code.
      await expect(secondStepCodeField(page)).toBeVisible();
      await expect(secondStepForm.getByRole('alert')).toHaveCount(0);
      await expect(
        secondStepCodeField(page).and(page.locator('[aria-invalid="true"]'))
      ).toHaveCount(0);
      await submitSecondStep(
        page,
        secondStepCodeField(page),
        wrongTotpCode(secret)
      );
      // Refused: the identity provider's verdict on the code, on the field or
      // as an alert of the second step's form (never any alert on the page),
      // and still the second step, not signed in.
      await expect(
        secondStepCodeField(page)
          .and(page.locator('[aria-invalid="true"]'))
          .or(secondStepForm.getByRole('alert'))
          .first()
      ).toBeVisible();
      await expect(secondStepHeading(page)).toBeVisible();
      await expect(secondStepCodeField(page)).toBeVisible();

      await submitSecondStep(page, secondStepCodeField(page), totpCode(secret));
      await page.waitForURL(url => url.pathname === '/admin/spaces');
      await expectSignedIn(page);
      // The authenticated "Access Restricted" variant: the user is back on the
      // page they asked for, signed in.
      await expect(goToHomeButton(page)).toBeVisible();

      // The session carries the second factor and counted the one way the
      // member holds: no rule covers them, so nothing is asked by a date.
      const oneWay = await sessionSecondFactor(page);
      expect(oneWay).toMatchObject({
        covered: false,
        deadline: null,
        satisfied: true,
        secondWayNeeded: true,
      });
      expect(oneWay.authMethods).toContain('totp');

      // A second way, added by this session after its sign-in was counted:
      // the session keeps the count it took then, and does not count again.
      await openSecurityTab(page, handle);
      await generateRecoveryCodesOnPage(page, context, browserName);
      expect(await secondFactorCredentialsLeft(user!.identityId)).toEqual([
        'lookup_secret',
        'totp',
      ]);
      expect(await sessionSecondFactor(page)).toMatchObject({
        satisfied: true,
        secondWayNeeded: true,
      });
    } finally {
      await context.close();
    }

    // A sign-in that counts the second way: the session reads satisfied
    // through the signed-in browser.
    const again = await freshPage(browser);
    try {
      await submitPassword(again.page, user!.email);
      await expect(secondStepHeading(again.page)).toBeVisible();
      await submitSecondStep(
        again.page,
        secondStepCodeField(again.page),
        totpCode(secret)
      );
      await expectSignedIn(again.page);
      expect(await sessionSecondFactor(again.page)).toMatchObject({
        covered: false,
        satisfied: true,
        secondWayNeeded: false,
      });
    } finally {
      await again.context.close();
    }
  });

  test('US1-AS6 after removing the app the password alone signs in', async ({
    browser,
  }) => {
    const signedIn = await freshPage(browser);
    try {
      await submitPassword(signedIn.page, user!.email);
      await expect(secondStepHeading(signedIn.page)).toBeVisible();
      await submitSecondStep(
        signedIn.page,
        secondStepCodeField(signedIn.page),
        totpCode(secret)
      );
      await expectSignedIn(signedIn.page);

      await openSecurityTab(signedIn.page, handle);
      // US1-AS4/AS7 left recovery codes as a second way. They go first, so
      // the app is the last factor removed and the password is left alone.
      const recovery = block(signedIn.page, COPY.recoveryTitle);
      await recovery
        .getByRole('button', { name: COPY.removeRecovery, exact: true })
        .click();
      const codesDialog = signedIn.page.getByRole('alertdialog', {
        name: COPY.removeRecoveryTitle,
      });
      await expect(codesDialog).toBeVisible();
      await codesDialog
        .getByRole('button', { name: COPY.removeRecovery, exact: true })
        .click();
      await expect(codesDialog).toBeHidden();
      await expect
        .poll(() => secondFactorCredentialsLeft(user!.identityId))
        .toEqual(['totp']);

      const authenticator = block(signedIn.page, COPY.authenticatorTitle);
      await authenticator
        .getByRole('button', { name: COPY.remove, exact: true })
        .click();
      const dialog = signedIn.page.getByRole('alertdialog', {
        name: COPY.removeAuthenticatorTitle,
      });
      await expect(dialog).toBeVisible();
      await dialog
        .getByRole('button', { name: COPY.remove, exact: true })
        .click();
      await expect(dialog).toBeHidden();
      // The setup form is offered again.
      await expect(
        authenticator.getByRole('button', { name: COPY.confirm, exact: true })
      ).toBeVisible();
      await expect
        .poll(() => secondFactorCredentialsLeft(user!.identityId))
        .toEqual([]);
    } finally {
      await signedIn.context.close();
    }

    const { context, page } = await freshPage(browser);
    try {
      await submitPassword(page, user!.email);
      await expectSignedIn(page);
      await expect(secondStepHeading(page)).toHaveCount(0);
      // The password alone: the second step was not passed, and the sign-in
      // used no second-factor method.
      const passwordOnly = await sessionSecondFactor(page);
      expect(passwordOnly).toMatchObject({ covered: false, satisfied: false });
      expect(passwordOnly.authMethods).toEqual(['password']);
    } finally {
      await context.close();
    }
  });
});
