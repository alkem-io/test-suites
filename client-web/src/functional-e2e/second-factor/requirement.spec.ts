// plan: second-factor-test-plan.md
//
// An organisation's rule, as its members meet it in the browser: the switch in
// the organisation's settings, the reminder in grace, the refusal once the
// deadline has passed (mid-session and at start-up), and the web ID token
// presented as a bearer by a refused sign-in; and, for a member with one way
// to pass the second step, the reminder, Security and /second-factor asking for
// a second (D55). Always an organisation rule on a throwaway organisation —
// never the platform rule.
//
// Ported to server-go on 2026-12-14 (develop 3f4861a). The walks in grace run.
// The two past the deadline need the rule's switch-on time moved back, which
// nothing but SQL can do on server-go: they are written against server-go and
// skipped.
import { expect, test, type Page } from '@playwright/test';
import { print } from 'graphql';
import { testConfig, ViewerDocument } from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import {
  errorCodes,
  readOrganizationSecondFactorRequired,
  readSecondFactorRequirement,
  setOrganizationRule,
} from '../../../../server-api/src/functional-api/second-factor/_support/graphql';
import {
  enrolTotp,
  loginWithPassword,
  secondFactorCredentialsLeft,
} from '../../../../server-api/src/functional-api/second-factor/_support/kratos';
import { ageRuleSince } from '../../../../server-api/src/functional-api/second-factor/_support/phoenix-gap';
import {
  createThrowawayUser,
  deleteThrowawayUsers,
  withThrowawayOrganization,
  type ThrowawayUser,
} from '../../../../server-api/src/functional-api/second-factor/_support/throwaway';
import { totpCode } from '../../../../server-api/src/functional-api/second-factor/_support/totp';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import { welcomeHeading } from '../authentication/common-authentication-page-elements';
import {
  COPY,
  baseUrl,
  block,
  expectRefusalPage,
  expectSignedIn,
  expectStaysAbsent,
  freshPage,
  generateRecoveryCodesOnPage,
  getQuietly,
  handleOf,
  openSecurityTab,
  requirementRead,
  secondStepCodeField,
  secondStepHeading,
  sessionSecondFactor,
  signInAgainFromRefusalPage,
  submitPassword,
  submitSecondStep,
} from './second-factor.helpers';

let member: ThrowawayUser | undefined;
let orgAdmin: ThrowawayUser | undefined;
/** Members with one way to pass the second step, made by the D55 walks. */
const oneWayMembers: ThrowawayUser[] = [];

/** A throwaway member whose one way to pass the second step is the app. */
const oneWayMember = async (
  tag: string
): Promise<{ user: ThrowawayUser; handle: string; secret: string }> => {
  const user = await createThrowawayUser(tag);
  oneWayMembers.push(user);
  const handle = await handleOf(user);
  const secret = await enrolTotp(
    (await loginWithPassword(user.email)).sessionToken
  );
  expect(await secondFactorCredentialsLeft(user.identityId)).toEqual(['totp']);
  return { user, handle, secret };
};

/** The password, then the code, on the sign-in page. */
const signInWithCode = async (
  page: Page,
  email: string,
  secret: string
): Promise<void> => {
  await submitPassword(page, email);
  await expect(secondStepHeading(page)).toBeVisible();
  await submitSecondStep(page, secondStepCodeField(page), totpCode(secret));
};

/** The organisation's handle: the `/organization/<handle>/…` segment of its pages. */
const organizationHandle = async (
  organizationId: string,
  admin: ThrowawayUser
): Promise<string> => {
  const { node } = must(
    await readOrganization(organizationId, admin.actor),
    'read the organisation'
  );
  if (!node) throw new Error('second-factor: the organisation is not served');
  return node.handle;
};

/** The viewer read with only a bearer — no cookie, no storage state. */
const viewerWithBearer = async (token: string) => {
  const response = await fetch(testConfig.graphqlUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query: print(ViewerDocument) }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.json().catch(() => ({}))) as {
    errors?: { extensions?: { code?: string } }[];
    error?: { code?: string };
    code?: string;
  };
  return {
    status: response.status,
    codes: [
      ...(body.errors ?? []).map(e => String(e.extensions?.code)),
      ...(body.error?.code ? [body.error.code] : []),
      ...(body.code ? [body.code] : []),
    ],
  };
};

/** date-fns `PPP` in en-US ("November 26th, 2026"), the reminder's format. */
const longDate = (date: Date): string => {
  const day = date.getDate();
  const suffix =
    day % 100 >= 11 && day % 100 <= 13
      ? 'th'
      : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th');
  const month = date.toLocaleString('en-US', { month: 'long' });
  return `${month} ${day}${suffix}, ${date.getFullYear()}`;
};

test.describe('US4 — an organisation requires a second factor', () => {
  test.beforeAll(async () => {
    member = await createThrowawayUser('reqmember');
    orgAdmin = await createThrowawayUser('reqorgadmin');
  });

  test.afterAll(async () => {
    await deleteThrowawayUsers([member, orgAdmin, ...oneWayMembers]);
  });

  test('the switch persists; grace shows the reminder once per browser session', async ({
    browser,
  }) => {
    const memberHandle = await handleOf(member!);
    const adminActor = orgAdmin!.actor;

    await withThrowawayOrganization(
      { admin: orgAdmin!, associates: [member!] },
      async organization => {
        expect(
          errorCodes(
            await setOrganizationRule(organization.id, true, adminActor)
          )
        ).toEqual([]);
        const orgHandle = await organizationHandle(organization.id, orgAdmin!);

        await test.step('US4-AS2 the organisation settings switch persists', async () => {
          const { context, page } = await freshPage(browser);
          try {
            await submitPassword(page, orgAdmin!.email);
            await expectSignedIn(page);
            await page.goto(
              `${baseUrl}/organization/${orgHandle}/settings/settings`
            );
            const ruleSwitch = page.getByRole('switch', {
              name: COPY.orgRuleSwitch,
              exact: true,
            });
            await expect(ruleSwitch).toBeChecked();
            const confirmTurnOff = page.getByRole('button', {
              name: COPY.orgRuleTurnOffConfirm,
              exact: true,
            });

            // Turning the rule off asks first; dismissing the question keeps it.
            await ruleSwitch.click();
            await expect(confirmTurnOff).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(confirmTurnOff).toHaveCount(0);
            await page.reload();
            await expect(ruleSwitch).toBeChecked();
            expect(
              await readOrganizationSecondFactorRequired(
                organization.id,
                adminActor
              )
            ).toBe(true);

            for (const next of [false, true]) {
              await ruleSwitch.click();
              if (!next) await confirmTurnOff.click();
              await expect
                .poll(() =>
                  readOrganizationSecondFactorRequired(
                    organization.id,
                    adminActor
                  )
                )
                .toBe(next);
              await page.reload();
              await (next
                ? expect(ruleSwitch).toBeChecked()
                : expect(ruleSwitch).not.toBeChecked());
            }
          } finally {
            await context.close();
          }
        });

        await test.step('US4-AS3 in grace the reminder shows the deadline and a link to Security, once per browser session', async () => {
          const { context, page } = await freshPage(browser);
          try {
            await submitPassword(page, member!.email);
            await expectSignedIn(page);
            const requirement = await sessionSecondFactor(page);
            expect(requirement).toMatchObject({
              covered: true,
              satisfied: false,
            });

            const reminder = page
              .getByRole('status')
              .filter({ hasText: COPY.reminderPrefix });
            await expect(reminder).toContainText(
              COPY.reminderText(longDate(new Date(requirement.deadline!)))
            );
            await expect(
              reminder.getByRole('link', {
                name: COPY.reminderAction,
                exact: true,
              })
            ).toHaveAttribute(
              'href',
              new RegExp(
                `/user/${memberHandle}/settings/security#two-step-verification$`
              )
            );

            await reminder
              .getByRole('button', { name: COPY.reminderDismiss, exact: true })
              .click();
            await expect(reminder).toHaveCount(0);
            // The absence after a reload means something only once the read
            // the reminder renders from has been answered in full.
            const reread = requirementRead(page);
            await page.reload();
            await (await reread).finished();
            await expectSignedIn(page);
            await expectStaysAbsent(
              reminder,
              'the dismissed reminder came back after a reload'
            );
          } finally {
            await context.close();
          }

          // A new browser session shows it again: the dismissal lasts one session.
          const next = await freshPage(browser);
          try {
            await submitPassword(next.page, member!.email);
            await expectSignedIn(next.page);
            await expect(
              next.page
                .getByRole('status')
                .filter({ hasText: COPY.reminderPrefix })
            ).toBeVisible();
          } finally {
            await next.context.close();
          }
        });
      }
    );
  });

  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): both steps need an organisation rule past its deadline.
  // On server-go the rule's switch-on time can only be moved back by SQL (`ageRuleSince`, server-api
  // …/second-factor/_support/phoenix-gap.ts, throws), and specs may not touch the database. Written against
  // server-go and never run, so it may be wrong in detail. Changed from the legacy walk: the bearer's refusal is the
  // gateway's 403 (legacy: a GraphQL answer of 200); the memo PDF route and the control with the member's
  // non-interactive token are gone, because server-go refuses before any route and serves no such token.
  test.skip('US4-AS4 past the deadline the next navigation, and the next sign-in, land on /second-factor; D22 its ID token is refused as a bearer', async ({
    browser,
  }) => {
    await withThrowawayOrganization(
      { admin: orgAdmin!, associates: [member!] },
      async organization => {
        expect(
          errorCodes(
            await setOrganizationRule(organization.id, true, orgAdmin!.actor)
          )
        ).toEqual([]);

        await test.step('US4-AS4 past the deadline, the next navigation of a signed-in session lands on /second-factor', async () => {
          const { context, page } = await freshPage(browser);
          try {
            await submitPassword(page, member!.email);
            await expectSignedIn(page);

            // The server reads the rule on every request: no wait after this.
            await ageRuleSince({ organizationId: organization.id }, 15);
            await welcomeHeading(page).click();
            await expectRefusalPage(page);
          } finally {
            await context.close();
          }
        });

        await test.step('US4-AS4/D22 a sign-in past the deadline lands on /second-factor, and its ID token is refused as a bearer', async () => {
          const { context, page } = await freshPage(browser);
          try {
            await submitPassword(page, member!.email);
            await expectRefusalPage(page);

            const hint = await getQuietly(
              page.request,
              `${baseUrl}/api/auth/oidc/id-token-hint`
            );
            expect(hint.status()).toBe(200);
            const body = (await hint.json()) as {
              id_token?: string;
              second_factor_required?: boolean;
            };
            expect(body.second_factor_required).toBe(true);
            expect(typeof body.id_token).toBe('string');
            const idToken = body.id_token!;

            // The ID token alone, no cookie: refused, not served and not 401.
            const refused = await viewerWithBearer(idToken);
            expect(refused.status).toBe(403);
            expect(refused.codes).toContain('SECOND_FACTOR_REQUIRED');
          } finally {
            await context.close();
          }
        });
      }
    );
  });

  test('D55 in grace, a one-way sign-in: the reminder and Security ask for a second way; once the flow holds two, Security says to sign in again; signed in again, neither shows', async ({
    browser,
    browserName,
  }) => {
    const { user, handle, secret } = await oneWayMember('reqgraceway');
    const securityHref = new RegExp(
      `/user/${handle}/settings/security#two-step-verification$`
    );
    const notices = (page: Page) => ({
      needed: page.getByText(COPY.secondWayNeeded, { exact: true }),
      added: page.getByText(COPY.secondWayAdded, { exact: true }),
    });

    await withThrowawayOrganization(
      { admin: orgAdmin!, associates: [user] },
      async organization => {
        expect(
          errorCodes(
            await setOrganizationRule(organization.id, true, orgAdmin!.actor)
          )
        ).toEqual([]);

        await test.step('D55 the reminder and Security ask for a second way; with two in the flow, Security says to sign in again', async () => {
          const { context, page } = await freshPage(browser);
          try {
            await signInWithCode(page, user.email, secret);
            await expectSignedIn(page);
            // The second step passed and the sign-in counted one way: on
            // server-go that is `satisfied` beside `secondWayNeeded`.
            const requirement = await sessionSecondFactor(page);
            expect(requirement).toMatchObject({
              covered: true,
              satisfied: true,
              secondWayNeeded: true,
            });

            const reminder = page
              .getByRole('status')
              .filter({ hasText: COPY.reminderSecondWayPrefix });
            await expect(reminder).toContainText(
              COPY.reminderSecondWayText(
                longDate(new Date(requirement.deadline!))
              )
            );
            await expect(
              reminder.getByRole('link', {
                name: COPY.reminderSecondWayAction,
                exact: true,
              })
            ).toHaveAttribute('href', securityHref);
            // Shown in place of the first-factor reminder, not beside it.
            await expect(
              page.getByRole('status').filter({ hasText: COPY.reminderPrefix })
            ).toHaveCount(0);

            await openSecurityTab(page, handle);
            await expect(notices(page).needed).toBeVisible();
            await generateRecoveryCodesOnPage(page, context, browserName);
            // The sign-in still counted one; the flow now holds two.
            await expect(notices(page).added).toBeVisible();
            await expect(notices(page).needed).toHaveCount(0);
            expect(await secondFactorCredentialsLeft(user.identityId)).toEqual([
              'lookup_secret',
              'totp',
            ]);
          } finally {
            await context.close();
          }
        });

        await test.step('D55 signed in again with two ways, no reminder and no second-way notice', async () => {
          const { context, page } = await freshPage(browser);
          try {
            await signInWithCode(page, user.email, secret);
            await expectSignedIn(page);
            expect(await sessionSecondFactor(page)).toMatchObject({
              covered: true,
              satisfied: true,
              secondWayNeeded: false,
            });

            // Each absence means something only once the read the reminder
            // and the section render from has been answered in full.
            const reread = requirementRead(page);
            await page.reload();
            await (await reread).finished();
            await expectSignedIn(page);
            await expectStaysAbsent(
              page.getByRole('status').filter({
                hasText: new RegExp(
                  `${COPY.reminderPrefix}|${COPY.reminderSecondWayPrefix}`
                ),
              }),
              'a reminder showed for a sign-in that meets the rule'
            );

            const sectionRead = requirementRead(page);
            await openSecurityTab(page, handle);
            await (await sectionRead).finished();
            await expect(
              block(page, COPY.recoveryTitle).getByText(COPY.recoveryActive, {
                exact: true,
              })
            ).toBeVisible();
            await expectStaysAbsent(
              notices(page).needed.or(notices(page).added),
              'a second-way notice showed for a sign-in that counted two ways'
            );
          } finally {
            await context.close();
          }
        });
      }
    );
  });

  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): needs an organisation rule past its deadline, which only
  // SQL can make on server-go (`ageRuleSince` throws). Written against server-go and never run.
  test.skip('D55 past the deadline, a one-way sign-in lands on /second-factor and is asked for a second way; adding one there and signing in again gets through', async ({
    browser,
    browserName,
  }) => {
    const { user, secret } = await oneWayMember('reqpastway');

    await withThrowawayOrganization(
      { admin: orgAdmin!, associates: [user] },
      async organization => {
        expect(
          errorCodes(
            await setOrganizationRule(organization.id, true, orgAdmin!.actor)
          )
        ).toEqual([]);
        await ageRuleSince({ organizationId: organization.id }, 15);

        const { context, page } = await freshPage(browser);
        try {
          // Both steps, so the refusal is the count's and not the second
          // step's: the page asks for a second way, not for a first factor.
          await signInWithCode(page, user.email, secret);
          await expectRefusalPage(page, COPY.pageSecondWay);
          const refused = await readSecondFactorRequirement(
            await sessionActor(page)
          );
          expect(errorCodes(refused)).toContain('SECOND_FACTOR_REQUIRED');

          await generateRecoveryCodesOnPage(page, context, browserName, {
            onRefusalPage: true,
          });
          await expect(
            page.getByText(COPY.pageEnrolled, { exact: true })
          ).toBeVisible();
          await expect(
            page.getByText(COPY.pageSecondWay, { exact: true })
          ).toHaveCount(0);

          await signInAgainFromRefusalPage(page, user.email, secret);
          await expectSignedIn(page);
          expect(new URL(page.url()).pathname).not.toBe('/second-factor');
          expect(await sessionSecondFactor(page)).toMatchObject({
            covered: true,
            satisfied: true,
            secondWayNeeded: false,
          });
        } finally {
          await context.close();
        }
      }
    );
  });
});
