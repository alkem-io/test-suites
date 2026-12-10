// User Story 3: "A user applies to associate; the organization decides"
// (workspace#062-organization-user-associates, P1).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-application.it-spec.ts
//
// @forge-acceptance
//
// Ported to Phoenix (2026-12-07). What runs: AS6, the one pure API walk of the
// file (an invitation to a user with an open application is refused with the
// typed outcome; legacy ALREADY_HAS_OPEN_APPLICATION is Phoenix OPEN_APPLICATION).
//
// Everything else starts on the organization profile (the Apply dialog) or on
// the Associates settings tab (the pending table), and stays skipped:
// PHOENIX DEFECT (DEFECT-1). Every `/organization/<handle>` page shows
// "Oops! … unavailable" because the client's NativeOrganizationProfile query
// selects `can { invite }`, which Phoenix answers UNAVAILABLE for an
// organization (re-checked 2026-12-07 signed in and anonymous).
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

import { expect, test } from '@playwright/test';
import { apply, invite, InviteOutcomeKind, RequestDirection, RequestState } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  type TestOrganization,
} from '../helpers/organization.helper';
import {
  openOrganizationRequestsFor,
  organizationRolesOf,
  registerWalkUser,
  runSuffix,
  tearDownWalk,
  type WalkUser,
} from './organization-user-associates.helpers';

const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

test.describe.configure({ mode: 'serial' });

let orgO: TestOrganization; // AS6: applications on (the default), one organization admin beside the creator
let adminA: WalkUser; // associate + admin of orgO, not a platform admin — the inviter
let applicantOpen: WalkUser; // AS6: applies, then is invited

test.beforeAll(async () => {
  test.setTimeout(240_000);

  orgO = await createTestOrganization({ displayName: `US3 OrgO ${runSuffix}` });
  // Sequential: each registration waits for its own verification mail.
  adminA = await registerWalkUser('US3 AdminA');
  applicantOpen = await registerWalkUser('US3 ApplicantOpen');
  await addOrganizationAssociate(orgO.id, adminA, [OrganizationRole.ADMIN]);
  // The second admin, the approve / reject applicants, the viewer and the organizations of AS5 (applications off)
  // and AS8 (no admin) are not provisioned while those walks are skipped.
});

test.afterAll(async () => {
  await tearDownWalk({ organizations: [orgO], users: [adminA, applicantOpen] });
});

test.describe('US3-AS1 — a registered user with a domain mismatch applies from the profile', () => {
  test.skip(true, NOT_PORTED);
  test('Apply dialog offers exactly one optional message field; hero flips to Application pending', async () => {});
});

test.describe('US3-AS2 — every ADMIN is told; the pending table lists the applicant with the note', () => {
  test.skip(true, NOT_PORTED);
  test('email/in-app land on both admins with the note in the body only; View shows the note', async () => {});
});

test.describe('US3-AS3 — approving makes the applicant an associate; only the OTHER admins hear "joined"', () => {
  test.skip(true, NOT_PORTED);
  test('the row leaves the table; the applicant is told approved; adminOther (not the approver) hears joined', async () => {});
});

test.describe('US3-AS4 — the applicant applies, then adminA rejects; reapplying is left open', () => {
  test.skip(true, NOT_PORTED);
  test('applicant applies via the profile', async () => {});
});

test.describe('US3-AS4 (decision) — adminA rejects the AS4 applicant', () => {
  test.skip(true, NOT_PORTED);
  test('reject removes the row; the applicant is refused, told, and free to reapply', async () => {});
});

test.describe('US3-AS5 — an organization with applications switched off offers no Apply action', () => {
  // The walk's first step is the profile's "not currently accepting applications" line; its API half is in the
  // header (FORBIDDEN, nothing created).
  test.skip(true, NOT_PORTED);
  test('profile shows the closed line; the API refusal is typed; nothing is created', async () => {});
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

test.describe('US3-AS7 — an unauthenticated visitor is sent to log in and returned to the profile', () => {
  test.skip(true, NOT_PORTED);
  test('clicking Apply to associate leads to /login and back to the organization profile', async () => {});
});

test.describe('US3-AS8 — a zero-ADMIN organization escalates the application to support', () => {
  // The application is made in the profile's Apply dialog; the support mail itself is sent (see the header).
  test.skip(true, NOT_PORTED);
  test('exactly one support email fires with the no-administrators line; no in-app row for the owner', async () => {});
});

test.describe('US3-AS8 (decision) — the remaining owner decides from the Associates tab', () => {
  test.skip(true, NOT_PORTED);
  test('the pending application is visible to the owner, and the owner can approve it', async () => {});
});

test.describe('US3-AS9 — a pre-migration organization reads as accepting applications', () => {
  // The legacy SQL fixture has no Phoenix counterpart and is not needed (see the header); the walk is the profile's
  // Apply dialog.
  test.skip(true, NOT_PORTED);
  test('the profile offers Apply and the form still shows exactly one optional message field', async () => {});
});
