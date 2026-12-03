import { PhoenixErrorCode, setRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { getRoleSetMembersList } from '../roleset.request.params';

/**
 * Who may admit members to a space (roleset knowledge RS-03 and the entry-role rules).
 *
 * PHOENIX GAP (the three privilege matrices): the legacy role-set privileges (ROLESET_ENTRY_ROLE_ASSIGN / _APPLY /
 * _INVITE, GRANT, ACCESS_VIRTUAL_CONTRIBUTOR, …) read through `roleSet.authorization.myPrivileges` have no Phoenix
 * counterpart — Phoenix exposes `space.can { privileges join apply invite manageMembers }` with its own privilege
 * vocabulary, and the role-set object itself is gone (the space is the role set). The matrices' titles are kept; the
 * one behavioural rule (no direct add on L0) runs below.
 */
let baseScenario: OrganizationWithSpaceModel;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'access-user-authorizations',
    space: { community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN] }, subspace: { subspace: {} } },
  });
});

describe('Verify ROLESET_ENTRY_ROLE_ASSIGN privilege', () => {
  describe('DDT role privilege to assign member to space', () => {
    test.skip('User: "$user", should have privileges: "$myPrivileges" for space journey', () => {});
  });
  describe('DDT role privilege to assign member to subspace', () => {
    test.skip('User: "$user", should have privileges: "$myPrivileges" for subspace journey', () => {});
  });
  describe('DDT role privilege to assign member to subsubspace', () => {
    test.skip('User: "$user", should have privileges: "$myPrivileges" for subsubspace journey', () => {});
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
