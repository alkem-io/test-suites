import { createSubspaceOrFail } from '../subspace/subspace.request.params';
import { SpaceRole, TestUser, TestUserManager, UniqueIDGenerator, readRolesOf, setRoles } from '@alkemio/tests-lib';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * Phoenix: a subspace's community is the space itself; roles are set with `setRoles(space, actor, roles)` (the exact
 * role set; `member` is the entry role and a sub-subspace admits only members of its parent, JRN-13). Legacy
 * asserted the SPACE_ADMIN credential returned by assignRoleToUser; here the roles are read back with `members`.
 */
const uniqueId = UniqueIDGenerator.getID();
// Each case creates its sub-subspace under a run-unique handle: they are deleted when the file ends (setupTests.ts), not after each case.
let seq = 0;

const subsubspaceName = `op-dname${uniqueId}`;
let subsubspaceId = '';

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'subsubspace-authorization',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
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
    subspace: {
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [
          TestUser.SUBSPACE_MEMBER,
          TestUser.SUBSPACE_ADMIN,
          TestUser.SUBSUBSPACE_MEMBER,
          TestUser.SUBSUBSPACE_ADMIN,
        ],
      },
      subspace: {},
    },
  },
};

const makeAdmin = (space: string, userId: string, actor: TestUser = TestUser.GLOBAL_ADMIN) =>
  setRoles(space, userId, [SpaceRole.MEMBER, SpaceRole.ADMIN], actor);

const rolesOf = (space: string, userId: string) => readRolesOf(space, userId, TestUser.GLOBAL_ADMIN);

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

beforeEach(async () => {
  subsubspaceId = await createSubspaceOrFail(subsubspaceName, `op-nameid${uniqueId}-${++seq}`, baseScenario.subspace.id);
});

describe('Subsubspace Admin', () => {
  test('should create subsubspace admin', async () => {
    // Act
    const res = await makeAdmin(subsubspaceId, TestUserManager.users.subspaceMember.id);

    // Assert
    expect(res.error).toBeUndefined();
    expect(await rolesOf(subsubspaceId, TestUserManager.users.subspaceMember.id)).toEqual(
      expect.arrayContaining([SpaceRole.ADMIN])
    );
  });

  test('should add same user as admin of 2 opportunities', async () => {
    // Arrange
    const subsubspaceIdTwo = await createSubspaceOrFail(
      `oppdname-${uniqueId}`,
      `oppnameid-${uniqueId}-${++seq}`,
      baseScenario.subspace.id
    );

    // Act
    const resOne = await makeAdmin(subsubspaceId, TestUserManager.users.subspaceMember.id);
    const resTwo = await makeAdmin(subsubspaceIdTwo, TestUserManager.users.subspaceMember.id);

    // Assert
    expect(resOne.error).toBeUndefined();
    expect(resTwo.error).toBeUndefined();
    expect(await rolesOf(subsubspaceId, TestUserManager.users.subspaceMember.id)).toContain(SpaceRole.ADMIN);
    expect(await rolesOf(subsubspaceIdTwo, TestUserManager.users.subspaceMember.id)).toContain(SpaceRole.ADMIN);
  });

  test('should be able one subsubspace admin to remove another admin from subsubspace', async () => {
    // Arrange
    expect((await makeAdmin(subsubspaceId, TestUserManager.users.subspaceMember.id)).error).toBeUndefined();
    expect((await makeAdmin(subsubspaceId, TestUserManager.users.subsubspaceMember.id)).error).toBeUndefined();

    // Act: the first admin takes the admin role from the second.
    const res = await setRoles(
      subsubspaceId,
      TestUserManager.users.subsubspaceMember.id,
      [SpaceRole.MEMBER],
      TestUser.SUBSPACE_MEMBER
    );

    // Assert
    expect(res.error).toBeUndefined();
    expect(await rolesOf(subsubspaceId, TestUserManager.users.subsubspaceMember.id)).not.toContain(SpaceRole.ADMIN);
  });

  test('should remove the only admin of an subsubspace', async () => {
    // Arrange
    expect((await makeAdmin(subsubspaceId, TestUserManager.users.subspaceMember.id)).error).toBeUndefined();

    // Act: the only (explicit) admin drops their own admin role.
    const res = await setRoles(
      subsubspaceId,
      TestUserManager.users.subspaceMember.id,
      [SpaceRole.MEMBER],
      TestUser.SUBSPACE_MEMBER
    );

    // Assert
    expect(res.error).toBeUndefined();
    expect(await rolesOf(subsubspaceId, TestUserManager.users.subspaceMember.id)).not.toContain(SpaceRole.ADMIN);
  });
});
