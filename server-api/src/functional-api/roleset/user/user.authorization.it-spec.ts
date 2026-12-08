import { PhoenixErrorCode, readSpace, setRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { getRoleSetMembersList } from '../roleset.request.params';

/**
 * Who may admit members to a space (roleset knowledge RS-03, RS-21, RS-68 and the entry-role rules).
 *
 * The legacy matrices read `roleSet.authorization.myPrivileges`. In Phoenix the space is the role set and its
 * `can.privileges` carries the same entry privileges under shorter names:
 *
 *   ROLESET_ENTRY_ROLE_ASSIGN → ASSIGN (add a member directly)      ROLESET_ENTRY_ROLE_INVITE → INVITE
 *   ROLESET_ENTRY_ROLE_APPLY  → APPLY                               ROLESET_ENTRY_ROLE_JOIN   → JOIN
 *
 * The matrices below are the legacy rows, narrowed to these four (the file's subject: who holds ASSIGN, and what the
 * others are offered instead). The content privileges of the same rows (CREATE, READ, UPDATE, DELETE, GRANT) are
 * proven per role in journey/space/space-platform-settings.it-spec.ts. The legacy Beta Tester row is dropped: that
 * persona was a second space admin and repeated the space admin's row.
 *
 * Scenario, as legacy: a public top-level space, a private subspace and a private sub-subspace, all three taking
 * applications; "allow platform support as admin" is on, and so is "allow subspace admins to invite members" (RS-32).
 */
const ENTRY = ['APPLY', 'ASSIGN', 'INVITE', 'JOIN'];
let baseScenario: OrganizationWithSpaceModel;

/** The entry privileges `user` holds on the space, sorted; [] when the space gives the user nothing. */
const entryPrivileges = async (spaceId: string, user: TestUser): Promise<string[]> => {
  const res = await readSpace(spaceId, user);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const privileges = ((res.data?.node as { can?: { privileges: string[] } } | null)?.can?.privileges ?? []) as string[];
  return privileges.filter(p => ENTRY.includes(p)).sort();
};

beforeAll(async () => {
  // RS-32: "Admins of a subspace may invite into the parent only while the parent allows it" — on, as the legacy rows assume.
  const applications = { membership: { policy: 'APPLICATIONS', allowSubspaceAdminsToInviteMembers: true } } as const;
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'access-user-authorizations',
    space: {
      community: {
        admins: [TestUser.SPACE_ADMIN],
        members: [
          TestUser.SPACE_MEMBER,
          TestUser.SPACE_ADMIN,
          TestUser.SUBSPACE_MEMBER,
          TestUser.SUBSPACE_ADMIN,
          TestUser.SUBSUBSPACE_MEMBER,
          TestUser.SUBSUBSPACE_ADMIN,
        ],
      },
      settings: { privacy: { mode: 'PUBLIC', allowPlatformSupportAsAdmin: true }, ...applications },
      subspace: {
        community: {
          admins: [TestUser.SUBSPACE_ADMIN],
          members: [TestUser.SUBSPACE_MEMBER, TestUser.SUBSPACE_ADMIN, TestUser.SUBSUBSPACE_MEMBER, TestUser.SUBSUBSPACE_ADMIN],
        },
        settings: { privacy: { mode: 'PRIVATE' }, ...applications },
        subspace: {
          community: {
            admins: [TestUser.SUBSUBSPACE_ADMIN],
            members: [TestUser.SUBSUBSPACE_MEMBER, TestUser.SUBSUBSPACE_ADMIN],
          },
          settings: { privacy: { mode: 'PRIVATE' }, ...applications },
        },
      },
    },
  });
});

describe('Verify ROLESET_ENTRY_ROLE_ASSIGN privilege', () => {
  // Nobody adds a member to a top-level space directly (server#6623; the behavioural twin is the last case of this
  // file), so no row holds ASSIGN. Admins invite; a subspace admin invites into the parent as well.
  describe('DDT role privilege to assign member to space', () => {
    test.each`
      user                             | myPrivileges
      ${TestUser.GLOBAL_ADMIN}         | ${['APPLY', 'INVITE']}
      ${TestUser.GLOBAL_SUPPORT_ADMIN} | ${['APPLY', 'INVITE']}
      ${TestUser.SPACE_ADMIN}          | ${['APPLY', 'INVITE']}
      ${TestUser.NON_SPACE_MEMBER}     | ${['APPLY']}
      ${TestUser.SPACE_MEMBER}         | ${['APPLY']}
      ${TestUser.SUBSPACE_MEMBER}      | ${['APPLY']}
      ${TestUser.SUBSUBSPACE_ADMIN}    | ${['APPLY']}
      ${TestUser.SUBSUBSPACE_MEMBER}   | ${['APPLY']}
    `('User: "$user", should have privileges: "$myPrivileges" for space journey', async ({ user, myPrivileges }) => {
      expect(await entryPrivileges(baseScenario.space.id, user)).toEqual(myPrivileges);
    });

    // PHOENIX DEFECT (RS-32; seen 2026-12-08 on develop 78226a9): with "allow subspace admins to invite members" on,
    // the subspace admin still holds only APPLY on the parent — no INVITE. Same defect as the two skipped cases of
    // roleset/invitations/invitation-subspace-admin.it-spec.ts (there `invite(parent, …)` answers FORBIDDEN).
    test.skip.each`
      user                       | myPrivileges
      ${TestUser.SUBSPACE_ADMIN} | ${['APPLY', 'INVITE']}
    `('User: "$user", should have privileges: "$myPrivileges" for space journey', async ({ user, myPrivileges }) => {
      expect(await entryPrivileges(baseScenario.space.id, user)).toEqual(myPrivileges);
    });
  });

  // Below the top level a member of the parent is added directly: the admins of the subspace and of the spaces above
  // it hold ASSIGN. A sub-subspace admin invites into its parent (the subspace) but does not add there.
  describe('DDT role privilege to assign member to subspace', () => {
    test.each`
      user                             | myPrivileges
      ${TestUser.GLOBAL_ADMIN}         | ${['APPLY', 'ASSIGN', 'INVITE']}
      ${TestUser.GLOBAL_SUPPORT_ADMIN} | ${['APPLY', 'ASSIGN', 'INVITE']}
      ${TestUser.SPACE_ADMIN}          | ${['APPLY', 'ASSIGN', 'INVITE']}
      ${TestUser.SPACE_MEMBER}         | ${['APPLY']}
      ${TestUser.SUBSPACE_ADMIN}       | ${['APPLY', 'ASSIGN', 'INVITE']}
      ${TestUser.SUBSPACE_MEMBER}      | ${['APPLY']}
      ${TestUser.SUBSUBSPACE_MEMBER}   | ${['APPLY']}
    `('User: "$user", should have privileges: "$myPrivileges" for subspace journey', async ({ user, myPrivileges }) => {
      expect(await entryPrivileges(baseScenario.subspace.id, user)).toEqual(myPrivileges);
    });

    // PHOENIX DEFECT (RS-32; seen 2026-12-08 on develop 78226a9): as on the top-level space above — the
    // sub-subspace admin holds only APPLY on its parent although the parent lets its subspace admins invite.
    test.skip.each`
      user                          | myPrivileges
      ${TestUser.SUBSUBSPACE_ADMIN} | ${['APPLY', 'INVITE']}
    `('User: "$user", should have privileges: "$myPrivileges" for subspace journey', async ({ user, myPrivileges }) => {
      expect(await entryPrivileges(baseScenario.subspace.id, user)).toEqual(myPrivileges);
    });
  });

  // APPLY on a sub-subspace is offered to the members of its parent only (RS-68; workspace#017, server#6232): Platform
  // Support and a member of the top-level space alone are not offered it.
  describe('DDT role privilege to assign member to subsubspace', () => {
    test.each`
      user                             | myPrivileges
      ${TestUser.GLOBAL_ADMIN}         | ${['APPLY', 'ASSIGN', 'INVITE']}
      ${TestUser.GLOBAL_SUPPORT_ADMIN} | ${['ASSIGN', 'INVITE']}
      ${TestUser.SPACE_MEMBER}         | ${[]}
      ${TestUser.SUBSPACE_ADMIN}       | ${['APPLY', 'ASSIGN', 'INVITE']}
      ${TestUser.SUBSPACE_MEMBER}      | ${['APPLY']}
      ${TestUser.SUBSUBSPACE_ADMIN}    | ${['APPLY', 'ASSIGN', 'INVITE']}
      ${TestUser.SUBSUBSPACE_MEMBER}   | ${['APPLY']}
    `('User: "$user", should have privileges: "$myPrivileges" for subsubspace journey', async ({ user, myPrivileges }) => {
      expect(await entryPrivileges(baseScenario.subsubspace.id, user)).toEqual(myPrivileges);
    });
  });
});

describe('Direct user add to an L0 space is gone at Slice B', () => {
  // Phoenix: a top-level space admits members only by join / apply / invite; a direct grant is FORBIDDEN.
  test('the L0 space admin cannot add a user as MEMBER directly; the role set is unchanged', async () => {
    const userId = TestUserManager.users.nonSpaceMember.id;

    const res = await setRoles(baseScenario.space.id, userId, ['member'], TestUser.SPACE_ADMIN);

    expect(res.error?.errors[0].code).toBe(PhoenixErrorCode.FORBIDDEN);
    const members = await getRoleSetMembersList(baseScenario.space.id);
    expect(members.data?.lookup.roleSet.memberUsers.map(u => u.id)).not.toContain(userId);
  });
});
