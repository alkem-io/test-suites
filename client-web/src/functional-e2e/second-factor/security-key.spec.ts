// plan: second-factor-test-plan.md
//
// Security keys as a second factor, and the passkey sign-in beside them, with
// a CDP virtual authenticator standing in for the hardware (Chromium only).
// A real hardware key is walked by a person on acceptance.
//
// Ported to server-go on 2026-12-14 (develop 3f4861a). The audit trail is read
// through GraphQL as a Platform Audit Reader, and what the server says of a
// sign-in through the browser's own session: no store is read.
import { expect, test, type Page } from '@playwright/test';
import { PlatformRole } from '@alkemio/tests-lib';
import {
  authenticationAuditRows,
  errorCodes,
  resetSecondFactor,
} from '../../../../server-api/src/functional-api/second-factor/_support/graphql';
import {
  credentialTypes,
  secondFactorCredentialsLeft,
} from '../../../../server-api/src/functional-api/second-factor/_support/kratos';
import {
  createThrowawayUser,
  deleteThrowawayUsers,
  type ThrowawayUser,
} from '../../../../server-api/src/functional-api/second-factor/_support/throwaway';
import { totpCode } from '../../../../server-api/src/functional-api/second-factor/_support/totp';
import { navigateToLoginPageFromMenu } from '../authentication/login-page-objects';
import {
  COPY,
  addVirtualAuthenticator,
  baseUrl,
  block,
  enrolAuthenticatorOnPage,
  expectSignedIn,
  expectStaysAbsent,
  freshPage,
  handleOf,
  logOut,
  openSecurityTab,
  removeRoleUser,
  secondStepCodeField,
  secondStepHeading,
  seedRoleUser,
  sessionSecondFactor,
  submitPassword,
  submitSecondStep,
  type RoleUser,
} from './second-factor.helpers';

let support: RoleUser | undefined;
let auditReader: RoleUser | undefined;
const users: ThrowawayUser[] = [];

/**
 * The passkey controls are rendered with the identity provider's own copy,
 * which the client does not define for this feature. On the sign-in page the
 * word names one control; in Settings the section trigger carries it too, so
 * the add control is matched by its whole name there.
 */
const PASSKEY = /passkey/i;
const ADD_PASSKEY = 'Add passkey';

/** The settings hook's record of a member's own security-key change. */
const observedKeyRows = async (user: ThrowawayUser): Promise<number> =>
  (
    await authenticationAuditRows(
      { subjectId: user.userId, action: 'second_factor_changed' },
      auditReader!.actor
    )
  ).filter(row => row.payload?.method === 'webauthn').length;

/**
 * The session carries the second factor, not only a sign-in, and counted the
 * one way to pass the second step the member holds (D55): `satisfied` is the
 * second step, `secondWayNeeded` the count of one. The member is covered by
 * no rule, so nothing is asked of them by a date.
 */
const expectOneWaySecondFactorSession = async (page: Page, method: string) => {
  const session = await sessionSecondFactor(page);
  expect(session).toMatchObject({
    covered: false,
    deadline: null,
    satisfied: true,
    secondWayNeeded: true,
  });
  expect(session.authMethods).toContain(method);
};

/** Bounded as the API track's totp and lookup_secret rows are. */
const ROW_BOUND = {
  timeout: 10_000,
  message: 'webauthn: settings hook did not run',
};

test.describe('US3 — security keys', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'the virtual authenticator is a Chromium DevTools Protocol feature'
  );

  test.beforeAll(async () => {
    support = await seedRoleUser(PlatformRole.SUPPORT, 'support');
    auditReader = await seedRoleUser(PlatformRole.AUDIT_READER, 'audit');
  });

  test.afterAll(async () => {
    await deleteThrowawayUsers(users);
    await removeRoleUser(support);
    await removeRoleUser(auditReader);
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a), the server's: registering a security key in Security fails.
  // Sent: "Add a security key" with a name, the virtual authenticator answering the ceremony (POST
  // /ory/kratos/public/self-service/settings, 303). Came back: Kratos' error page, 500 "Unable to create WebAuthn
  // credential: Error validating origin", and Kratos admin holds no key. The local stack sets the relying party's
  // origin for the passkey method only (server-go deploy/local/compose.yml:
  // SELFSERVICE_METHODS_PASSKEY_CONFIG_RP_ORIGINS; deploy/dev/kratos/kratos.yml gives webauthn an rp id and no
  // origin), so the passkey walk below passes and a second-factor key cannot be added. The rule: a named key is
  // listed with "Remove". Everything after the registration (the key at the second step, the audit rows, the
  // removal) is written against server-go and has never run.
  test.skip('US3-AS1/AS2 a named key is listed with "Remove", the next sign-in offers it, and it signs in', async ({
    browser,
  }) => {
    const user = await createThrowawayUser('seckey');
    users.push(user);
    const handle = await handleOf(user);
    const keyName = `Desk key ${user.identityId.slice(0, 8)}`;

    const { context, page } = await freshPage(browser);
    try {
      await addVirtualAuthenticator(page);
      await submitPassword(page, user.email);
      await expectSignedIn(page);
      await openSecurityTab(page, handle);

      const keys = block(page, COPY.securityKeysTitle);
      await expect(keys.getByText(COPY.noKeys, { exact: true })).toBeVisible();
      await keys
        .getByRole('textbox', { name: COPY.keyName, exact: true })
        .fill(keyName);
      await keys
        .getByRole('button', { name: COPY.addKey, exact: true })
        .click();

      await expect(keys.getByText(keyName, { exact: true })).toBeVisible();
      await expect(
        keys.getByRole('button', { name: COPY.removeKey(keyName), exact: true })
      ).toBeVisible();
      expect(await secondFactorCredentialsLeft(user.identityId)).toContain(
        'webauthn'
      );
      await expect.poll(() => observedKeyRows(user), ROW_BOUND).toBe(1);
      const enrolled = Date.now();

      await logOut(page);
      await submitPassword(page, user.email);
      await expect(secondStepHeading(page)).toBeVisible();
      // What the identity holds is what is offered: the key, and no code
      // field (no authenticator app is enrolled).
      const useKey = page.getByRole('button', {
        name: COPY.useSecurityKey,
        exact: true,
      });
      await expect(useKey).toBeVisible();
      await expectStaysAbsent(
        secondStepCodeField(page),
        'a code field was offered to an identity holding only a key'
      );
      await useKey.click();
      await expectSignedIn(page);
      // A security key is one way to pass the second step.
      await expectOneWaySecondFactorSession(page, 'webauthn');

      // Remove the key again. The enrolment's count is held for the whole
      // bound first, so a late duplicate of its row cannot stand in for the
      // removal's: a held count, not a wait for a condition.
      const left = enrolled + ROW_BOUND.timeout - Date.now();
      // eslint-disable-next-line no-restricted-syntax -- ROW_BOUND.timeout: the enrolment's row count is held until the hook's bound has passed
      if (left > 0) await page.waitForTimeout(left);
      expect(
        await observedKeyRows(user),
        'webauthn: a row written after the bound, which would count for the removal'
      ).toBe(1);
      await openSecurityTab(page, handle);
      await keys
        .getByRole('button', { name: COPY.removeKey(keyName), exact: true })
        .click();
      const dialog = page.getByRole('alertdialog', {
        name: COPY.removeKeyTitle(keyName),
      });
      await expect(dialog).toBeVisible();
      await dialog
        .getByRole('button', { name: COPY.remove, exact: true })
        .click();
      await expect(dialog).toBeHidden();
      await expect(keys.getByText(COPY.noKeys, { exact: true })).toBeVisible();
      await expect(keys.getByText(keyName, { exact: true })).toHaveCount(0);
      await expect
        .poll(() => secondFactorCredentialsLeft(user.identityId))
        .not.toContain('webauthn');
      await expect.poll(() => observedKeyRows(user), ROW_BOUND).toBe(2);
    } finally {
      await context.close();
    }
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a), the server's: the same refused registration as
  // US3-AS1/AS2 above (500 "Error validating origin" from Kratos' webauthn method on the local stack), so the member
  // never holds a key for the reset to remove. The reset itself is written against server-go and has never run here;
  // the API track proves it for an authenticator app and recovery codes.
  test.skip('US2-AS5 a support reset removes a security key', async ({
    browser,
  }) => {
    const user = await createThrowawayUser('resetkey');
    users.push(user);
    const handle = await handleOf(user);
    const keyName = `Lost key ${user.identityId.slice(0, 8)}`;

    const { context, page } = await freshPage(browser);
    try {
      await addVirtualAuthenticator(page);
      await submitPassword(page, user.email);
      await expectSignedIn(page);
      await openSecurityTab(page, handle);
      const keys = block(page, COPY.securityKeysTitle);
      await keys
        .getByRole('textbox', { name: COPY.keyName, exact: true })
        .fill(keyName);
      await keys
        .getByRole('button', { name: COPY.addKey, exact: true })
        .click();
      await expect(keys.getByText(keyName, { exact: true })).toBeVisible();
      // Before the reset the identity holds the key, so its absence after
      // the reset is the reset's doing.
      expect(await secondFactorCredentialsLeft(user.identityId)).toContain(
        'webauthn'
      );
    } finally {
      await context.close();
    }

    const reset = await resetSecondFactor(user.userId, support!.actor, {
      invalidatePassword: false,
    });
    expect(errorCodes(reset)).toEqual([]);
    expect(
      reset.body.data?.adminResetUserSecondFactor.removedCredentialTypes
    ).toContain('webauthn');
    expect(await secondFactorCredentialsLeft(user.identityId)).toEqual([]);
  });

  test('US3-AS3 a passkey still signs in without a password; once an authenticator app is enrolled, the second step follows the passkey (risk R8)', async ({
    browser,
  }) => {
    // The tag reaches the display name in the user menu: it must not carry
    // the word the sign-in page's passkey control is matched on.
    const user = await createThrowawayUser('pwless');
    users.push(user);
    const handle = await handleOf(user);

    const { context, page } = await freshPage(browser);
    try {
      await addVirtualAuthenticator(page);
      await submitPassword(page, user.email);
      await expectSignedIn(page);
      await openSecurityTab(page, handle);
      await page
        .getByRole('button', { name: ADD_PASSKEY, exact: true })
        .click();
      await expect
        .poll(() => credentialTypes(user.identityId))
        .toContain('passkey');

      // Passwordless, as before this feature.
      await logOut(page);
      await navigateToLoginPageFromMenu(baseUrl, page);
      await page.getByRole('button', { name: PASSKEY }).click();
      await expectSignedIn(page);
      await expect(secondStepHeading(page)).toHaveCount(0);

      await openSecurityTab(page, handle);
      const secret = await enrolAuthenticatorOnPage(page);
      await expect(
        block(page, COPY.authenticatorTitle).getByText(
          COPY.authenticatorActive,
          { exact: true }
        )
      ).toBeVisible();
      // The passkey is no second factor, so the app is the first one: the
      // section suggests a second way (D55).
      await expect(
        page.getByText(COPY.secondWaySuggested, { exact: true })
      ).toBeVisible();

      // The passkey is the first step only: the code is asked after it.
      await logOut(page);
      await navigateToLoginPageFromMenu(baseUrl, page);
      await page.getByRole('button', { name: PASSKEY }).click();
      await expect(secondStepHeading(page)).toBeVisible();
      await submitSecondStep(page, secondStepCodeField(page), totpCode(secret));
      await expectSignedIn(page);
      // The passkey that began this sign-in is not counted: one way, the app.
      await expectOneWaySecondFactorSession(page, 'totp');
    } finally {
      await context.close();
    }
  });
});
