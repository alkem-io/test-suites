// User Story 3: "A user applies to associate; the organization decides"
// (workspace#062-organization-user-associates, P1).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-application.it-spec.ts
//
// @forge-acceptance
//
// Ported to server-go (test-suites#799, 2026-12-10; server-go 8483734 + client-web 65fec90). The organization pages
// render again (DEFECT-1 is fixed since server-go 802cf14), so the Apply dialog and the pending table are walked
// through the browser; AS6 stays the one pure API walk. AS9 (a pre-migration organization reads as accepting) is
// dropped: server-go normalises settings against the declared default (subtree.go:834, membership_request.sql:143,
// pinned by membership_retirement_test.go:610-616), there is no stored per-organization rule to strip, and the
// fixture would need SQL on the stack.
//
// What Phoenix does behind those pages, probed through the API on 2026-12-07 so
// the walks can be ported as soon as the pages load:
//   - AS1/AS4: `apply(target: <org>, actor: <self>, answers: [])` creates the application (state NEW); the
//     applicant's `membership.status` on the organization reads APPLIED; a second apply answers CONFLICT.
//   - AS2: every admin gets the in-app row `organization_associate_application` and the mail
//     "<applicant> applied to associate with <organisation>".
//   - AS3: approve → the applicant is an associate (`membership.status` MEMBER) and gets
//     `user_membership_organization_associate_application_decided` plus the mail "Your application to associate
//     with <organisation> was approved"; the other admins (not the approver) get
//     `organization_admin_associate_joined` and the mail "<applicant> has joined <organisation>".
//   - AS4: reject → `membership.status` NONE, `can.apply` true, mail "Your application to associate with
//     <organisation> was declined".
//   - AS5: with `allow_applications: false` (setting core.org_settings) `can.apply` reads false and `apply`
//     answers FORBIDDEN (Phoenix has no dedicated code; legacy ROLESET_APPLICATIONS_NOT_ACCEPTED); nothing is created.
//   - AS8: with no admin (one owner), exactly one mail goes to the platform support address with the line
//     "This organisation currently has no administrators."; the owner gets no in-app row and reads the
//     application through `requests(resource)` with the approve and reject events offered.
//   - AS9: the legacy fixture strips `allowApplications` from the stored settings by SQL to imitate a row older
//     than the feature. Phoenix's apply rule reads a missing key from the setting's declared default (true), and
//     a walk may not write SQL on the shared stack; the walk itself only needs the profile page.
// The pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us3-apply-and-decide.spec.ts).

import { expect, test, type Page } from '@playwright/test';
import {
  apply,
  invite,
  InviteOutcomeKind,
  listMails,
  markMailbox,
  PhoenixErrorCode,
  RequestDirection,
  RequestState,
  testConfig,
  TestUser,
  TestUserManager,
  waitForMails,
} from '@alkemio/tests-lib';
import { grantCookieConsent } from '../helpers/cookies.helper';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  readOrganizationRequests,
  setOrganizationRoles,
  type TestOrganization,
} from '../helpers/organization.helper';
import { DEFECT_APPLICATION_NOTE_NOT_MAILED } from '../helpers/organization-skip-reasons';
import { fillUpSignInPageElements, pressSignInButtonSignInPage } from '../identity-flows/signin-page-objects';
import { baseUrl, openPersonaPage } from '../helpers/space-access.helper';
import {
  getAssociateEligibility,
  getInAppActorIdsForType,
  getInAppNotificationTypes,
  openOrganizationRequestsFor,
  organizationRolesOf,
  registerWalkUser,
  runSuffix,
  setOrganizationMembershipSettings,
  tearDownWalk,
  type WalkUser,
} from './organization-user-associates.helpers';

test.describe.configure({ mode: 'serial' });

const REJECT_NOT_STABLE =
  'NOT STABLE: the Reject action is offered again and the row leaves the table, but in one of three runs on 2026-12-11 the applicant still read APPLIED 20 s after the reject (expected NONE)';

let orgO: TestOrganization; // AS1-AS4, AS6: applications on (the default), two admins beside the creator
let orgZ: TestOrganization; // AS8: zero admins, one owner (the platform admin)
let orgQ: TestOrganization; // AS5: applications off
let adminA: WalkUser; // associate + admin of orgO, not a platform admin: acts in the UI
let adminOther: WalkUser; // associate + admin of orgO: the "every OTHER admin" recipient of AS2/AS3
let applicantApprove: WalkUser; // AS1-AS3
let applicantReject: WalkUser; // AS4
let applicantOpen: WalkUser; // AS6: applies, then is invited
let viewer: WalkUser; // AS5, AS7
let zApplicant: WalkUser; // AS8

test.beforeAll(async () => {
  test.setTimeout(300_000);

  [orgO, orgZ, orgQ] = [
    await createTestOrganization({ displayName: `US3 OrgO ${runSuffix}` }),
    await createTestOrganization({ displayName: `US3 OrgZ ${runSuffix}` }),
    await createTestOrganization({ displayName: `US3 OrgQ ${runSuffix}` }),
  ];
  // Sequential: each registration waits for its own verification mail.
  adminA = await registerWalkUser('US3 AdminA');
  adminOther = await registerWalkUser('US3 AdminOther');
  applicantApprove = await registerWalkUser('US3 ApplicantApprove');
  applicantReject = await registerWalkUser('US3 ApplicantReject');
  applicantOpen = await registerWalkUser('US3 ApplicantOpen');
  viewer = await registerWalkUser('US3 Viewer');
  zApplicant = await registerWalkUser('US3 ZApplicant');

  // orgO: two admins (adminA acts in the UI; adminOther is the "every OTHER admin" recipient of AS2/AS3) beside the
  // platform admin, who created it and is its admin too. Applications stay on (the default).
  await addOrganizationAssociate(orgO.id, adminA, [OrganizationRole.ADMIN]);
  await addOrganizationAssociate(orgO.id, adminOther, [OrganizationRole.ADMIN]);

  // orgZ (AS8): zero admins and one owner. The creator is associate + admin; making it the owner while dropping
  // Admin leaves the platform admin as the only holder of any decision role.
  await TestUserManager.ensure();
  await setOrganizationRoles(orgZ.id, TestUserManager.users.globalAdmin.id, [
    OrganizationRole.ASSOCIATE,
    OrganizationRole.OWNER,
  ]);

  // orgQ (AS5): applications switched off.
  await setOrganizationMembershipSettings(orgQ.id, { allow_applications: false });
});

test.afterAll(async () => {
  await tearDownWalk({
    organizations: [orgO, orgZ, orgQ],
    users: [adminA, adminOther, applicantApprove, applicantReject, applicantOpen, viewer, zApplicant],
  });
});

// ─── Page-level helpers ───────────────────────────────────────────────────

async function applyToAssociateViaUi(page: Page, orgNameId: string, message: string) {
  await page.goto(`${baseUrl}/organization/${orgNameId}`);
  const applyBtn = page.getByRole('button', { name: 'Apply to associate' });
  await expect(applyBtn).toBeVisible({ timeout: 15_000 });
  await applyBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const textboxes = dialog.getByRole('textbox');
  await expect(textboxes).toHaveCount(1);
  await textboxes.first().fill(message);
  await dialog.getByRole('button', { name: /^Submit application$/i }).click();
  await expect(dialog.getByText('Application submitted')).toBeVisible({ timeout: 10_000 });
}

async function openAssociatesTab(page: Page, orgNameId: string) {
  await page.goto(`${baseUrl}/organization/${orgNameId}/settings/associates`);
  await expect(page.getByRole('heading', { name: 'Associates' })).toBeVisible({ timeout: 15_000 });
}

/**
 * A negative in-app read that has to HOLD, not merely be true at one instant. Notification fan-out is asynchronous, so
 * a single read taken right after the positive sibling arrived can pass before a wrong row lands: sample the read
 * over a bounded settle window and require it empty every time.
 */
async function expectStaysEmpty(read: () => Promise<string[]>, samples = 4, intervalMs = 1_500): Promise<void> {
  for (let i = 0; i < samples; i++) {
    expect(await read()).toEqual([]);
    // A negative settle window: in-app fan-out is asynchronous and has no completion signal.
    if (i < samples - 1) await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

const withUi = async (
  browser: Parameters<typeof openPersonaPage>[0],
  user: WalkUser,
  body: (page: Page) => Promise<void>
) => {
  const ui = await openPersonaPage(browser, user.email);
  try {
    await body(ui.page);
  } finally {
    await ui.close();
  }
};

/** Mail "<applicant> applied to associate with <organisation>" (server-go notification_membership.go). */
const applicationSubject = (org: TestOrganization) => `applied to associate with ${org.displayName}`;
let mark = 0; // taken before the first application: mail counts below are per application, since this mark

// ─── US3-AS1 ────────────────────────────────────────────────────────────

test.describe('U3-AS1 — a registered user with a domain mismatch applies from the profile', () => {
  test('Apply dialog offers exactly one optional message field; hero flips to Application pending', async ({ browser }) => {
    mark = await markMailbox();
    await withUi(browser, applicantApprove, async page => {
      await applyToAssociateViaUi(page, orgO.nameID, `US3-AS1 application ${runSuffix}`);
      await page.getByRole('button', { name: /close/i }).click();

      await page.reload();
      await expect(page.getByText('Application pending', { exact: true })).toBeVisible({ timeout: 10_000 });
    });
  });
});

// ─── US3-AS2 ────────────────────────────────────────────────────────────

test.describe('U3-AS2 — every ADMIN is told; the pending table lists the applicant with the note', () => {
  // The legacy case also asserted that the note is in the mail body. P-5 found that server-go's admin mail does not carry
  // it (DEFECT_APPLICATION_NOTE_NOT_MAILED): that one assertion is kept, unweakened, in U3-AS2b below; everything else
  // of the case runs here.
  test('email/in-app land on both admins, the note not in the subject; View shows the note', async ({ browser }) => {
    test.setTimeout(180_000);
    // In-app: each admin holds `organization_associate_application` about THIS application (scoped to the organization
    // and the applicant: a row about another organization can neither satisfy it nor be required to go).
    for (const admin of [adminA, adminOther]) {
      await expect
        .poll(() => getInAppActorIdsForType(admin.actor, 'organization_associate_application', orgO.id), {
          timeout: 30_000,
        })
        .toContain(applicantApprove.id);
    }

    // Mail: "Every ADMIN of O": adminA, adminOther and the platform admin (creator, associate + admin). Each must get
    // exactly one mail for THIS application; a bare count could not tell one skipped admin from one doubled up.
    const orgOAdmins = [adminA.email, adminOther.email, 'admin@alkem.io'];
    for (const admin of orgOAdmins) {
      const mails = (
        await waitForMails({ to: admin, subject: applicationSubject(orgO), since: mark }, { count: 1, timeoutMs: 30_000 })
      ).filter(m => m.subject.includes(applicantApprove.displayName));
      expect(mails, `mails to ${admin} about ${applicantApprove.displayName}`).toHaveLength(1);
      // The note is never in the subject (that it is in the body is U3-AS2b, below).
      expect(mails[0].subject).not.toContain(`US3-AS1 application ${runSuffix}`);
    }

    await withUi(browser, adminA, async page => {
      await openAssociatesTab(page, orgO.nameID);
      const row = page.getByRole('row', { name: new RegExp(applicantApprove.displayName, 'i') });
      await expect(row).toBeVisible({ timeout: 10_000 });

      await row.getByRole('button', { name: 'View application' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(`US3-AS1 application ${runSuffix}`);
      await dialog.getByRole('button', { name: /close/i }).click();
    });
  });
});

test.describe('U3-AS2c — the pending row offers the admin its decisions', () => {
  test('the row of the new application offers Approve and Reject', async ({ browser }) => {
    // The legacy AS2 asserted this in the same walk. Runs again on server-go ccd5b48 / client-web d44a8b193 (2026-12-11): the row
    // offers Approve and Reject again (client-web#10799).
    await withUi(browser, adminA, async page => {
      await openAssociatesTab(page, orgO.nameID);
      const row = page.getByRole('row', { name: new RegExp(applicantApprove.displayName, 'i') });
      await expect(row).toBeVisible({ timeout: 10_000 });
      await expect(row.getByRole('button', { name: 'Approve' })).toBeVisible();
      await expect(row.getByRole('button', { name: 'Reject' })).toBeVisible();
    });
  });
});

test.describe('U3-AS2b — the note reaches the admins in the mail body', () => {
  test('the application mail to each admin carries the applicant\'s note in its body', async () => {
    test.skip(true, DEFECT_APPLICATION_NOTE_NOT_MAILED);
    test.setTimeout(120_000);
    for (const admin of [adminA.email, adminOther.email, 'admin@alkem.io']) {
      const mails = (
        await waitForMails({ to: admin, subject: applicationSubject(orgO), since: mark }, { count: 1, timeoutMs: 30_000 })
      ).filter(m => m.subject.includes(applicantApprove.displayName));
      expect(mails, `mails to ${admin}`).toHaveLength(1);
      expect(mails[0].html ?? mails[0].text ?? '').toContain(`US3-AS1 application ${runSuffix}`);
    }
  });
});

// ─── US3-AS3 ────────────────────────────────────────────────────────────

test.describe('U3-AS3 — approving makes the applicant an associate; only the OTHER admins hear "joined"', () => {
  test('the row leaves the table; the applicant is told approved; adminOther (not the approver) hears joined', async ({
    browser,
  }) => {
    // The approve is made from the row, which offers Approve again since 2026-12-11 (client-web#10799; it offered
    // View only on 2026-12-10). Runs again on server-go ccd5b48 / client-web d44a8b193: green in three runs of this
    // file in order that day. (With every skip lifted and the file's serial mode off it had not found its row: the
    // row is U3-AS1's application, which a restarted worker does not have.)
    // The notification oracles below were recorded by probe P-5 (see test-suites#799).
    test.setTimeout(180_000);
    await withUi(browser, adminA, async page => {
      await openAssociatesTab(page, orgO.nameID);
      const row = page.getByRole('row', { name: new RegExp(applicantApprove.displayName, 'i') });
      await expect(row).toBeVisible({ timeout: 10_000 });
      await row.getByRole('button', { name: 'Approve' }).click();
      await expect(page.getByRole('row', { name: new RegExp(applicantApprove.displayName, 'i') })).toHaveCount(0, {
        timeout: 10_000,
      });
    });

    await expect
      .poll(async () => (await getAssociateEligibility(orgO.id, applicantApprove.actor)).status, { timeout: 20_000 })
      .toBe('MEMBER');

    await expect
      .poll(() => getInAppNotificationTypes(orgO.id, applicantApprove.actor), { timeout: 30_000 })
      .toEqual(expect.arrayContaining(['user_membership_organization_associate_application_decided']));

    // "joined" is suppressed only where a replacement exists (the invitation-accept case). An approved application has
    // none, so the co-admins still hear it; only the approver is excluded. Scoped to THIS applicant on THIS
    // organization on both sides.
    await expect
      .poll(() => getInAppActorIdsForType(adminOther.actor, 'organization_admin_associate_joined', orgO.id), {
        timeout: 30_000,
      })
      .toContain(applicantApprove.id);

    // The claim on the approver's side is only that they hear nothing about the person they just approved, and that
    // has to hold through a settle window, not just at the instant adminOther's row landed.
    await expectStaysEmpty(async () =>
      (await getInAppActorIdsForType(adminA.actor, 'organization_admin_associate_joined', orgO.id)).filter(
        id => id === applicantApprove.id
      )
    );
  });
});

// ─── US3-AS4 ────────────────────────────────────────────────────────────

test.describe('U3-AS4 — the applicant applies, then adminA rejects; reapplying is left open', () => {
  test('applicant applies via the profile', async ({ browser }) => {
    await withUi(browser, applicantReject, async page => {
      await applyToAssociateViaUi(page, orgO.nameID, `US3-AS4 application ${runSuffix}`);
      await page.getByRole('button', { name: /close/i }).click();
      await page.reload();
      await expect(page.getByText('Application pending', { exact: true })).toBeVisible({ timeout: 10_000 });
    });
  });
});

test.describe('U3-AS4 (decision) — adminA rejects the AS4 applicant', () => {
  test('reject removes the row; the applicant is refused, told, and free to reapply', async ({ browser }) => {
    // The reject is made from the row, which offers Reject again since 2026-12-11 (client-web#10799; it offered View
    // only on 2026-12-10). Still skipped: on 2026-12-11 (server-go ccd5b48 / client-web d44a8b193) this case passed in
    // two runs with every skip lifted and went red in a third, run in file order: the row left the table, but the
    // applicant's eligibility still read APPLIED 20 s later. Not examined further that day.
    test.skip(true, REJECT_NOT_STABLE);
    test.setTimeout(180_000);
    const beforeDecision = await markMailbox();
    await withUi(browser, adminA, async page => {
      await openAssociatesTab(page, orgO.nameID);
      const row = page.getByRole('row', { name: new RegExp(applicantReject.displayName, 'i') });
      await expect(row).toBeVisible({ timeout: 10_000 });
      await row.getByRole('button', { name: 'Reject' }).click();
      // Rejecting is confirmed (Golden Rule 9): answer the dialog.
      await page.getByRole('button', { name: 'Reject application' }).click();
      await expect(page.getByRole('row', { name: new RegExp(applicantReject.displayName, 'i') })).toHaveCount(0, {
        timeout: 10_000,
      });
    });

    await expect
      .poll(async () => (await getAssociateEligibility(orgO.id, applicantReject.actor)).status, { timeout: 20_000 })
      .toBe('NONE');
    expect((await getAssociateEligibility(orgO.id, applicantReject.actor)).canApply).toBe(true);

    // Notification delivery is fire-and-forget: the reject returns before the mail is sent. The decision mail is
    // "Your application to associate with <organisation> was declined" (server-go), exactly one, to the applicant.
    const mails = await waitForMails(
      { to: applicantReject.email, subject: 'declined', since: beforeDecision },
      { count: 1, timeoutMs: 30_000 }
    );
    expect(mails.filter(m => m.subject.includes(orgO.displayName))).toHaveLength(1);
  });
});

// ─── US3-AS5 ────────────────────────────────────────────────────────────

test.describe('U3-AS5 — an organization with applications switched off offers no Apply action', () => {
  test('profile shows the closed line; the API refusal is typed; nothing is created', async ({ browser }) => {
    await withUi(browser, viewer, async page => {
      await page.goto(`${baseUrl}/organization/${orgQ.nameID}`);
      await expect(page.getByRole('button', { name: 'Apply to associate' })).toHaveCount(0);
      await expect(page.getByText('This organisation is not currently accepting applications.')).toBeVisible({
        timeout: 10_000,
      });
    });

    // server-go has no dedicated code (legacy ROLESET_APPLICATIONS_NOT_ACCEPTED): it answers FORBIDDEN (recorded
    // 2026-12-10), and nothing is created.
    const res = await apply(orgQ.id, viewer.id, [], viewer.actor);
    expect(res.data).toBeFalsy();
    expect(res.error?.errors[0]?.code).toBe(PhoenixErrorCode.FORBIDDEN);
    const fromViewer = (await readOrganizationRequests(orgQ.id)).filter(r => r.actor?.id === viewer.id);
    expect(fromViewer).toEqual([]);
  });
});

test.describe('US3-AS6 — inviting a user with a pending application is refused, not duplicated', () => {
  test('the invite outcome is ALREADY_HAS_OPEN_APPLICATION; no invitation is created', async () => {
    // The inviter is an organization admin and nothing else on the platform.
    expect(await organizationRolesOf(orgO.id, adminA.id)).toEqual([OrganizationRole.ADMIN, OrganizationRole.ASSOCIATE]);

    // The organization has no application form, so the answers are empty.
    const application = must(
      await apply(orgO.id, applicantOpen.id, [], applicantOpen.actor),
      'apply to the organization'
    ).apply.request;
    expect(application?.state).toBe(RequestState.New);
    expect(application?.actor?.id).toBe(applicantOpen.id);

    const outcomes = must(
      await invite(
        orgO.id,
        {
          actors: [applicantOpen.id],
          roles: [OrganizationRole.ASSOCIATE],
          message: `US3-AS6 invite attempt ${runSuffix}`,
        },
        adminA.actor
      ),
      'invite the applicant'
    ).invite;
    expect(outcomes).toHaveLength(1);
    // Phoenix's name for the legacy ALREADY_HAS_OPEN_APPLICATION.
    expect(outcomes[0].outcome).toBe(InviteOutcomeKind.OpenApplication);
    expect(outcomes[0].actor).toBe(applicantOpen.id);
    expect(outcomes[0].request).toBeNull();

    // No invitation beside the application: the applicant's one open row is still the application.
    expect(await openOrganizationRequestsFor(orgO.id, applicantOpen.id, adminA.actor)).toEqual([
      { id: application!.id, state: RequestState.New, direction: RequestDirection.Inbound },
    ]);
  });
});

// ─── US3-AS7 ────────────────────────────────────────────────────────────

test.describe('U3-AS7 — an unauthenticated visitor is sent to log in and returned to the profile', () => {
  test('clicking Apply to associate leads to /login and back to the organization profile', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'en-US', storageState: undefined });
    try {
      await grantCookieConsent(context);
      const page = await context.newPage();
      await page.goto(`${baseUrl}/organization/${orgO.nameID}`);

      const applyBtn = page
        .getByRole('button', { name: 'Apply to associate' })
        .or(page.getByRole('link', { name: 'Apply to associate' }));
      await expect(applyBtn.first()).toBeVisible({ timeout: 10_000 });
      await applyBtn.first().click();
      await page.waitForURL(/.*login.*/, { timeout: 15_000 });

      await fillUpSignInPageElements(viewer.email, testConfig.password, page);
      await pressSignInButtonSignInPage(page);
      await page.waitForURL(new RegExp(`.*organization/${orgO.nameID}.*`), { timeout: 20_000 });
    } finally {
      await context.close();
    }
  });
});

// ─── US3-AS8 ────────────────────────────────────────────────────────────

test.describe('U3-AS8 — a zero-ADMIN organization escalates the application to support', () => {
  test('exactly one support email fires with the no-administrators line; no in-app row for the owner', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const beforeApplication = await markMailbox();
    await withUi(browser, zApplicant, async page => {
      await applyToAssociateViaUi(page, orgZ.nameID, `US3-AS8 application ${runSuffix}`);
    });

    // Delivery is fire-and-forget: the apply returns before the escalation mail is sent. The support address is the
    // one the platform configures (`notifications.organization_invitations.support_email`); it is read off the mail.
    const escalation = await waitForMails(
      { subject: applicationSubject(orgZ), since: beforeApplication },
      { count: 1, timeoutMs: 30_000 }
    );
    const forThisApplicant = escalation.filter(m => m.subject.includes(zApplicant.displayName));
    expect(forThisApplicant).toHaveLength(1);
    const supportMail = forThisApplicant[0];
    expect(supportMail.to.join(',')).toMatch(/support/i);
    expect(supportMail.html ?? supportMail.text ?? '').toContain('This organisation currently has no administrators.');
    // Exactly one: the same subject goes nowhere else.
    expect(await listMails({ subject: applicationSubject(orgZ), since: beforeApplication }, 50)).toHaveLength(1);

    // The owner (the platform admin kept Owner when Admin was dropped in beforeAll) gets no in-app row for this event.
    // Scoped to orgZ: the platform admin collects rows of this type from every other organization the suite touches.
    await expectStaysEmpty(() =>
      getInAppActorIdsForType(TestUser.GLOBAL_ADMIN, 'organization_associate_application', orgZ.id)
    );
  });
});

test.describe('U3-AS8 (decision) — the remaining owner decides from the Associates tab', () => {
  test('the pending application is visible to the owner, and the owner can approve it', async ({ browser }) => {
    // Runs again on server-go ccd5b48 / client-web d44a8b193 (2026-12-11): the owner's row offers Approve again (client-web#10799).
    const ui = await openPersonaPage(browser, 'admin@alkem.io');
    try {
      const page = ui.page;
      await openAssociatesTab(page, orgZ.nameID);
      const row = page.getByRole('row', { name: new RegExp(zApplicant.displayName, 'i') });
      await expect(row).toBeVisible({ timeout: 10_000 });
      await expect(row.getByRole('button', { name: 'Reject' })).toBeVisible();
      // "Decidable" means a decision actually lands: approve, and the applicant becomes an associate of the
      // admin-less organization.
      await row.getByRole('button', { name: 'Approve' }).click();
      await expect(page.getByRole('row', { name: new RegExp(zApplicant.displayName, 'i') })).toHaveCount(0, {
        timeout: 10_000,
      });
    } finally {
      await ui.close();
    }
    await expect
      .poll(async () => (await getAssociateEligibility(orgZ.id, zApplicant.actor)).status, { timeout: 20_000 })
      .toBe('MEMBER');
  });
});
