// plan: second-factor-test-plan.md
//
// Recovery codes in Security, signing in with one, and the support reset of a
// member covered by an organisation rule whose deadline has passed: the next
// sign-in lands on /second-factor, which is the only thing the session can
// reach until two ways to pass the second step are set up (D55) and the
// member signs in again.
//
// Ported to server-go on 2026-12-14 (develop 3f4861a). The three recovery-code
// walks run. The reset walk needs a rule past its deadline, which nothing but
// SQL can make on server-go: it is written against server-go and skipped.
import { expect, test, type Page } from '@playwright/test';
import { PlatformRole } from '@alkemio/tests-lib';
import {
  errorCodes,
  readSecondFactorRequirement,
  resetSecondFactor,
  setOrganizationRule,
} from '../../../../server-api/src/functional-api/second-factor/_support/graphql';
import { secondFactorCredentialsLeft } from '../../../../server-api/src/functional-api/second-factor/_support/kratos';
import { ageRuleSince } from '../../../../server-api/src/functional-api/second-factor/_support/phoenix-gap';
import {
  createThrowawayUser,
  deleteThrowawayUsers,
  withThrowawayOrganization,
  type ThrowawayUser,
} from '../../../../server-api/src/functional-api/second-factor/_support/throwaway';
import {
  totpCode,
  wrongTotpCode,
} from '../../../../server-api/src/functional-api/second-factor/_support/totp';
import { sessionActor } from '../helpers/lib-actor.helper';
import { fillSecret } from '../helpers/login.helper';
import {
  COPY,
  baseUrl,
  block,
  enrolAuthenticatorOnPage,
  expectRefusalPage,
  expectSignedIn,
  generateRecoveryCodesOnPage,
  refusalPageRequests,
  freshPage,
  handleOf,
  openSecurityTab,
  removeRoleUser,
  secondStepCodeField,
  secondStepHeading,
  secondStepRecoveryField,
  seedRoleUser,
  sessionSecondFactor,
  shownAuthenticatorKey,
  signInAgainFromRefusalPage,
  submitPassword,
  submitSecondStep,
} from './second-factor.helpers';

test.describe.configure({ mode: 'serial' });

let member: ThrowawayUser | undefined;
let orgAdmin: ThrowawayUser | undefined;
let handle = '';
let secret = '';

const recoveryBlock = (page: Page) => block(page, COPY.recoveryTitle);

/** Signs the member in with both steps and opens their Security tab. */
const signInWithCode = async (page: Page): Promise<void> => {
  await submitPassword(page, member!.email);
  await expect(secondStepHeading(page)).toBeVisible();
  await submitSecondStep(page, secondStepCodeField(page), totpCode(secret));
  await expectSignedIn(page);
  await openSecurityTab(page, handle);
};

test.describe('US2 — recovery codes and the support reset', () => {
  test.beforeAll(async () => {
    member = await createThrowawayUser('recmember');
    orgAdmin = await createThrowawayUser('recorgadmin');
    handle = await handleOf(member);
  });

  test.afterAll(async () => {
    await deleteThrowawayUsers([member, orgAdmin]);
  });

  test('US2-AS4 with no factor, "Generate recovery codes" is disabled and says why', async ({
    browser,
  }) => {
    const { context, page } = await freshPage(browser);
    try {
      await submitPassword(page, member!.email);
      await expectSignedIn(page);
      const authenticator = await openSecurityTab(page, handle);
      // Positive control: the section rendered, with the setup form.
      await expect(
        authenticator.getByRole('button', { name: COPY.confirm, exact: true })
      ).toBeVisible();
      const recovery = recoveryBlock(page);
      await expect(
        recovery.getByText(COPY.needsFactor, { exact: true })
      ).toBeVisible();
      await expect(
        recovery.getByRole('button', { name: COPY.generate, exact: true })
      ).toBeDisabled();
    } finally {
      await context.close();
    }
  });

  test('US2-AS1/AS9 codes are shown once with copy and a notice; removing them offers "Generate" again', async ({
    browser,
    browserName,
  }) => {
    const { context, page } = await freshPage(browser);
    try {
      await submitPassword(page, member!.email);
      await expectSignedIn(page);
      await openSecurityTab(page, handle);
      secret = await enrolAuthenticatorOnPage(page);
      await expect(
        block(page, COPY.authenticatorTitle).getByText(
          COPY.authenticatorActive,
          { exact: true }
        )
      ).toBeVisible();

      await generateRecoveryCodesOnPage(page, context, browserName);
      expect(await secondFactorCredentialsLeft(member!.identityId)).toEqual([
        'lookup_secret',
        'totp',
      ]);

      const recovery = recoveryBlock(page);
      await recovery
        .getByRole('button', { name: COPY.removeRecovery, exact: true })
        .click();
      const dialog = page.getByRole('alertdialog', {
        name: COPY.removeRecoveryTitle,
      });
      await expect(dialog).toBeVisible();
      await dialog
        .getByRole('button', { name: COPY.removeRecovery, exact: true })
        .click();
      await expect(dialog).toBeHidden();
      // The identity, not only the screen: the confirm removed the codes.
      await expect
        .poll(() => secondFactorCredentialsLeft(member!.identityId))
        .toEqual(['totp']);
      await expect(
        recovery.getByRole('button', { name: COPY.generate, exact: true })
      ).toBeEnabled();
      await expect(
        recovery.getByText(COPY.recoveryActive, { exact: true })
      ).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('US2-AS2 new codes sign in through "Use a recovery code"', async ({
    browser,
    browserName,
  }) => {
    let codes: string[] = [];
    const setup = await freshPage(browser);
    try {
      await signInWithCode(setup.page);
      codes = await generateRecoveryCodesOnPage(
        setup.page,
        setup.context,
        browserName
      );
    } finally {
      await setup.context.close();
    }

    const { context, page } = await freshPage(browser);
    try {
      await submitPassword(page, member!.email);
      await expect(secondStepHeading(page)).toBeVisible();
      await page
        .getByRole('button', { name: COPY.useRecoveryCode, exact: true })
        .click();
      await submitSecondStep(page, secondStepRecoveryField(page), codes[0]);
      await expectSignedIn(page);
      // The second step was passed, with a recovery code, and the sign-in
      // counted both ways the member holds.
      const session = await sessionSecondFactor(page);
      expect(session).toMatchObject({
        satisfied: true,
        secondWayNeeded: false,
      });
      expect(session.authMethods).toContain('lookup_secret');
    } finally {
      await context.close();
    }
  });

  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): the walk starts from an organisation rule past its
  // deadline. On server-go the rule's switch-on time can only be moved back by SQL (`ageRuleSince`,
  // server-api …/second-factor/_support/phoenix-gap.ts, throws), and specs may not touch the database. Everything
  // else the walk uses is served: the rule switch, the support reset, /second-factor and its settings flow. Written
  // against server-go and never run, so it may be wrong in detail. The legacy wait for the reset's marker (read
  // from Redis) is gone with the store: on server-go a sign-in not later than the reset's cut-off is sent back to the
  // password step, which `signInAgainFromRefusalPage` and the sign-in page handle as any member would.
  test.skip('US2-AS8/US4-AS6 after a reset past the organisation deadline, sign-in lands on /second-factor; enrolling there asks for a second way (D55); with two, signing in again opens the platform', async ({
    browser,
    browserName,
  }) => {
    const support = await seedRoleUser(PlatformRole.SUPPORT, 'support');
    try {
      await withThrowawayOrganization(
        { admin: orgAdmin!, associates: [member!] },
        async organization => {
          const switched = await setOrganizationRule(
            organization.id,
            true,
            orgAdmin!.actor
          );
          expect(errorCodes(switched)).toEqual([]);
          await ageRuleSince({ organizationId: organization.id }, 15);

          const reset = await resetSecondFactor(member!.userId, support.actor, {
            invalidatePassword: false,
          });
          expect(errorCodes(reset)).toEqual([]);
          expect(
            reset.body.data?.adminResetUserSecondFactor.removedCredentialTypes
          ).toEqual(expect.arrayContaining(['totp', 'lookup_secret']));

          const { context, page } = await freshPage(browser);
          const watch = refusalPageRequests(page);
          try {
            await submitPassword(page, member!.email);
            await expectRefusalPage(page);

            // The rest of the platform is refused: a page sends the session
            // back here, and the API answers with the refusal code.
            await page.goto(`${baseUrl}/home`);
            await page.waitForURL(url => url.pathname === '/second-factor', {
              timeout: 30_000,
            });
            // The gateway refuses the session before GraphQL runs: 403.
            const refused = await readSecondFactorRequirement(
              await sessionActor(page)
            );
            expect(errorCodes(refused)).toContain('SECOND_FACTOR_REQUIRED');

            // A wrong code resumes on this page with the identity provider's
            // message, not on any other card.
            const authenticator = block(page, COPY.authenticatorTitle);
            const codeField = authenticator.getByRole('textbox', {
              name: COPY.codeFromApp,
              exact: true,
            });
            const verdict = codeField
              .and(page.locator('[aria-invalid="true"]'))
              .or(authenticator.getByRole('alert'));
            // Once the block is rendered and before the wrong code, it carries
            // neither verdict, so either one after it is the answer to that code.
            const key = await shownAuthenticatorKey(page);
            await expect(verdict).toHaveCount(0);
            await fillSecret(codeField, wrongTotpCode(key));
            await authenticator
              .getByRole('button', { name: COPY.confirm, exact: true })
              .click();
            // The answer is shown in place (the code is submitted as JSON), so
            // the page stays where it is rather than reloading on a new flow.
            await expect(page).toHaveURL(
              url => new URL(url).pathname === '/second-factor'
            );
            await expect(
              page.getByRole('heading', { name: COPY.pageTitle, exact: true })
            ).toBeVisible();
            // The field-level error, or an alert of this form: whichever the
            // identity provider attached its message to. Never any alert on
            // the page.
            await expect(verdict.first()).toBeVisible();

            const enrolledSecret = await enrolAuthenticatorOnPage(page);
            // One way is not enough under the rule (D55): the page asks for a
            // second and keeps the settings flow on screen, with "Sign in
            // again" still offered beside it.
            await expect(
              page.getByText(COPY.pageSecondWay, { exact: true })
            ).toBeVisible();
            await expect(
              page.getByText(COPY.pageEnrolled, { exact: true })
            ).toHaveCount(0);
            await expect(
              page.getByRole('link', { name: COPY.signInAgain, exact: true })
            ).toBeVisible();
            expect(
              await secondFactorCredentialsLeft(member!.identityId)
            ).toEqual(['totp']);

            // The second way: recovery codes, in the same section.
            await generateRecoveryCodesOnPage(page, context, browserName, {
              onRefusalPage: true,
            });
            await expect(
              page.getByText(COPY.pageEnrolled, { exact: true })
            ).toBeVisible();
            await expect(
              page.getByText(COPY.pageSecondWay, { exact: true })
            ).toHaveCount(0);
            expect(
              await secondFactorCredentialsLeft(member!.identityId)
            ).toEqual(['lookup_secret', 'totp']);

            await signInAgainFromRefusalPage(
              page,
              member!.email,
              enrolledSecret
            );
            await expectSignedIn(page);
            expect(new URL(page.url()).pathname).not.toBe('/second-factor');
            // The second step passed, and the count the server took at this
            // sign-in is two: the app and the codes.
            expect(await sessionSecondFactor(page)).toMatchObject({
              covered: true,
              satisfied: true,
              secondWayNeeded: false,
            });

            // Nothing the page needed sat behind an unreachable host or was
            // refused from behind the edge — and the page's own requests were
            // seen, so that answer covers them.
            expect(watch.sent).not.toEqual([]);
            expect(watch.failed).toEqual([]);
          } finally {
            await context.close();
          }
        }
      );
    } finally {
      await removeRoleUser(support);
    }
  });
});
