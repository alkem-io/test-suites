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
// organization (`invite` with emails → `resendInvitation` → `respondToRequest`).
// Re-checked on the local stack, 2026-12-07 (Phoenix 78226a9, client 60a2f211f):
// organizations can be created now, so the organization half was revisited.
//
// DEFECT-1 (every organization page showing the error page) is fixed since server-go 802cf14: AS1 and the
// organization rows of AS3, driven through the organization's Associates pending table, are ported in full under
// test-suites#799 and kept skipped on DEFECT-2, DEFECT-11 and the throttle CLIENT GAP below.
// PHOENIX DEFECT (DEFECT-11): an organization email invitation sends no email at
// all (neither on creation nor on resend), so every "one more email" claim is
// made on a Space email invitation, where the same request model does mail.
//
// The walks that run: AS2 (one resend from the Space community pending table,
// UI), AS3 on the Space row (the recipient's resend interval and its
// independence per address, API — the readable "already resent" toast is a
// CLIENT GAP, below), AS4 (a consumed invitation cannot be resent: the address
// registers, which converts the invitation), AS5 (a plain associate and a
// registered non-admin are refused on the organization, a plain member and a
// non-member on the Space) and AS6 (the inviter's account is deleted — Phoenix
// `parkActor` — and another admin resends).
//
// Serial: one scenario, one Swarmail inbox per run-unique address.

import { expect, test as baseTest, type Page } from '@playwright/test';
import { addToSpaceByInvitation, PhoenixErrorCode, registerTestUser, SpaceRole, TestUser } from '@alkemio/tests-lib';
import { parkActor } from '@alkemio/tests-lib/domain/organizations';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must, userStillPresent } from '../helpers/lib-actor.helper';
import {
  alsoBlockedBy,
  CLIENT_GAP_THROTTLE,
  DEFECT_11,
  DEFECT_2,
  RESEND_WINDOW,
} from '../helpers/organization-skip-reasons';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  type TestOrganization,
} from '../helpers/organization.helper';
import {
  adminToken,
  baseUrl,
  createEmailInvitation,
  decodeMailBody,
  errorCodeOf,
  escapeRegExp,
  lookupRequest,
  mailsTo,
  organizationInvitationSubject,
  resendEmailInvitationRaw,
  RESEND_TOO_SOON_CODE,
  runSuffix,
  settledMailsTo,
  TestUserManager,
} from './organization-email-invitations.helpers';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { tearDownWalk } from '../organization-user-associates/organization-user-associates.helpers';

baseTest.describe.configure({ mode: 'serial' });

const spaceAdminTest = createPersonaTest(`${TestUser.SPACE_ADMIN}@alkem.io`);
const orgAdminTest = createPersonaTest(`${TestUser.ORGANIZATION_ADMIN}@alkem.io`);

const address = (label: string) => `us081c-${label}-${runSuffix}@example.com`;

let scenario: OrganizationWithSpaceModel;
let globalAdminToken: string;
let spaceId: string;

const spaceEmail = address('space');
const spaceEmail2 = address('space2');
const consumedEmail = address('consumed');
const orgEmail2 = address('org2');
let spaceInvitationId = '';
let spaceInvitation2Id = '';

// AS5's organization half: an organization, one of its plain associates and an open email invitation on it.
let organization: TestOrganization;
let plainAssociateEmail = '';
let orgInvitation2Id = '';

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

  // AS5's organization half. The platform admin persona creates the organization (and is its admin); the plain
  // associate is a throwaway user.
  organization = await createTestOrganization({ displayName: `EmailResend ${runSuffix}` });
  const plainAssociate = await registerTestUser({ name: { first: `Us081cPlain${runSuffix}`, last: 'E2E' } });
  plainAssociateEmail = plainAssociate.email;
  await addOrganizationAssociate(organization.id, { id: plainAssociate.id, actor: { session: plainAssociate.session } });
  // The organization table is walked as ORGANIZATION_ADMIN, an admin of this organization.
  await addOrganizationAssociate(
    organization.id,
    { id: TestUserManager.users.organizationAdmin.id, actor: TestUser.ORGANIZATION_ADMIN },
    [OrganizationRole.ADMIN]
  );
  orgInvitation2Id = await createEmailInvitation(organization.id, orgEmail2, globalAdminToken, { message });
});

baseTest.afterAll(async () => {
  // A no-op for the Space (every handle and address is run-unique); the organization is parked.
  await TestScenarioFactory.cleanUpBaseScenario(scenario);
  await tearDownWalk({ organizations: [organization] });
});

const pendingRow = (page: Page, email: string) => page.getByRole('row', { name: new RegExp(escapeRegExp(email)) });
const resendButton = (page: Page, email: string) =>
  pendingRow(page, email).getByRole('button', { name: 'Resend invitation email' });

// ─── US3-AS1 + US3-AS3 — the organization table ───────────────────────────

/** The sonner error toast for a refused resend. */
const THROTTLED_TOAST = 'Already resent recently — try again in a few minutes';
const orgTableUrl = () => `${baseUrl}/organization/${organization.nameID}/settings/associates`;
const orgEmail = address('org');
let orgInvitationId = '';
/** The platform admin's mail-window constant (RESEND_WINDOW): the server-go interval, in seconds. */
const SERVER_GO_RESEND_WINDOW_SECONDS = 300;

orgAdminTest.describe('US3-AS1 / US3-AS3 — Resend in the organization Associates pending table', () => {
  // Ported in full from d0a79b7 and kept skipped. The pending table is /organization/<handle>/settings/associates
  // and renders now (DEFECT-1 is fixed). What stands in the way: the invitation offers "Associate + Admin"
  // (DEFECT-2: NOT_ALLOWED); an organization email invitation sends no email, on creation or on resend (DEFECT-11),
  // so "exactly one more email" cannot hold; and the throttle toast is not readable (CLIENT GAP). Through the API the
  // organization resend itself answers: the first `resendInvitation` succeeds, a second one inside the interval is
  // refused INVITATION_RESEND_TOO_SOON (probed 2026-12-07).
  orgAdminTest(
    'US3-AS1: one click sends exactly one more email naming the resending admin and leaves the row unchanged',
    async ({ page }) => {
      orgAdminTest.skip(true, alsoBlockedBy(DEFECT_11, DEFECT_2));
      orgAdminTest.setTimeout(240_000);
      orgInvitationId = await createEmailInvitation(organization.id, orgEmail, globalAdminToken, {
        roles: [OrganizationRole.ASSOCIATE, OrganizationRole.ADMIN],
        message: `US3 resend ${runSuffix}`,
      });
      await settledMailsTo(orgEmail, 1);
      const before = await lookupRequest(organization.id, orgInvitationId, globalAdminToken);
      const mailsBefore = (await mailsTo(orgEmail)).length;

      await page.goto(orgTableUrl());
      await expect(pendingRow(page, orgEmail)).toBeVisible({ timeout: 20_000 });
      await resendButton(page, orgEmail).click();
      await expect(page.getByText('Invitation email sent again')).toBeVisible({ timeout: 15_000 });

      const mails = await settledMailsTo(orgEmail, mailsBefore + 1);
      expect(mails).toHaveLength(mailsBefore + 1);
      // The sink lists newest first and the original invitation mail is in the same mailbox, so the resent mail is
      // identified by what distinguishes it: it names the resending admin as the inviter (the original names the
      // platform admin who created the invitation).
      const resendingAdmin = TestUserManager.users.organizationAdmin.displayName;
      const resent = mails.find(m => decodeMailBody(m.body).includes(resendingAdmin));
      expect(resent, 'a mail naming the resending admin as the inviter').toBeDefined();
      expect(resent?.subject).toEqual(organizationInvitationSubject(organization.displayName));
      const body = decodeMailBody(resent?.body);
      expect(body).toContain('Associate + Admin');
      expect(body).toContain(`US3 resend ${runSuffix}`);

      // The row is exactly what it was.
      const after = await lookupRequest(organization.id, orgInvitationId, globalAdminToken);
      expect(after).toEqual(before);
    }
  );

  orgAdminTest(
    'US3-AS3: a second click on the same row is refused with the readable message and sends nothing; another address is independent',
    async ({ page }) => {
      orgAdminTest.skip(true, alsoBlockedBy(DEFECT_11, CLIENT_GAP_THROTTLE));
      orgAdminTest.setTimeout(240_000);
      const mailsBefore = (await mailsTo(orgEmail)).length;

      await page.goto(orgTableUrl());
      await expect(pendingRow(page, orgEmail)).toBeVisible({ timeout: 20_000 });
      await resendButton(page, orgEmail).click();
      await expect(page.getByText(THROTTLED_TOAST)).toBeVisible({ timeout: 15_000 });
      expect(await settledMailsTo(orgEmail, mailsBefore)).toHaveLength(mailsBefore);

      // A different address has its own interval (`orgEmail2`, Associate only, made in beforeAll).
      const otherBefore = (await mailsTo(orgEmail2)).length;
      await resendButton(page, orgEmail2).click();
      await expect(page.getByText('Invitation email sent again')).toBeVisible({ timeout: 15_000 });
      expect(await settledMailsTo(orgEmail2, otherBefore + 1)).toHaveLength(otherBefore + 1);
    }
  );

  orgAdminTest(
    'US3-AS3: after the window the same address can be resent again',
    { tag: '@local-stack' },
    async ({ page }) => {
      // The legacy walk waited out an env-set cooldown (PLATFORM_INVITATION_RESEND_COOLDOWN_SECONDS). server-go has
      // one fixed 300 s interval in platform config, so a walk can never wait it out.
      orgAdminTest.skip(true, alsoBlockedBy(RESEND_WINDOW, DEFECT_11));
      orgAdminTest.setTimeout(150_000 + SERVER_GO_RESEND_WINDOW_SECONDS * 1000);
      const mailsBefore = (await mailsTo(orgEmail)).length;

      // The earlier tests claimed this address's window; let it lapse.
      // eslint-disable-next-line no-restricted-syntax -- the server's resend interval (message_budgets.invitation-resend-interval) must lapse
      await page.waitForTimeout(SERVER_GO_RESEND_WINDOW_SECONDS * 1000 + 3_000);

      await page.goto(orgTableUrl());
      await expect(pendingRow(page, orgEmail)).toBeVisible({ timeout: 20_000 });
      await resendButton(page, orgEmail).click();
      await expect(page.getByText('Invitation email sent again')).toBeVisible({ timeout: 15_000 });
      expect(await settledMailsTo(orgEmail, mailsBefore + 1)).toHaveLength(mailsBefore + 1);
    }
  );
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

  // CLIENT GAP: the pending table maps a refused resend to "Already resent recently — try again in a few minutes"
  // only for extensions.code ROLESET_INVITATION_RESEND_THROTTLED (client-web domain/access/
  // ApplicationsAndInvitations/resendPlatformInvitationFeedback.ts); Phoenix answers INVITATION_RESEND_TOO_SOON
  // (phoenix internal/app/membership_invite.go ErrResendTooSoon), which the client treats as any other failure.
  // Run with the skip lifted (2026-12-07): the second click's ResendMembershipInvitation is answered
  // INVITATION_RESEND_TOO_SOON and the toast reads "An error occurred with code INVITATION_RESEND_TOO_SOON
  // invitation resend too soon — Contact Support" instead of the readable message, so the walk stops at that
  // text. The refusal itself and "sends nothing" are asserted above.
  spaceAdminTest.skip(
    'a second click on the same row shows the readable "Already resent recently" message (CLIENT GAP: throttle code mismatch)',
    async ({ page }) => {
      spaceAdminTest.setTimeout(150_000);
      const mailsBefore = (await mailsTo(spaceEmail)).length;

      await page.goto(`${baseUrl}/${scenario.space.nameId}/settings/community`);
      await expect(pendingRow(page, spaceEmail)).toBeVisible({ timeout: 25_000 });
      await resendButton(page, spaceEmail).click();
      await expect(page.getByText('Already resent recently — try again in a few minutes')).toBeVisible({
        timeout: 15_000,
      });
      expect(await settledMailsTo(spaceEmail, mailsBefore)).toHaveLength(mailsBefore);
    }
  );
});

// ─── API walks: AS4, AS5, AS6 ─────────────────────────────────────────────

baseTest.describe('US3-AS4 — a consumed invitation cannot be resent', () => {
  baseTest(
    'once the address has registered, resending its id is refused with a typed error (not the throttle) and sends nothing',
    async () => {
      baseTest.setTimeout(180_000);
      // Ported onto a Space email invitation: the rule is the same request model's (`pendingEmailInvitation` in
      // phoenix internal/app/membership_resend.go), and on an organization "sends nothing" would prove nothing —
      // an organization email invitation mails nobody in the first place (DEFECT-11). The organization refusal
      // itself reads the same: resending a consumed organization email invitation answered VALIDATION (probed
      // 2026-12-07).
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
      baseTest.setTimeout(120_000);
      // The organization: a plain associate (reads the organization, may not manage its invitations) and a
      // registered user with no role on it. Phoenix refuses the associate outright; a caller who may not even see
      // the request reads it as missing.
      const orgBefore = (await mailsTo(orgEmail2)).length;
      for (const email of [plainAssociateEmail, TestUserManager.users.qaUser.email]) {
        const res = await resendEmailInvitationRaw(orgInvitation2Id, email);
        expect(res.errors.length, email).toBeGreaterThan(0);
        expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND], `${email}: ${res.raw}`).toContain(
          errorCodeOf(res)
        );
      }

      // The Space: a plain member, and a registered non-member as a second refused caller.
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
      // On the organization this count cannot move today whoever resends (DEFECT-11: an organization email
      // invitation sends no email), so it is the Space count above that proves "nothing is sent".
      expect(await settledMailsTo(orgEmail2, orgBefore)).toHaveLength(orgBefore);
    }
  );
});

baseTest.describe('US3-AS6 — the original inviter was deleted', () => {
  baseTest(
    'another admin can still resend: the email goes out naming the resending admin and the recorded inviter is unchanged',
    async () => {
      baseTest.setTimeout(240_000);
      // Ported onto a Space email invitation, like AS4: the legacy walk used an organization invitation offering
      // Admin, which Phoenix can neither create (DEFECT-2) nor mail (DEFECT-11); the rule under test — a resend
      // survives the inviter's deletion and does not rewrite the inviter — is the shared request model's.
      // Deletion is server-go's `parkActor` (KEPT: SCRUB is refused since server-go 6d333e2), as the platform admin.
      const goneAdmin = await registerTestUser({ name: { first: `GoneAdmin${runSuffix}`, last: 'E2E' } });
      await addToSpaceByInvitation(
        spaceId,
        { id: goneAdmin.id, actor: { session: goneAdmin.session } },
        [SpaceRole.MEMBER, SpaceRole.ADMIN],
        TestUser.GLOBAL_ADMIN
      );
      const resender = TestUserManager.users.spaceAdmin;
      const profileLink = (handle: string | null | undefined) => `/user/${handle}"`;
      expect(goneAdmin.handle).toBeTruthy();
      expect(resender.handle).toBeTruthy();

      const inviteeEmail = address('orphan');
      const id = await createEmailInvitation(spaceId, inviteeEmail, goneAdmin.email, {
        roles: [SpaceRole.MEMBER],
        message: `US3 orphan ${runSuffix}`,
      });
      const original = await settledMailsTo(inviteeEmail, 1);
      expect(original).toHaveLength(1);
      // The original mail names the inviter (a link to their profile).
      expect(decodeMailBody(original[0].body)).toContain(profileLink(goneAdmin.handle));
      const before = await requestShape(id);
      expect(before?.createdBy).toEqual(goneAdmin.id);

      // The inviter's account goes away; the invitation addressed to someone else stays.
      expect(must(await parkActor(goneAdmin.id, TestUser.GLOBAL_ADMIN), 'parkActor').parkActor.mode).toEqual('KEPT');
      expect(await userStillPresent(goneAdmin.id)).toBe(false);
      expect((await requestShape(id))?.state).toEqual('INVITED');

      const mailsBefore = (await mailsTo(inviteeEmail)).length;
      const res = await resendEmailInvitationRaw(id, resender.email);
      expect(res.errors, res.raw).toEqual([]);

      const mails = await settledMailsTo(inviteeEmail, mailsBefore + 1);
      expect(mails).toHaveLength(mailsBefore + 1);
      // The original mail names the deleted inviter's account, the resent one names the resending admin.
      const bodies = mails.map(m => decodeMailBody(m.body));
      expect(bodies.filter(b => b.includes(profileLink(resender.handle)))).toHaveLength(1);
      expect(bodies.filter(b => b.includes(profileLink(goneAdmin.handle)))).toHaveLength(1);

      // The row is exactly what it was. The recorded inviter is a reference to an account that no longer resolves
      // through the API (`createdBy` reads null once the user is parked); a resend that rewrote it to the resender
      // would resolve to that admin, so "not the resender" is what can be read.
      const after = await requestShape(id);
      expect({ ...after, createdBy: undefined }).toEqual({ ...before, createdBy: undefined });
      expect(after?.createdBy).not.toEqual(resender.id);
    }
  );
});
