// US3-AS1 (review-fix walk): two open email invitations on one organization.
// Resend on row A and then, immediately, on row B must both dispatch (per-row
// in-flight state: A's pending request must not block B), +1 mail each; a second
// Resend on A inside the window shows an ERROR toast "Already resent recently".
//
// @forge-acceptance
//
// Ported to server-go (test-suites#799) and kept skipped: the organization pages open again (DEFECT-1 is fixed since
// server-go 802cf14) and two email invitations on one organization are made through the API, but an organization
// email invitation sends no email, so neither Resend adds a mail (DEFECT-11, see us2-invitee-signup.spec.ts), and
// the readable "Already resent recently" toast is not shown for server-go's INVITATION_RESEND_TOO_SOON (the CLIENT
// GAP in us3-resend.spec.ts). The body is complete: the day both close, delete the skip.
//
// The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-email-invitations/us3-as1-two-rows.spec.ts).

import { expect, test as baseTest } from '@playwright/test';
import { TestUser } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { seedScenarioOrganization } from '../helpers/organization-seed.helper';
import type { OrganizationModel } from '../helpers/scenario.helper';
import { tearDownWalk } from '../organization-user-associates/organization-user-associates.helpers';
import {
  adminToken,
  baseUrl,
  createEmailInvitation,
  escapeRegExp,
  mailsTo,
  runSuffix,
  settledMailsTo,
  TestUserManager,
} from './organization-email-invitations.helpers';

baseTest.describe.configure({ mode: 'serial' });

const orgAdminTest = createPersonaTest(
  `${TestUser.ORGANIZATION_ADMIN}@alkem.io`
);
const emailA = `us081c-twoa-${runSuffix}@example.com`;
const emailB = `us081c-twob-${runSuffix}@example.com`;

let org: OrganizationModel | undefined;

// The invitations are created inside the case: its set-up must not do mail work for a skipped case.
orgAdminTest.afterAll(async () => {
  await tearDownWalk({ organizations: [org] });
});

baseTest.describe('us3-as1-two-rows', () => {
  orgAdminTest(
    'US3-AS1: Resend A then B back-to-back dispatches both; a second Resend on A is an error toast',
    async ({ page }) => {
      orgAdminTest.setTimeout(300_000);
      await TestUserManager.ensure();
      // An organization on its own (no Space is needed): ORGANIZATION_ADMIN is its admin; the platform admin makes
      // the two email invitations, Associate only.
      org = await seedScenarioOrganization('org-email-two-rows');
      const inviter = await adminToken();
      for (const email of [emailA, emailB]) {
        await createEmailInvitation(org.id, email, inviter, {
          roles: ['associate'],
          message: `US3 two rows ${runSuffix}`,
        });
      }
      await Promise.all([settledMailsTo(emailA, 1), settledMailsTo(emailB, 1)]);

      const row = (email: string) =>
        page.getByRole('row', { name: new RegExp(escapeRegExp(email)) });
      const resend = (email: string) =>
        row(email).getByRole('button', { name: 'Resend invitation email' });

      const aBefore = (await mailsTo(emailA)).length;
      const bBefore = (await mailsTo(emailB)).length;
      const graphqlResends: Array<{ at: number; status: number; ok: boolean }> =
        [];
      page.on('response', async r => {
        if (!r.url().includes('graphql')) return;
        const post = r.request().postData() ?? '';
        if (!/ResendMembershipInvitation/.test(post)) return;
        const body = await r.text().catch(() => '');
        graphqlResends.push({
          at: Date.now(),
          status: r.status(),
          ok: !body.includes('"errors"'),
        });
      });

      await page.goto(
        `${baseUrl}/organization/${org.nameId}/settings/associates`
      );
      await expect(row(emailA)).toBeVisible({ timeout: 25_000 });
      await expect(row(emailB)).toBeVisible();
      const rowBefore = {
        a: await row(emailA).innerText(),
        b: await row(emailB).innerText(),
      };

      // Back-to-back: no awaiting of A's outcome before B is clicked.
      await resend(emailA).click();
      await expect(resend(emailB)).toBeEnabled();
      await resend(emailB).click();

      await expect(
        page.getByText('Invitation email sent again').first()
      ).toBeVisible({ timeout: 15_000 });
      expect(await settledMailsTo(emailA, aBefore + 1)).toHaveLength(
        aBefore + 1
      );
      expect(await settledMailsTo(emailB, bBefore + 1)).toHaveLength(
        bBefore + 1
      );
      // Two success toasts (one per row) or at least two successful resend calls.
      await expect
        .poll(() => graphqlResends.filter(r => r.ok).length, {
          timeout: 10_000,
        })
        .toBe(2);
      expect(await row(emailA).innerText()).toEqual(rowBefore.a);
      expect(await row(emailB).innerText()).toEqual(rowBefore.b);

      // Second Resend on A within the window.
      const aAfterFirst = (await settledMailsTo(emailA, aBefore + 1)).length;
      await resend(emailA).click();
      // The refusal is an ERROR toast, not a success one: sonner marks the variant on the toast element
      // (`data-type`), so the oracle is the typed element with the readable message.
      const errorToast = page
        .locator('[data-sonner-toast][data-type="error"]')
        .filter({
          hasText: 'Already resent recently — try again in a few minutes',
        });
      await expect(errorToast).toBeVisible({ timeout: 15_000 });
      expect(await settledMailsTo(emailA, aAfterFirst)).toHaveLength(
        aAfterFirst
      );
      // Entries are pushed once each response body has been read; wait for the third.
      await expect
        .poll(() => graphqlResends.length, { timeout: 10_000 })
        .toBe(3);
      expect(graphqlResends.filter(r => r.ok)).toHaveLength(2);
    }
  );
});
