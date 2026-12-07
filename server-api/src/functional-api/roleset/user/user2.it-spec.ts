import { execute, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { assignRoleToUser, RoleName } from '../roles-request.params';

/**
 * A user's roles across spaces (legacy `rolesUser`). Phoenix: `User.memberships { space roles }` lists every space
 * (top level and subspaces) the user holds roles in. Organizations cannot be created (PHOENIX GAP), so the
 * organization half of the first case is left out and the extended (multi-organization) scenario is skipped.
 */
const availableRoles = ['member', 'lead'];
let baseScenario: OrganizationWithSpaceModel;

const MEMBERSHIPS = `query UserMemberships($id: UUID!) {
  node(id: $id) { id ... on User { memberships { roles space { id handle depth } } } }
}`;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({ name: 'user2', space: { subspace: { subspace: {} } } });
  const userId = TestUserManager.users.nonSpaceMember.id;
  for (const space of [baseScenario.space, baseScenario.subspace, baseScenario.subsubspace]) {
    await assignRoleToUser(userId, space.id, RoleName.Member);
    await assignRoleToUser(userId, space.id, RoleName.Lead);
  }
});

describe('User roles', () => {
  test('user role - assignment to 1 Organization, Space, Subspace, Subsubspace', async () => {
    const res = await execute<
      { node: { memberships?: { roles: string[]; space: { id: string; handle: string; depth: number } }[] } | null },
      { id: string }
    >(MEMBERSHIPS, { id: TestUserManager.users.nonSpaceMember.id }, TestUser.NON_SPACE_MEMBER);
    expect(res.error).toBeUndefined();
    const memberships = res.data!.node!.memberships!;

    for (const space of [baseScenario.space, baseScenario.subspace, baseScenario.subsubspace]) {
      expect(memberships).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            space: expect.objectContaining({ id: space.id, handle: space.nameId }),
            roles: expect.arrayContaining(availableRoles),
          }),
        ])
      );
    }
  });

  describe('Extended scenario', () => {
    // PHOENIX GAP: the scenario builds a second organization and hosts spaces on it; organizations cannot be created.
    test.skip('user role - assignment to 2 Organizations, Spaces, Subspaces, Opportunities', () => {});
  });
});
