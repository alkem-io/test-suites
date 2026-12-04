// User Story 3: "An admin resends a pending email invitation (Space and
// Organization)" (priority 1).
//
// server-api coverage (same scenarios as it-specs, repository-internal detail):
//   server-api/src/functional-api/roleset/invitations/invitation-external-resend.it-spec.ts
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation-external.it-spec.ts
//
// @forge-acceptance
//
// Ported to Phoenix. Phoenix has one membership-request model for a Space and an
// organization (`invite` with emails → `resendInvitation` → `respondToRequest`),
// so the Space half of the story runs; the organization half cannot:
//
// PHOENIX GAP: organizations cannot be created (the scenario's `organization` is
// an empty placeholder), so AS1 and the organization half of AS5 are skipped.
// PHOENIX GAP: there is no user deletion, so AS6 (the original inviter deleted)
// is skipped.
//
// The Space walks: AS2 (one resend from the Space community pending table, UI),
// AS3 on the Space row (the recipient's resend interval and its independence per
// address, API — the readable "already resent" toast is a CLIENT GAP, below), AS4
// (a consumed invitation cannot be resent: the address registers, which converts
// the invitation) and AS5's Space half (a plain member and a non-member are refused).
//
// Serial: one scenario, one Swarmail inbox per run-unique address.

import { expect, test as baseTest, type Page } from '@playwright/test';
import { PhoenixErrorCode, registerTestUser, SpaceRole, TestUser } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import {
  adminToken,
  baseUrl,
  createEmailInvitation,
  errorCodeOf,
  escapeRegExp,
  lookupRequest,
  mailsTo,
  resendEmailInvitationRaw,
  RESEND_TOO_SOON_CODE,
  runSuffix,
  settledMailsTo,
  TestUserManager,
} from './organization-email-invitations.helpers';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

baseTest.describe.configure({ mode: 'serial' });

const spaceAdminTest = createPersonaTest(`${TestUser.SPACE_ADMIN}@alkem.io`);

const address = (label: string) => `us081c-${label}-${runSuffix}@example.com`;

let scenario: OrganizationWithSpaceModel;
let globalAdminToken: string;
let spaceId: string;

const spaceEmail = address('space');
const spaceEmail2 = address('space2');
const consumedEmail = address('consumed');
let spaceInvitationId = '';
let spaceInvitation2Id = '';

/** The fields of the request a resend must leave untouched. */
const requestShape = async (id: string) => {
  const r = await lookupRequest(spaceId, id, globalAdminToken);
  return r && { id: r.id, email: r.email, state: r.state, roles: r.roles, message: r.message, createdBy: r.createdBy?.id };
};

baseTest.beforeAll(async () => {
  baseTest.setTimeout(300_000);
  await TestUserManager.ensure();
  globalAdminToken = await adminToken();

  scenario = await TestScenarioFactory.createBaseScenario({
    name: 'org-email-resend',
    space: {
      collaboration: { addTutorialCallouts: false },
      community: {
        admins: [TestUser.SPACE_ADMIN],
        members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
      },
    },
  });
  spaceId = scenario.space.id;

  const message = `US3 resend ${runSuffix}`;
  spaceInvitationId = await createEmailInvitation(spaceId, spaceEmail, globalAdminToken, {
    roles: [SpaceRole.MEMBER],
    message,
  });
  spaceInvitation2Id = await createEmailInvitation(spaceId, spaceEmail2, globalAdminToken, { message });
  // Let the creation mails land so every later count is a true delta.
  await Promise.all([settledMailsTo(spaceEmail, 1), settledMailsTo(spaceEmail2, 1)]);
});

baseTest.afterAll(async () => {
  // PHOENIX GAP: no space deletion — a no-op kept for shape; every handle and address is run-unique.
  await TestScenarioFactory.cleanUpBaseScenario(scenario);
});

const pendingRow = (page: Page, email: string) => page.getByRole('row', { name: new RegExp(escapeRegExp(email)) });
const resendButton = (page: Page, email: string) =>
  pendingRow(page, email).getByRole('button', { name: 'Resend invitation email' });

// ─── US3-AS1 + US3-AS3 — the organization table ───────────────────────────

baseTest.describe('US3-AS1 / US3-AS3 — Resend in the organization Associates pending table', () => {
  baseTest.skip(true, 'PHOENIX GAP: organizations cannot be created (scenario organization is an empty placeholder)');
  baseTest(
    'US3-AS1: one click sends exactly one more email naming the resending admin and leaves the row unchanged',
    async () => {}
  );
  baseTest(
    'US3-AS3: a second click on the same row is refused with the readable message and sends nothing; another address is independent',
    async () => {}
  );
  baseTest('US3-AS3: after the window the same address can be resent again', async () => {});
});

// ─── US3-AS2 — the Space table ────────────────────────────────────────────

spaceAdminTest.describe('US3-AS2 — Resend in the Space community pending table', () => {
  spaceAdminTest(
    'one click sends exactly one more email on the unchanged Space external-invitation template and leaves the row unchanged',
    async ({ page }) => {
      spaceAdminTest.setTimeout(150_000);
      const before = await requestShape(spaceInvitationId);
      expect(before?.email).toBe(spaceEmail);
      const mailsBefore = await mailsTo(spaceEmail);

      await page.goto(`${baseUrl}/${scenario.space.nameId}/settings/community`);
      await expect(pendingRow(page, spaceEmail)).toBeVisible({ timeout: 25_000 });
      await resendButton(page, spaceEmail).click();
      await expect(page.getByText('Invitation email sent again')).toBeVisible({ timeout: 15_000 });

      const mails = await settledMailsTo(spaceEmail, mailsBefore.length + 1);
      expect(mails).toHaveLength(mailsBefore.length + 1);
      // The resent mail carries the same (Space invitation) subject as the original, and names the Space.
      expect(mailsBefore[0]?.subject).toContain(scenario.space.about.profile.displayName);
      expect(mails.map(m => m.subject)).toEqual(mails.map(() => mailsBefore[0]!.subject));

      expect(await requestShape(spaceInvitationId)).toEqual(before);
    }
  );
});

// ─── US3-AS3 on the Space row — the resend interval ───────────────────────

baseTest.describe('US3-AS3 (Space row) — a second resend inside the interval is refused; another address is independent', () => {
  baseTest('the same address is refused with the typed too-soon code and sends nothing; the other address resends', async () => {
    baseTest.setTimeout(120_000);
    const mailsBefore = (await mailsTo(spaceEmail)).length;
    const again = await resendEmailInvitationRaw(spaceInvitationId, TestUserManager.users.spaceAdmin.email);
    expect(errorCodeOf(again), again.raw).toBe(RESEND_TOO_SOON_CODE);
    expect(await settledMailsTo(spaceEmail, mailsBefore)).toHaveLength(mailsBefore);

    const otherBefore = (await mailsTo(spaceEmail2)).length;
    const other = await resendEmailInvitationRaw(spaceInvitation2Id, TestUserManager.users.spaceAdmin.email);
    expect(other.errors, other.raw).toEqual([]);
    expect(await settledMailsTo(spaceEmail2, otherBefore + 1)).toHaveLength(otherBefore + 1);
  });

  // CLIENT GAP: the pending table maps a throttled resend to "Already resent recently — try again in a few
  // minutes" only for extensions.code ROLESET_INVITATION_RESEND_THROTTLED
  // (client-web domain/access/ApplicationsAndInvitations/resendPlatformInvitationFeedback.ts); Phoenix answers
  // INVITATION_RESEND_TOO_SOON (phoenix internal/app/membership_invite.go ErrResendTooSoon), so the UI shows the
  // generic resend error instead. The refusal itself is asserted above.
  baseTest.skip(
    'a second click on the same row shows the readable "Already resent recently" message (CLIENT GAP: throttle code mismatch)',
    async () => {}
  );
});

// ─── API walks: AS4, AS5, AS6 ─────────────────────────────────────────────

baseTest.describe('US3-AS4 — a consumed invitation cannot be resent', () => {
  baseTest(
    'once the address has registered, resending its id is refused with a typed error (not the throttle) and sends nothing',
    async () => {
      baseTest.setTimeout(180_000);
      // Ported onto a Space email invitation (the organization one is a PHOENIX GAP); the rule is the same request
      // model's (`pendingEmailInvitation` in phoenix internal/app/membership_resend.go).
      const id = await createEmailInvitation(spaceId, consumedEmail, globalAdminToken);
      await settledMailsTo(consumedEmail, 1);
      await registerTestUser({ email: consumedEmail, name: { first: `Consumed${runSuffix}`, last: 'E2E' } });
      // Registration delivers its own mail to the address; count from a settled baseline.
      const mailsBefore = (await settledMailsTo(consumedEmail)).length;

      const res = await resendEmailInvitationRaw(id, globalAdminToken);
      expect(res.errors.length, res.raw).toBeGreaterThan(0);
      // The typed "no pending email invitation" refusal, not the throttle and not an authorization refusal.
      expect(errorCodeOf(res), res.raw).toBe(PhoenixErrorCode.VALIDATION);
      // Phoenix carries no typed message (the message is the bare word "invalid"; observed 2026-12-03), so the
      // refusal is told apart from the throttle by its code alone: the throttle answers INVITATION_RESEND_TOO_SOON (AS3).
      expect(await settledMailsTo(consumedEmail, mailsBefore)).toHaveLength(mailsBefore);
    }
  );
});

baseTest.describe('US3-AS5 — only someone who may invite may resend', () => {
  baseTest(
    'a plain associate and a registered non-admin are refused on the organization, a plain member on the Space; nothing is sent',
    async () => {
      // PHOENIX GAP: the organization half (a plain associate, a registered non-admin on an organization) needs an
      // organization; only the Space half runs, with a registered non-member added as a second refused caller.
      const spaceBefore = (await mailsTo(spaceEmail2)).length;
      for (const persona of [TestUserManager.users.spaceMember, TestUserManager.users.nonSpaceMember]) {
        const res = await resendEmailInvitationRaw(spaceInvitation2Id, persona.email);
        expect(res.errors.length, persona.email).toBeGreaterThan(0);
        // A member is refused outright; a non-member may not even see the request.
        expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND], `${persona.email}: ${res.raw}`).toContain(
          errorCodeOf(res)
        );
      }
      expect(await settledMailsTo(spaceEmail2, spaceBefore)).toHaveLength(spaceBefore);
    }
  );
});

baseTest.describe('US3-AS6 — the original inviter was deleted', () => {
  baseTest.skip(true, 'PHOENIX GAP: no user deletion (and the walk is organization-bound)');
  baseTest(
    'another admin can still resend: the email goes out naming the resending admin and the recorded inviter is unchanged',
    async () => {}
  );
});
