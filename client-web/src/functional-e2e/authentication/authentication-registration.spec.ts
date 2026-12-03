import { test, expect, type Page } from '@playwright/test';
import {
  navigateToRegistrationFromAcceptTerms,
  navigateToRegistrationFromSignUpFillFormAndContinue,
} from './login-page-objects';
import {
  fillUpSignUpPageElements,
  fillUpSignUpPasswordElements,
} from '../identity-flows/registration-page-objects';
import {
  fillUpSignInPageElements,
  pressSignInButtonSignInPage,
} from '../identity-flows/signin-page-objects';
import { expectSignedIn } from '../my-dashboard/my-dashboard-page-objects';
import {
  nextButton,
} from './common-authentication-page-elements';
import { deleteIdentity, findIdentityByEmail, listActors, readViewer, testConfig, TestUser, UniqueIDGenerator, waitForVerificationLink } from '@alkemio/tests-lib';
import { must, sessionActor } from '../helpers/lib-actor.helper';

const password = process.env.AUTH_TEST_HARNESS_PASSWORD || testConfig.password;
const baseUrl = process.env.ALKEMIO_BASE_URL || testConfig.baseUrl;

/** Every address this file registered, so afterAll can remove its identity. */
const registeredEmails: string[] = [];

/** The Alkemio user behind an email, read by the platform admin (users-admin; the email filter needs READ_USER_PII). */
const findAlkemioUser = async (email: string) => {
  const found = must(await listActors({ email }, TestUser.GLOBAL_ADMIN, 5), `actors(email: ${email})`);
  return found.actors.edges[0]?.node ?? null;
};

/**
 * The sign-up was not only accepted by Kratos: the first sign-in created the
 * Alkemio user, and that user carries the names typed into the form. Read two
 * ways — as the new session itself (`viewer`) and by the platform admin by email —
 * and they must be the same record.
 */
const expectAlkemioUserRegistered = async (
  page: Page,
  email: string,
  firstName: string,
  lastName: string
) => {
  const viewer = must(await readViewer(await sessionActor(page)), 'viewer(new session)').viewer;
  const me = viewer.actor as { id: string; email?: string | null; firstName?: string | null; lastName?: string | null; about?: { displayName?: string | null } | null } | null;
  expect(me, `Alkemio user for the new session of ${email}`).toBeTruthy();
  // Rebaseline candidate: the server composes displayName as "<first> <last>".
  expect(me!.about?.displayName).toBe(`${firstName} ${lastName}`);
  expect(me!.email).toBe(email);
  expect(me!.firstName).toBe(firstName);
  expect(me!.lastName).toBe(lastName);

  const user = await findAlkemioUser(email);
  expect(user, `Alkemio user with email ${email}`).toBeTruthy();
  expect(user!.id).toBe(me!.id);
};

// File level, so it also runs when a failure retires the worker mid-file: removes the Kratos identity of every
// address this file registered. PHOENIX GAP: there is no user deletion mutation, so the Alkemio user stays.
test.afterAll(async () => {
  const failures: string[] = [];
  for (const email of registeredEmails.splice(0)) {
    try {
      const identity = await findIdentityByEmail(email);
      if (identity) await deleteIdentity(identity.id);
    } catch (e) {
      failures.push(`${email}: ${(e as Error).message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`could not remove registered identities: ${failures.join('; ')}`);
  }
});

test.describe('Authentication - Registration Flows', () => {
  // Run serially: each test waits on the shared Swarmail inbox for its own
  // recipient's verification email (read, never pruned).
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  /**
   * Creates a real user with a unique email (test+{uniqueId}@alkem.io) through
   * the sign-up form and email verification; removed in the file's afterAll.
   */
  test('user successful registration with email verification', async ({
    page,
  }) => {
    test.setTimeout(60000); // Extended timeout for email-dependent flow

    const uniqueId = UniqueIDGenerator.getID();
    const userEmail = `test+${uniqueId}@alkem.io`;
    registeredEmails.push(userEmail);

    // Navigate to registration and accept terms
    await navigateToRegistrationFromAcceptTerms(baseUrl, page);

    // Fill in registration form
    await fillUpSignUpPageElements(userEmail, 'Test', 'Alkemio', page);
    await nextButton(page).click();

    // Set password
    await fillUpSignUpPasswordElements(password, page);
    await nextButton(page).click();

    // Phoenix's Kratos has no `show_verification_ui` hook after registration (phoenix/deploy/*/kratos.yml), so the
    // client does not show the "Verify your email" step: the browser returns to the app signed out. The oracle is
    // the verification mail below.
    await expect(page.getByRole('heading', { name: 'Verify your email' })).toHaveCount(0);

    // The verification mail for THIS address — read scoped to the recipient,
    // so other flows' mail in the shared inbox is neither matched nor removed.
    const verificationLink = await waitForVerificationLink(userEmail);

    await page.goto(verificationLink);
    await expect(page.getByText('You successfully verified')).toBeVisible({
      timeout: 10000,
    });
    const continueLink = page.getByRole('link', { name: 'Continue' });
    if (await continueLink.isVisible({ timeout: 5000 }).catch(() => false)) {
      await continueLink.click();
    }

    await expect(
      page.getByRole('heading', { name: 'Sign in' })
    ).toBeVisible({ timeout: 10000 });

    // Sign in with new account
    await fillUpSignInPageElements(userEmail, password, page);
    await pressSignInButtonSignInPage(page);

    // Verify successful login
    await expectSignedIn(page);

    // The Alkemio user exists with the names typed into the form.
    await expectAlkemioUserRegistered(page, userEmail, 'Test', 'Alkemio');
  });

  // Previously skipped for client-web bug #8317; re-enabled against the CRD
  // registration flow (accept terms + fill form on the same step, then password).
  test('user registration with accept terms first then fill form', async ({
    page,
  }) => {
    test.setTimeout(60000);

    const uniqueId = UniqueIDGenerator.getID();
    const userEmail = `test+${uniqueId}@alkem.io`;
    registeredEmails.push(userEmail);

    // Navigate and fill form with pre-accepted terms
    await navigateToRegistrationFromSignUpFillFormAndContinue(
      baseUrl,
      page,
      userEmail,
      'Test',
      'Alkemio'
    );

    // Set password and advance (CRD password step uses the "Next" button)
    await fillUpSignUpPasswordElements(password, page);
    await nextButton(page).click();

    // No "Verify your email" step on Phoenix (see the first test); the verification mail is the oracle.

    // The verification mail for THIS address — read scoped to the recipient,
    // so other flows' mail in the shared inbox is neither matched nor removed.
    const verificationLink = await waitForVerificationLink(userEmail);

    await page.goto(verificationLink);
    await expect(page.getByText('You successfully verified')).toBeVisible({
      timeout: 10000,
    });
    const continueLink = page.getByRole('link', { name: 'Continue' });
    if (await continueLink.isVisible({ timeout: 5000 }).catch(() => false)) {
      await continueLink.click();
    }

    await expect(
      page.getByRole('heading', { name: 'Sign in' })
    ).toBeVisible({ timeout: 10000 });

    // Sign in with new account
    await fillUpSignInPageElements(userEmail, password, page);
    await pressSignInButtonSignInPage(page);

    // Verify successful login
    await expectSignedIn(page);

    // The Alkemio user exists with the names typed into the form.
    await expectAlkemioUserRegistered(page, userEmail, 'Test', 'Alkemio');
  });
});
