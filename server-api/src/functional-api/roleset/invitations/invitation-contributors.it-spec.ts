/**
 * Invitations of existing users to a space (roleset knowledge: the invitation rules).
 *
 * Phoenix: `invite(resource, { actors, roles })` answers one outcome per invitee (SENT, ALREADY_MEMBER,
 * ALREADY_INVITED, OPEN_APPLICATION, NOT_ALLOWED, …) with the outbound MembershipRequest (state INVITED); the lifecycle
 * is `respondToRequest(id, event)` (invitee: accept / reject; inviter side: cancel / reject, then archive). There is no
 * invitation deletion: `cancel` withdraws it. Errors are generic codes (FORBIDDEN, NOT_FOUND, CONFLICT…), never the
 * legacy messages. The invitees are throwaway users, so every case starts from a clean slate.
 */
import {
  errorCode,
  parkActor,
  ParkMode,
  readPendingMemberships,
  readSpace,
  registerTestUser,
  RequestState,
  InviteOutcomeKind,
  PhoenixErrorCode,
  TestUser,
  type GraphqlActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { createApplication, deleteApplication } from '@functional-api/roleset/application/application.request.params';
import { deleteInvitation, inviteForEntryRoleOnRoleSet } from './invitation.request.params';
import { eventOnRoleSetInvitation } from '../roleset-events.request.params';
import { getCommunityApplicationsInvitations } from '../roleset.request.params';
import { assignRoleToUser, rememberActor, RoleName } from '../roles-request.params';

let baseScenario: OrganizationWithSpaceModel;

const newInvitee = async (): Promise<TestUserAccount> => {
  const user = await registerTestUser({ prefix: 'invitee' });
  rememberActor(user.id, { session: user.session });
  return user;
};
const as = (user: TestUserAccount): GraphqlActor => ({ session: user.session });

/** Invites `user` to the L0 space with `roles` as `inviter`; returns the first outcome. */
const inviteUser = async (user: TestUserAccount, roles: string[] = [], inviter: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [user.id], [], 'welcome', roles, inviter);
  return { res, outcome: res.data?.invite[0] };
};

const spaceInvitations = async () =>
  (await getCommunityApplicationsInvitations(baseScenario.space.id)).data?.lookup.roleSet.invitations ?? [];

/** The space as `actor` sees it. A non-member of a private space reads its meta only (`can.read` false, no roles). */
const spaceAs = async (actor: GraphqlActor) => {
  const res = await readSpace(baseScenario.space.id, actor);
  return (res.data?.node ?? null) as { can?: { update: boolean; manageMembers: boolean; read: boolean }; membership?: { roles: string[] } | null } | null;
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'access-invitations',
    space: {
      settings: { privacy: { mode: 'PRIVATE' }, membership: { policy: 'APPLICATIONS' } },
      community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] },
    },
  });
});

describe('Invitations', () => {
  test('should create invitation', async () => {
    const user = await newInvitee();

    const { res, outcome } = await inviteUser(user);

    expect(res.error).toBeUndefined();
    expect(outcome?.outcome).toBe(InviteOutcomeKind.Sent);
    const listed = (await spaceInvitations()).find(i => i.id === outcome?.request?.id);
    expect(listed?.state).toEqual(RequestState.Invited);
    expect(listed?.actor?.id).toEqual(user.id);
  });

  test('should create space invitation, when previous was REJECTED and ARCHIVED', async () => {
    const user = await newInvitee();
    const first = (await inviteUser(user)).outcome!.request!;
    expect((await eventOnRoleSetInvitation(first.id, 'REJECT', as(user))).error).toBeUndefined();
    expect((await eventOnRoleSetInvitation(first.id, 'ARCHIVE')).error).toBeUndefined();

    const second = (await inviteUser(user)).outcome;

    expect(second?.outcome).toBe(InviteOutcomeKind.Sent);
    expect(second?.request?.id).not.toEqual(first.id);
    const pending = (await readPendingMemberships(as(user))).data?.viewer.pendingInvitations ?? [];
    expect(pending).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: second!.request!.id, state: RequestState.Invited, space: { id: baseScenario.space.id } })])
    );
  });

  // Phoenix has no delete: the inviter withdraws with `cancel` (CANCELLED) and the open list no longer has it; the
  // address can be invited again.
  test('should remove invitation', async () => {
    const user = await newInvitee();
    const first = (await inviteUser(user)).outcome!.request!;

    const removed = await deleteInvitation(first.id);

    expect(removed.error).toBeUndefined();
    expect(removed.data!.respondToRequest.request!.state).toEqual(RequestState.Cancelled);
    expect((await spaceInvitations()).filter(i => i.actor?.id === user.id && i.state === RequestState.Invited)).toHaveLength(0);
    expect((await inviteUser(user)).outcome?.outcome).toBe(InviteOutcomeKind.Sent);
  });

  // Legacy: skipped, with a body that read the whole role set and expected an error. The case it names is a request
  // for an invitation that does not exist: answering one is NOT_FOUND, for the platform admin as for a user.
  test('should throw error for quering not existing invitation', async () => {
    const user = await newInvitee();
    const real = (await inviteUser(user)).outcome!.request!;
    const unknown = '00000000-0000-4000-8000-000000000000';

    expect(errorCode(await eventOnRoleSetInvitation(unknown, 'ACCEPT', as(user)))).toBe(PhoenixErrorCode.NOT_FOUND);
    expect(errorCode(await eventOnRoleSetInvitation(unknown, 'CANCEL'))).toBe(PhoenixErrorCode.NOT_FOUND);
    // Control: the same event on the invitation that exists is taken.
    expect((await eventOnRoleSetInvitation(real.id, 'ACCEPT', as(user))).error).toBeUndefined();
  });

  test('should throw error for creating the same invitation twice', async () => {
    const user = await newInvitee();
    expect((await inviteUser(user)).outcome?.outcome).toBe(InviteOutcomeKind.Sent);

    const second = (await inviteUser(user)).outcome;

    expect(second?.outcome).toBe(InviteOutcomeKind.AlreadyInvited);
  });

  // CM-26: "A deletion removes, all together, the user's invitations, applications, profile, …" (legacy asserted the
  // space's invitation list empty after `deleteUser`).
  // Was a PHOENIX DEFECT until 2026-12-08 (develop 78226a9): after `parkActor(user, SCRUB)` the invitation stayed in
  // `requests(resource)` in state INVITED with `actor: null`. Gone since Wave 4 (6194fc6): passed twice on the local
  // stack on 2026-12-10, re-enabled.
  test('should return invitations after user is removed', async () => {
    const user = await newInvitee();
    const request = (await inviteUser(user)).outcome!.request!;
    expect((await spaceInvitations()).find(i => i.id === request.id)?.state).toEqual(RequestState.Invited);

    expect((await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();

    await expect
      .poll(async () => (await spaceInvitations()).filter(i => i.id === request.id && i.state === RequestState.Invited), { timeout: 15_000 })
      .toHaveLength(0);
  });
});

describe('Invitations-flows', () => {
  test('invitee is able to ACCEPT EXTRA ROLES invitation and access space data', async () => {
    const user = await newInvitee();
    const request = (await inviteUser(user, [RoleName.Admin, RoleName.Lead])).outcome!.request!;
    expect(request.roles.sort()).toEqual(['admin', 'lead', 'member']);

    expect((await eventOnRoleSetInvitation(request.id, 'ACCEPT', as(user))).error).toBeUndefined();

    const space = await spaceAs(as(user));
    expect(space?.membership?.roles.sort()).toEqual(['admin', 'lead', 'member']);
    expect(space?.can).toMatchObject({ read: true, update: true, manageMembers: true });
  });

  test('invitee is able to ACCEPT invitation and access space data', async () => {
    const user = await newInvitee();
    expect((await spaceAs(as(user)))?.can?.read).toBe(false);
    const request = (await inviteUser(user)).outcome!.request!;

    expect((await eventOnRoleSetInvitation(request.id, 'ACCEPT', as(user))).error).toBeUndefined();

    const space = await spaceAs(as(user));
    expect(space?.membership?.roles).toEqual(['member']);
    expect(space?.can).toMatchObject({ read: true, update: false, manageMembers: false });
  });

  test('invitee is able to REJECT and ARCHIVE invitation: no access to space data', async () => {
    const user = await newInvitee();
    const request = (await inviteUser(user)).outcome!.request!;

    const rejected = await eventOnRoleSetInvitation(request.id, 'REJECT', as(user));
    expect(rejected.data?.respondToRequest.request?.state).toEqual(RequestState.Rejected);
    // Phoenix: archiving a rejected invitation is the inviter side's event, not the invitee's.
    expect((await eventOnRoleSetInvitation(request.id, 'ARCHIVE')).error).toBeUndefined();

    const space = await spaceAs(as(user));
    expect(space?.can?.read).toBe(false);
    // Since server-go #141 a non-member reads an empty membership (`roles: []`, as on the old platform), not null.
    expect(space?.membership?.roles ?? []).toEqual([]);
  });

  test('should return ALREADY_MEMBER result, when sending invitation to a member', async () => {
    const user = await newInvitee();
    await assignRoleToUser(user.id, baseScenario.space.id, RoleName.Member);

    const { outcome } = await inviteUser(user);

    expect(outcome?.outcome).toBe(InviteOutcomeKind.AlreadyMember);
    expect(outcome?.request).toBeFalsy();
  });

  test('should fail to send invitation, when user has active application', async () => {
    const user = await newInvitee();
    const application = await createApplication(baseScenario.space.id, as(user));
    expect(application.error).toBeUndefined();

    const { outcome } = await inviteUser(user);
    await deleteApplication(application.data!.apply.request!.id, as(user));

    expect(outcome?.outcome).toBe(InviteOutcomeKind.OpenApplication);
    expect(outcome?.request?.direction ?? 'INBOUND').not.toBe('OUTBOUND');
  });

  test('User with received invitation, cannot apply to the community', async () => {
    const user = await newInvitee();
    await inviteUser(user);
    const before = (await readPendingMemberships(as(user))).data!.viewer;
    expect(before.pendingInvitations.length).toBeGreaterThan(0);

    const res = await createApplication(baseScenario.space.id, as(user));

    expect(res.error?.errors[0].code, 'the application is refused because an invitation is open').toBe(PhoenixErrorCode.CONFLICT);
    expect((await readPendingMemberships(as(user))).data!.viewer.pendingApplications).toHaveLength(before.pendingApplications.length);
  });
});

describe('Invitations - Authorization', () => {
  describe('DDT rights to change invitation state', () => {
    test.each`
      text
      ${RequestState.Accepted}
    `('User: "$user", should get: "$text" to update invitation of another user', async ({ text }) => {
      const user = await newInvitee();
      const request = (await inviteUser(user)).outcome!.request!;

      const result = await eventOnRoleSetInvitation(request.id, 'ACCEPT', as(user));

      expect(result.data?.respondToRequest.request?.state).toEqual(text);
    });

    // Nobody but the invitee can accept: refused (FORBIDDEN / VALIDATION for an event not available to the caller)
    // and the invitation stays INVITED.
    test.each`
      user
      ${TestUser.SPACE_MEMBER}
      ${TestUser.QA_USER}
      ${TestUser.GLOBAL_ADMIN}
      ${TestUser.GLOBAL_SUPPORT_ADMIN}
      ${TestUser.SPACE_ADMIN}
    `('User: "$user", is refused when updating the invitation of another user', async ({ user }) => {
      const invitee = await newInvitee();
      const request = (await inviteUser(invitee)).outcome!.request!;

      const result = await eventOnRoleSetInvitation(request.id, 'ACCEPT', user);

      expect(result.error, JSON.stringify(result.data)).toBeDefined();
      expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.VALIDATION, PhoenixErrorCode.NOT_FOUND]).toContain(result.error!.errors[0].code);
      expect((await spaceInvitations()).find(i => i.id === request.id)?.state).toEqual(RequestState.Invited);
    });
  });

  describe('DDT users with rights to create invitation', () => {
    test.each`
      user                             | state
      ${TestUser.GLOBAL_ADMIN}         | ${RequestState.Invited}
      ${TestUser.SPACE_ADMIN}          | ${RequestState.Invited}
    `('User: "$user", should get: "$text" to create invitation to another user', async ({ user, state }) => {
      const invitee = await newInvitee();

      const { res, outcome } = await inviteUser(invitee, [], user);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(outcome?.request?.state).toEqual(state);
    });

    // FC1 / FC1b: Platform Support reaches a space only when its "support acts as admin" setting
    // (allow_platform_support_as_admin) is on; this private space leaves it off, so Support does not see the space and
    // its invite answers NOT_FOUND (FC-D36).
    test.each`
      user
      ${TestUser.GLOBAL_SUPPORT_ADMIN}
    `('User: "$user", should get: "$text" to create invitation to another user', async ({ user }) => {
      const invitee = await newInvitee();

      const { res } = await inviteUser(invitee, [], user);

      expect(res.error?.errors[0].code).toBe(PhoenixErrorCode.NOT_FOUND);
    });
  });

  describe('DDT users with NO rights to create invitation', () => {
    test.each`
      user
      ${TestUser.GLOBAL_LICENSE_ADMIN}
      ${TestUser.SPACE_MEMBER}
      ${TestUser.QA_USER}
      ${TestUser.NON_SPACE_MEMBER}
    `('User: "$user", is refused when creating an invitation to another user', async ({ user }) => {
      const invitee = await newInvitee();

      const { res } = await inviteUser(invitee, [], user);

      expect(res.error, JSON.stringify(res.data)).toBeDefined();
      expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND]).toContain(res.error!.errors[0].code);
      expect((await spaceInvitations()).filter(i => i.actor?.id === invitee.id)).toHaveLength(0);
    });
  });
});
