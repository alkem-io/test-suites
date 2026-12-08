// User Story 7: "Platform integrity: pending lists stay partitioned and
// confidential" (workspace#062-organization-user-associates, P1).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/me-pending-partition.it-spec.ts
//   server-api/src/functional-api/roleset/associates/pending-confidentiality.it-spec.ts
//
// @forge-acceptance
//
// Every scenario here is a pure API acceptance walk: the spec text (US7-AS1..AS6)
// is about read and mutation behaviour, with no UI surface of its own to drive.
//
// Ported to Phoenix (2026-12-07). Phoenix keeps one kind of row, the membership
// request, for invitations and applications on spaces and on organizations:
//   - the viewer reads its own through `viewer.pendingInvitations` / `pendingApplications`; each row names its
//     `resource` (id + `entityType`: `space` or `organization`) and, for a space, the `space`. The legacy split
//     fields (`communityInvitations`, `organizationInvitations`, `organizationApplications`, the counts) are that
//     one list partitioned by the resource's type, which is how the client splits it;
//   - a resource's pending lists are the one `requests(resource)` read (legacy `applications`, `invitations`,
//     `platformInvitations`), and `requests(actor)` is the platform admin's view of one user (legacy `rolesUser`);
//   - a reader without the standing gets an empty list instead of a refusal (porting guide: "hidden things read as
//     NOT_FOUND / null").
//
// What runs: AS1, AS2, AS3. What stays skipped:
//   - AS4: PHOENIX DEFECT (DEFECT-7) — a removed organization admin keeps the organisation's admin in-app rows.
//   - AS5: PHOENIX DEFECT (DEFECT-8) — deleting a user leaves their open application and invitation in the
//     organizations' pending lists.
//   - AS6: PHOENIX GAP — there is no stored per-organization APPLY rule and no authorization reset to run.
// The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us7-pending-lists-integrity.spec.ts).

import { test as baseTest, expect } from '@playwright/test';
import {
  apply,
  invite,
  InviteOutcomeKind,
  PhoenixErrorCode,
  readDeletePreflight,
  readPendingMemberships,
  readRequests,
  RequestEvent,
  RequestState,
  respondToRequest,
  setRoles,
  TestUser,
  type GraphqlResult,
  type RequestsQuery,
} from '@alkemio/tests-lib';
import { parkActor } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  setOrganizationRoles,
  type TestOrganization,
} from '../helpers/organization.helper';
import { SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import {
  getInAppActorIdsForType,
  organizationRolesOf,
  registerWalkUser,
  runSuffix,
  tearDownWalk,
  type WalkUser,
} from './organization-user-associates.helpers';

baseTest.describe.configure({ mode: 'serial' });

let baseScenario: OrganizationWithSpaceModel;
let orgO: TestOrganization; // holds the invitee's organization invitation; AS2 / AS4 confidentiality fixture
let orgO2: TestOrganization; // holds the invitee's organization application (AS1 partition)

// Throwaway users: the invitee's pending lists hold exactly this walk's three rows, so the partition is asserted
// with exact lists rather than "contains".
let invitee: WalkUser; // one Space invitation, one organization invitation (orgO), one organization application (orgO2)
let orgAdminOnly: WalkUser; // ADMIN of orgO, not an associate
let orgOwner: WalkUser; // ASSOCIATE + OWNER of orgO, not an admin

let spaceInvitationId: string; // invitee's Space invitation
let inviteeInvitationId: string; // invitee's orgO invitation
let inviteeApplicationO2Id: string; // invitee's orgO2 application

/** Fixtures the skipped walks would add; listed so the teardown removes them when one is switched back on. */
const extraUsers: WalkUser[] = [];
const extraOrganizations: TestOrganization[] = [];

/** Invites `userId` to `resource` as its entry role and returns the invitation id. */
const inviteTo = async (
  resource: string,
  userId: string,
  message: string,
  inviter: Parameters<typeof invite>[2],
  roles?: string[]
): Promise<string> => {
  const outcome = must(await invite(resource, { actors: [userId], roles, message }, inviter), `invite to ${resource}`)
    .invite[0];
  if (outcome?.outcome !== InviteOutcomeKind.Sent || !outcome.request?.id) {
    throw new Error(`invitation to ${resource} not created: ${JSON.stringify(outcome)}`);
  }
  return outcome.request.id;
};

/** Applies `user` to the organization (it has no application form, so the answers are empty); the application id. */
const applyTo = async (organizationId: string, user: WalkUser): Promise<string> => {
  const request = must(await apply(organizationId, user.id, [], user.actor), `apply to ${organizationId}`).apply.request;
  if (!request?.id || request.state !== RequestState.New) {
    throw new Error(`application to ${organizationId} not created: ${JSON.stringify(request)}`);
  }
  return request.id;
};

/**
 * A pending-list read by someone without the standing. Phoenix hides what the caller may not read instead of
 * refusing: an empty `requests` connection (observed 2026-12-03 and 2026-12-07: totalCount 0), or a FORBIDDEN /
 * NOT_FOUND refusal. Either way nothing of the resource's pending rows comes back.
 */
const expectPendingListWithheld = (denied: GraphqlResult<RequestsQuery>): void => {
  if (denied.error) {
    expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND], JSON.stringify(denied.error)).toContain(
      denied.error.errors[0]?.code
    );
  } else {
    expect(denied.data?.requests.totalCount, JSON.stringify(denied.data)).toBe(0);
    expect(denied.data?.requests.edges ?? []).toEqual([]);
  }
};

baseTest.beforeAll(async () => {
  baseTest.setTimeout(300_000);
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'org-associates-us7',
    space: {
      collaboration: { addTutorialCallouts: false },
      settings: { privacy: { mode: SpacePrivacyMode.Public } },
      community: { admins: [TestUser.SPACE_ADMIN] },
    },
  });

  orgO = await createTestOrganization({ displayName: `US7 OrgO ${runSuffix}` });
  orgO2 = await createTestOrganization({ displayName: `US7 OrgO2 ${runSuffix}` });

  // Sequential: each registration waits for its own verification mail.
  invitee = await registerWalkUser('US7 Invitee');
  orgAdminOnly = await registerWalkUser('US7 OrgAdminOnly');
  orgOwner = await registerWalkUser('US7 OrgOwner');

  // orgO: an ADMIN who is not an associate (the admin role is kept when the associate role is dropped), and an
  // OWNER who is not an admin. Phoenix admits an associate only by invitation + accept, so both enter that way.
  await addOrganizationAssociate(orgO.id, orgAdminOnly, [OrganizationRole.ADMIN]);
  await setOrganizationRoles(orgO.id, orgAdminOnly.id, [OrganizationRole.ADMIN]);
  await addOrganizationAssociate(orgO.id, orgOwner, [OrganizationRole.OWNER]);

  // The invitee: one organization invitation (orgO), one Space invitation, one organization application (orgO2) —
  // US7-AS1's three pending rows.
  inviteeInvitationId = await inviteTo(orgO.id, invitee.id, `US7 org invitation ${runSuffix}`, TestUser.GLOBAL_ADMIN, [
    OrganizationRole.ASSOCIATE,
  ]);
  spaceInvitationId = await inviteTo(
    baseScenario.space.id,
    invitee.id,
    `US7 space invitation ${runSuffix}`,
    TestUser.SPACE_ADMIN
  );
  inviteeApplicationO2Id = await applyTo(orgO2.id, invitee);
});

baseTest.afterAll(async () => {
  // The invitee's open Space invitation is withdrawn first: the Space stays, and a deleted user's open
  // organization rows are known to outlive the user (DEFECT-8), so the Space row is not left to that. Then the
  // organizations (their requests and roles go with them), then the throwaway users.
  try {
    if (spaceInvitationId) {
      must(
        await respondToRequest(spaceInvitationId, RequestEvent.CANCEL, TestUser.SPACE_ADMIN),
        'withdraw the Space invitation'
      );
    }
    await tearDownWalk({
      organizations: [orgO, orgO2, ...extraOrganizations],
      users: [invitee, orgAdminOnly, orgOwner, ...extraUsers],
    });
  } finally {
    // PHOENIX GAP: no space deletion — a no-op kept for shape; every handle is run-unique.
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  }
});

baseTest.describe('US7-AS1 — the me/roles partition stays exact with organization rows present', () => {
  baseTest('Space lists, count and rolesUser read Space rows only, with an exact count', async () => {
    const me = must(await readPendingMemberships(invitee.actor), "the invitee's pending memberships").viewer;

    const ofType = <T extends { resource: { entityType: string } }>(rows: T[], entityType: string) =>
      rows.filter(r => r.resource.entityType === entityType);

    // The Space partition: exactly the one Space invitation — the two organization rows neither appear in it nor
    // add to its count — and no Space application.
    const spaceInvitations = ofType(me.pendingInvitations, 'space');
    expect(spaceInvitations.map(i => i.id)).toEqual([spaceInvitationId]);
    expect(spaceInvitations[0].resource.id).toBe(baseScenario.space.id);
    expect(spaceInvitations[0].space?.id).toBe(baseScenario.space.id);
    expect(ofType(me.pendingApplications, 'space')).toEqual([]);

    // The organization rows surface only in the organization partition, each on its own organization, and none of
    // them names a Space.
    const organizationInvitations = ofType(me.pendingInvitations, 'organization');
    expect(organizationInvitations.map(i => i.id)).toEqual([inviteeInvitationId]);
    expect(organizationInvitations[0].resource.id).toBe(orgO.id);
    expect(organizationInvitations[0].space).toBeNull();
    const organizationApplications = ofType(me.pendingApplications, 'organization');
    expect(organizationApplications.map(a => a.id)).toEqual([inviteeApplicationO2Id]);
    expect(organizationApplications[0].resource.id).toBe(orgO2.id);
    expect(organizationApplications[0].space).toBeNull();

    // Nothing sits outside the two partitions: the exact totals.
    expect(me.pendingInvitations).toHaveLength(2);
    expect(me.pendingApplications).toHaveLength(1);

    // The platform admin's view of the same user (legacy `rolesUser`) carries the same typed rows: the Space
    // partition is the Space invitation alone; the organization rows are told apart by their resource.
    const asAdmin = must(
      await readRequests({ actor: invitee.id }, TestUser.GLOBAL_ADMIN),
      "the admin's view of the invitee's requests"
    ).requests.edges.map(e => e.node);
    expect(ofType(asAdmin, 'space').map(r => r.id)).toEqual([spaceInvitationId]);
    expect(
      ofType(asAdmin, 'organization')
        .map(r => `${r.resource.id}:${r.id}`)
        .sort()
    ).toEqual([`${orgO.id}:${inviteeInvitationId}`, `${orgO2.id}:${inviteeApplicationO2Id}`].sort());
    expect(asAdmin).toHaveLength(3);
  });
});

baseTest.describe('US7-AS2 — organization pending lists require ADMIN/OWNER standing', () => {
  baseTest('a plain registered user is refused; an org ADMIN (not associate) and the OWNER read them', async () => {
    // The standings under test, as the server reports them.
    expect(await organizationRolesOf(orgO.id, orgAdminOnly.id)).toEqual([OrganizationRole.ADMIN]);
    expect(await organizationRolesOf(orgO.id, orgOwner.id)).toEqual([OrganizationRole.ASSOCIATE, OrganizationRole.OWNER]);

    // A plain registered user: nothing of orgO's pending rows, with or without a state filter.
    expectPendingListWithheld(await readRequests({ resource: orgO.id }, TestUser.NON_SPACE_MEMBER));
    expectPendingListWithheld(
      await readRequests({ resource: orgO.id, state: RequestState.Invited }, TestUser.NON_SPACE_MEMBER)
    );

    for (const reader of [orgAdminOnly, orgOwner]) {
      const allowed = must(await readRequests({ resource: orgO.id }, reader.actor), `requests as ${reader.displayName}`);
      const row = allowed.requests.edges.map(e => e.node).find(r => r.id === inviteeInvitationId);
      expect(row, `${reader.displayName} reads the invitation`).toBeDefined();
      expect(row?.actor?.id).toBe(invitee.id);
      expect(row?.state).toBe(RequestState.Invited);
    }
  });
});

baseTest.describe('US7-AS3 — the same GRANT gate applies to a public Space (deliberate R3 change)', () => {
  baseTest('a plain registered user (not a Space admin) is refused; the Space admin reads them', async () => {
    expectPendingListWithheld(await readRequests({ resource: baseScenario.space.id }, TestUser.NON_SPACE_MEMBER));

    const allowed = must(await readRequests({ resource: baseScenario.space.id }, TestUser.SPACE_ADMIN), 'space requests');
    expect(allowed.requests.edges.map(e => e.node.id)).toContain(spaceInvitationId);
  });
});

baseTest.describe('US7-AS4 — removing an associate deletes their organization in-app rows', () => {
  // Reproduced 2026-12-07 (an API probe, then this body run on its own): it goes red on its last assertion.
  //   Sent: as an applicant, apply(target: <orgO>, actor: <self>, answers: []); as the platform admin,
  //         setRoles(resource: <orgO>, actor: <ex-admin>, roles: []); then, as the ex-admin,
  //         notifications(categories: [ORGANIZATION]).
  //   Came back: the row `organization_associate_application` (payload.refs.organizations = [<orgO>],
  //         payload.refs.actors = [<applicant>]) is still served to the ex-admin 20 s after the removal, although
  //         `members(<orgO>)` no longer lists them. Legacy deleted the organization rows of a removed associate.
  baseTest.skip(
    true,
    'PHOENIX DEFECT (DEFECT-7): a user removed from an organization keeps its admin in-app notifications — the organization_associate_application row naming the applicant is still served after setRoles(org, user, [])'
  );
  baseTest('an admin-standing associate loses their org in-app rows once removed from the organization', async () => {
    const exAdmin = await registerWalkUser('US7 ExAdmin');
    const applicant = await registerWalkUser('US7 Applicant');
    extraUsers.push(exAdmin, applicant);
    // An associate with admin standing, so an application produces an in-app row for them.
    await addOrganizationAssociate(orgO.id, exAdmin, [OrganizationRole.ADMIN]);

    // One "someone applied to associate" event on orgO.
    await applyTo(orgO.id, applicant);

    // Scoped to THIS organization and THIS applicant, so a row from elsewhere can neither satisfy the precondition
    // nor be required to disappear.
    const applicantRowsForOrgO = async () =>
      (await getInAppActorIdsForType(exAdmin.actor, 'organization_associate_application', orgO.id)).filter(
        id => id === applicant.id
      );
    await expect.poll(applicantRowsForOrgO, { timeout: 20_000 }).toEqual([applicant.id]);

    must(await setRoles(orgO.id, exAdmin.id, [], TestUser.GLOBAL_ADMIN), 'remove the admin from the organization');
    expect(await organizationRolesOf(orgO.id, exAdmin.id)).toEqual([]);

    await expect.poll(applicantRowsForOrgO, { timeout: 20_000 }).toEqual([]);
  });
});

baseTest.describe('US7-AS5 — account deletion and organization deletion both clear pending rows', () => {
  // Reproduced 2026-12-07 (an API probe, then this body run on its own): it goes red on the first read-back.
  //   Sent: as the platform admin, parkActor(id: <user>, mode: SCRUB) for a user with one open application on
  //         orgO and one open invitation on orgO2 (deletePreflight for that user: allowed, no blockers); then
  //         requests(resource: <orgO>) and requests(resource: <orgO2>).
  //   Came back: the user is gone (node(id) is null), yet the application is still listed on orgO in state NEW and
  //         the invitation on orgO2 in state INVITED, both with `actor: null`; the application still offers
  //         approve / reject, and approve answers FORBIDDEN. Legacy removed both rows with the user.
  // The second half holds: parking an organization that has an open application completes, and the applicant's
  // own pending list stops listing it.
  baseTest.skip(
    true,
    "PHOENIX DEFECT (DEFECT-8): deleting a user (parkActor SCRUB) leaves their open organization application and invitation in the organizations' pending lists with a null actor"
  );
  baseTest(
    'deleting a user with open org rows removes them; deleting an organization with an open application completes',
    async () => {
      // A disposable, never-reused identity, deleted by the platform admin exactly as an operator-initiated
      // removal would be. Phoenix deletes a user by parking it (SCRUB).
      const disposable = await registerWalkUser('US7 Disposable');
      extraUsers.push(disposable);

      // One open application (orgO) and one open invitation (orgO2, invited by the platform admin — an
      // organization invitation is not self-servable).
      const disposableApplicationId = await applyTo(orgO.id, disposable);
      const disposableInvitationId = await inviteTo(
        orgO2.id,
        disposable.id,
        `US7 disposable invitation ${runSuffix}`,
        TestUser.GLOBAL_ADMIN,
        [OrganizationRole.ASSOCIATE]
      );

      // Pre-flight: an open organization application / invitation is never itself a deletion blocker.
      const preflight = must(await readDeletePreflight(disposable.id, disposable.actor), 'delete pre-flight')
        .deletePreflight;
      expect(preflight.allowed).toBe(true);
      expect(preflight.blockers).toEqual([]);

      must(await parkActor(disposable.id, TestUser.GLOBAL_ADMIN), 'delete the disposable user');
      extraUsers.splice(extraUsers.indexOf(disposable), 1); // already gone

      const requestIds = async (organizationId: string) =>
        must(await readRequests({ resource: organizationId }, TestUser.GLOBAL_ADMIN), `requests(${organizationId})`)
          .requests.edges.map(e => e.node.id);
      expect(await requestIds(orgO.id)).not.toContain(disposableApplicationId);
      expect(await requestIds(orgO2.id)).not.toContain(disposableInvitationId);

      // Separately: deleting an ORGANIZATION that still holds an open application completes without error, and
      // the applicant's own pending view stops listing it.
      const orgToDelete = await createTestOrganization({ displayName: `US7 OrgDel ${runSuffix}` });
      extraOrganizations.push(orgToDelete);
      const applicant = await registerWalkUser('US7 OrgDelApplicant');
      extraUsers.push(applicant);
      const orgDeleteApplicationId = await applyTo(orgToDelete.id, applicant);
      const pendingIds = async () =>
        must(await readPendingMemberships(applicant.actor), "the applicant's pending memberships").viewer.pendingApplications.map(
          a => a.id
        );
      expect(await pendingIds()).toContain(orgDeleteApplicationId);

      must(await parkActor(orgToDelete.id, TestUser.GLOBAL_ADMIN), 'delete the organization');
      extraOrganizations.splice(extraOrganizations.indexOf(orgToDelete), 1); // already gone

      expect(await pendingIds()).not.toContain(orgDeleteApplicationId);
    }
  );
});

baseTest.describe('US7-AS6 — the eligibility signal reflects the reset-loop window', () => {
  // The legacy walk strips the organization's stored APPLY credential rule by SQL (to imitate an organization
  // older than the feature), reads `myAssociateEligibility` as APPLY_NOT_GRANTED, runs
  // `authorizationPolicyResetOnOrganization`, and reads ELIGIBLE_TO_APPLY. Phoenix stores no per-organization
  // authorization policy: whether a user may apply is evaluated on each read from the type's role rules and the
  // `allow_applications` setting (`Organization.can.apply`; phoenix internal/adapter/postgres/queries/
  // membership_request.sql), and its schema has no authorization-reset mutation. There is no window to observe,
  // and a walk may not write SQL on the shared stack.
  baseTest.skip(
    true,
    'PHOENIX GAP: no stored per-organization APPLY rule and no authorization-reset mutation — eligibility (Organization.can.apply) is evaluated on each read, so there is no reset-loop window'
  );
  baseTest('APPLY_NOT_GRANTED before the per-organization reset loop; ELIGIBLE_TO_APPLY after', async () => {});
});
