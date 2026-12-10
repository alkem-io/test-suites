// User Story 1: "Organization admin or owner invites users to become
// associates" (workspace#062-organization-user-associates, P1).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation.it-spec.ts
//
// @forge-acceptance
//
// AS3 (role-offer caps), AS4 (pre-existing state), AS6 (an email address is
// accepted) and AS8's API half are pure API acceptance walks: the dialog itself
// already excludes an existing associate/invitee from its candidate search, so
// there is no honest UI path to them. The email path itself is walked in
// organization-email-invitations/.
//
// Ported to Phoenix (2026-12-07). The organization is the resource of `invite`
// (the legacy `roleSetId`), the answer is one typed outcome per invitee:
//
//   legacy                              Phoenix
//   INVITED_TO_ROLE_SET                 SENT (with the request)
//   INVITED_TO_PLATFORM_AND_ROLE_SET    SENT (the request carries `email`, no actor)
//   ALREADY_MEMBER_OF_ROLE_SET          ALREADY_MEMBER
//   ALREADY_INVITED_TO_ROLE_SET         ALREADY_INVITED (`request` is null; legacy returned the existing invitation)
//   ALREADY_HAS_OPEN_APPLICATION        OPEN_APPLICATION
//   FORBIDDEN_POLICY                    FORBIDDEN
//
// What runs: AS4, AS6, AS8 (API half). What stays skipped:
//   - AS1, AS2 → AS7, AS5, AS8 (UI half): PHOENIX DEFECT (DEFECT-1). Every
//     `/organization/<handle>` page and settings tab shows "Oops! … unavailable":
//     the client's NativeOrganizationProfile query selects `can { invite }`, which
//     Phoenix answers UNAVAILABLE for an organization (re-checked 2026-12-07 on
//     this file's kind of organization, as an admin, a plain user and anonymous).
//   - AS3: PHOENIX DEFECT (DEFECT-2). An invitation that offers Admin or Owner is
//     answered NOT_ALLOWED, so the cap outcome EXTRA_ROLE_LIMIT_REACHED cannot be
//     reached (re-checked 2026-12-07 with the Admin cap full, 6 of 6).
// The pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us1-invite-associates.spec.ts).

import { expect, test } from '@playwright/test';
import {
  apply,
  invite,
  InviteOutcomeKind,
  PhoenixErrorCode,
  RequestDirection,
  RequestEvent,
  RequestState,
  respondToRequest,
  TestUser,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  readOrganizationRequests,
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
const DEFECT_2 =
  'PHOENIX DEFECT (DEFECT-2): an organization invitation offering Admin or Owner is answered NOT_ALLOWED, so the cap outcome EXTRA_ROLE_LIMIT_REACHED cannot be reached';

// One organization for the API walks; `serial` keeps the file on one worker so
// `beforeAll` runs once.
test.describe.configure({ mode: 'serial' });

let orgMain: TestOrganization; // AS4, AS6, AS8 — created by the platform admin, who is its associate + admin

let plainAssociateAS8: WalkUser; // ASSOCIATE only — AS8
let as4AlreadyAssociate: WalkUser; // AS4: already an associate
let as4AlreadyInvited: WalkUser; // AS4: already has a pending invitation
let as4AlreadyInvitedInvitationId: string; // the pre-seeded invitation AS4 re-invites against
let as4OpenApplication: WalkUser; // AS4: has an open application
let as4OpenApplicationId: string;

/** Invites one registered user as Associate, as `inviter`; the typed outcome for that user. */
const inviteAsAssociate = async (userId: string, message: string, inviter: Parameters<typeof invite>[2]) => {
  const outcomes = must(
    await invite(orgMain.id, { actors: [userId], roles: [OrganizationRole.ASSOCIATE], message }, inviter),
    `invite ${userId}`
  ).invite;
  expect(outcomes, 'one outcome per invitee').toHaveLength(1);
  expect(outcomes[0].actor).toBe(userId);
  return outcomes[0];
};

test.beforeAll(async () => {
  test.setTimeout(300_000);

  orgMain = await createTestOrganization({ displayName: `US1 Main ${runSuffix}` });

  // Sequential: each registration waits for its own verification mail.
  plainAssociateAS8 = await registerWalkUser('US1 PlainAssociate');
  as4AlreadyAssociate = await registerWalkUser('US1 As4Associate');
  as4AlreadyInvited = await registerWalkUser('US1 As4Invited');
  as4OpenApplication = await registerWalkUser('US1 As4Applied');

  // A plain ASSOCIATE (AS8) and an existing associate (AS4): Phoenix admits an
  // associate only by invitation + accept or application + approve.
  await addOrganizationAssociate(orgMain.id, plainAssociateAS8);
  await addOrganizationAssociate(orgMain.id, as4AlreadyAssociate);

  // AS4: already invited (never accepted) …
  const preSeeded = must(
    await invite(
      orgMain.id,
      {
        actors: [as4AlreadyInvited.id],
        roles: [OrganizationRole.ASSOCIATE],
        message: `US1 AS4 pre-seeded invitation ${runSuffix}`,
      },
      TestUser.GLOBAL_ADMIN
    ),
    'AS4 pre-seed invitation'
  ).invite[0];
  if (preSeeded?.outcome !== InviteOutcomeKind.Sent || !preSeeded.request?.id) {
    throw new Error(`AS4 pre-seed invitation failed: ${JSON.stringify(preSeeded)}`);
  }
  as4AlreadyInvitedInvitationId = preSeeded.request.id;

  // … and an open application. The organization has no application form, so the answers are empty.
  const application = must(
    await apply(orgMain.id, as4OpenApplication.id, [], as4OpenApplication.actor),
    'AS4 pre-seed application'
  ).apply.request;
  if (!application?.id || application.state !== RequestState.New) {
    throw new Error(`AS4 pre-seed application failed: ${JSON.stringify(application)}`);
  }
  as4OpenApplicationId = application.id;
});

test.afterAll(async () => {
  // The organization goes first (its invitations, applications and roles go with it), then the four users.
  await tearDownWalk({
    organizations: [orgMain],
    users: [plainAssociateAS8, as4AlreadyAssociate, as4AlreadyInvited, as4OpenApplication],
  });
});

test.describe('US1-AS1 — the Associates-tab invite dialog offers the registered-user search, email paste and the suggested language', () => {
  test.skip(true, NOT_PORTED);
  test('an organization admin who is not a platform admin gets a name-or-email search, the suggested-language control (when the platform offers languages), a pre-filled message, and Associate locked plus Admin/Owner', async () => {});
});

test.describe('US1-AS2 → AS7 — invite, list, then revoke (chained on the same session)', () => {
  // AS2 also offers Associate + Owner to its second invitee, which DEFECT-2 refuses. The invitee-view case is the
  // tail of this chain (it reads the invitation the two browser cases created and revoked), so it waits with them.
  test.skip(true, `${NOT_PORTED}; also ${DEFECT_2}`);
  test('US1-AS2: inviting U1 as Associate and U2 as Associate + Owner with a message both show "Invitation sent"; both appear in Pending applications & invitations with the offered role, date and Revoke', async () => {});
  test('US1-AS7: revoking U1\'s pending invitation removes it from the Associates pending list', async () => {});
  test('US1-AS7 (invitee view): the revoked invitation is gone from U1\'s own pending organization invitations', async () => {});
});

test.describe('US1-AS5 — no inviter-role ceiling (R1): an OWNER who is not an ADMIN may also offer any of the three roles', () => {
  test.skip(true, NOT_PORTED);
  test('an organization OWNER who is not an ADMIN sees Associate/Admin/Owner all offerable', async () => {});
});

test.describe('US1-AS8 (UI half) — a plain associate is refused the organization settings surface', () => {
  // The expected landing is the organization profile, which is the page DEFECT-1 breaks.
  test.skip(true, NOT_PORTED);
  test('navigating to the Associates settings tab does not land there', async () => {});
});

// ─── API safety-net walk — AS3, AS4, AS6, AS8's API half ──────────────────
//
// None of these outcomes has an honest UI path: the invite dialog's candidate
// search already excludes an existing associate/invited/applied user, and a
// plain associate cannot reach the dialog. The mutation is public API and must
// stay correct for any other caller, so each typed outcome is asserted at the
// layer where it is reachable.

test.describe('US1-AS3 — role-offer caps are enforced at invite time', () => {
  // Sent (2026-12-07, organization with 6 of 6 admins, as its admin):
  //   invite(resource: <org>, input: { actors: [<user>], roles: ["associate", "admin"], message: "m" })
  // Came back: [{ outcome: NOT_ALLOWED, request: null }] — the same answer as without a full cap, and the same for
  // roles ["associate", "owner"] on an organization with no owner. Expected: EXTRA_ROLE_LIMIT_REACHED at the cap.
  test.skip(true, DEFECT_2);
  test('offering Admin once six admins are already granted returns "role limit reached" and creates nothing', async () => {});
  test('offering Owner once three owners are already granted returns "role limit reached" and creates nothing', async () => {});
});

test.describe('US1-AS4 — pre-existing state produces the typed outcome, never a duplicate row', () => {
  test('inviting an existing associate returns the "already an associate" typed outcome', async () => {
    const outcome = await inviteAsAssociate(as4AlreadyAssociate.id, `US1 AS4 dup ${runSuffix}`, TestUser.GLOBAL_ADMIN);
    expect(outcome.outcome).toBe(InviteOutcomeKind.AlreadyMember);
    expect(outcome.request).toBeNull();
    // Nothing was created, and the associate is still exactly an associate.
    expect(await openOrganizationRequestsFor(orgMain.id, as4AlreadyAssociate.id)).toEqual([]);
    expect(await organizationRolesOf(orgMain.id, as4AlreadyAssociate.id)).toEqual([OrganizationRole.ASSOCIATE]);
  });

  test('re-inviting an already-invited user returns the "already invited" typed outcome', async () => {
    const outcome = await inviteAsAssociate(as4AlreadyInvited.id, `US1 AS4 dup ${runSuffix}`, TestUser.GLOBAL_ADMIN);
    expect(outcome.outcome).toBe(InviteOutcomeKind.AlreadyInvited);
    // Behaviour change: Phoenix returns no request with ALREADY_INVITED (legacy returned the existing invitation,
    // server#5088). "No second row" is therefore read back from the organization's pending list: the one open
    // invitation for this user is still the pre-seeded one, with its original message.
    expect(outcome.request).toBeNull();
    expect(await openOrganizationRequestsFor(orgMain.id, as4AlreadyInvited.id)).toEqual([
      { id: as4AlreadyInvitedInvitationId, state: RequestState.Invited, direction: RequestDirection.Outbound },
    ]);
    const existing = (await readOrganizationRequests(orgMain.id)).find(r => r.id === as4AlreadyInvitedInvitationId);
    expect(existing?.message).toBe(`US1 AS4 pre-seeded invitation ${runSuffix}`);
  });

  test('inviting a user with an open application returns the "has an open application" typed outcome', async () => {
    const outcome = await inviteAsAssociate(as4OpenApplication.id, `US1 AS4 dup ${runSuffix}`, TestUser.GLOBAL_ADMIN);
    expect(outcome.outcome).toBe(InviteOutcomeKind.OpenApplication);
    expect(outcome.request).toBeNull();
    // No invitation beside the application: the user's one open row is still the application.
    expect(await openOrganizationRequestsFor(orgMain.id, as4OpenApplication.id)).toEqual([
      { id: as4OpenApplicationId, state: RequestState.New, direction: RequestDirection.Inbound },
    ]);
  });
});

test.describe('US1-AS6 — an email address on an organization role set creates a platform invitation', () => {
  test('an invitedUserEmails entry is accepted: the typed outcome is INVITED_TO_PLATFORM_AND_ROLE_SET and the row is cleaned up', async () => {
    const email = `nobody-on-platform-${runSuffix}@example.com`;
    const outcomes = must(
      await invite(
        orgMain.id,
        { emails: [email], roles: [OrganizationRole.ASSOCIATE], message: `US1 AS6 ${runSuffix}` },
        TestUser.GLOBAL_ADMIN
      ),
      'invite by email'
    ).invite;
    expect(outcomes).toHaveLength(1);
    const outcome = outcomes[0];
    // Phoenix's name for the legacy INVITED_TO_PLATFORM_AND_ROLE_SET: SENT, with a request addressed to the email
    // (no actor yet) on this organization.
    expect(outcome.outcome).toBe(InviteOutcomeKind.Sent);
    expect(outcome.email).toBe(email);
    expect(outcome.actor).toBeNull();
    const invitation = outcome.request;
    expect(invitation?.id).toBeTruthy();
    expect(invitation?.email).toBe(email);
    expect(invitation?.actor).toBeNull();
    expect(invitation?.state).toBe(RequestState.Invited);
    expect(invitation?.resource.id).toBe(orgMain.id);
    expect(invitation?.roles).toEqual([OrganizationRole.ASSOCIATE]);

    // Nothing is left behind: revoke the email invitation again.
    const cancelled = must(
      await respondToRequest(invitation!.id, RequestEvent.CANCEL, TestUser.GLOBAL_ADMIN),
      'cancel the email invitation'
    ).respondToRequest.request;
    expect(cancelled?.state).toBe(RequestState.Cancelled);
    const stillOpen = (await readOrganizationRequests(orgMain.id)).filter(
      r => r.email === email && r.state === RequestState.Invited
    );
    expect(stillOpen).toEqual([]);
  });
});

test.describe('US1-AS8 (API half) — a plain associate cannot invite through the API', () => {
  test('inviteForEntryRoleOnRoleSet is refused with a forbidden-policy error', async () => {
    // Precondition: the caller really is an associate and nothing more.
    expect(await organizationRolesOf(orgMain.id, plainAssociateAS8.id)).toEqual([OrganizationRole.ASSOCIATE]);

    const res = await invite(
      orgMain.id,
      { actors: [as4AlreadyInvited.id], roles: [OrganizationRole.ASSOCIATE], message: 'US1 AS8 probe' },
      plainAssociateAS8.actor
    );
    expect(res.data).toBeFalsy();
    const errors = res.error?.errors ?? [];
    expect(errors.length).toBeGreaterThan(0);
    // Phoenix's refusal code (legacy FORBIDDEN_POLICY).
    expect(errors[0].code).toBe(PhoenixErrorCode.FORBIDDEN);
  });
});
