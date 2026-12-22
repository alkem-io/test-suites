import { PhoenixErrorCode, PlatformRole, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { platformUser } from '../../_support/platform-users';
import { rolesOn } from '../conversion/move.support';
import { createSubspace } from './subspace.request.params';
import { readSpaceNode, updateSpaceContext } from '../space/space.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

const uniqueId = UniqueIDGenerator.getID();
// Every test's subspace gets its own run-unique handle: they are deleted when the file ends (setupTests.ts), not after each case.
let seq = 0;
let subspaceHandle = '';

let subspaceName = '';
let subspaceId = '';

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'subspace-flows',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

beforeEach(async () => {
  subspaceName = `fl-ch-dname-${uniqueId}`;
  subspaceHandle = `fl-${uniqueId}-${++seq}`;
  const response = await createSubspace(subspaceName, subspaceHandle, baseScenario.space.id);
  expect(response.error).toBeUndefined();
  subspaceId = response.data?.createSpace.node.id ?? '';
});

describe('Flows subspace', () => {
  // JRN-13 (Product, 2026-11-20): "Whoever creates a Subspace becomes its member, lead and admin only if they are
  // already a member of the parent Space. Otherwise the Subspace starts with no roles."
  // Legacy skipped the case ("failing when run in parallel with other suites": it read the first subspace of a shared
  // space); here each subspace is the case's own.
  test('should not result unassigned users to a subspace', async () => {
    // The subspace of beforeEach was created by the platform admin, who made the parent and is a member of it.
    const creator = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).id;
    expect((await rolesOn(baseScenario.space.id)).get(creator)).toContain('member');

    // Exactly one person on the new subspace: its creator, as member, lead and admin.
    expect([...(await rolesOn(subspaceId))]).toEqual([[creator, ['admin', 'lead', 'member']]]);
  });

  test('a subspace created by somebody who is not a member of the parent starts with no roles', async () => {
    // Platform Content Full Access may create the subspace without being a member of the parent.
    const outsider = await platformUser('fl-jrn13-cfa', PlatformRole.CONTENT_FULL_ACCESS);
    expect((await rolesOn(baseScenario.space.id)).has(outsider.id)).toBe(false);

    const res = await createSubspace(`${subspaceName} outsider`, `${subspaceHandle}-o`, baseScenario.space.id, outsider.actor);

    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect([...(await rolesOn(res.data!.createSpace.node.id))]).toEqual([]);
  });

  test('should  modify subspace name to allready existing subspace name and/or textId', async () => {
    // Arrange: a second subspace, whose display name we copy.
    const second = await createSubspace(subspaceName + subspaceName, `${subspaceHandle}-b`, baseScenario.space.id);
    expect(second.error).toBeUndefined();
    const secondName = (await readSpaceNode(second.data!.createSpace.node.id))?.about.displayName ?? '';

    // Act (JRN-02): display names need not be unique.
    const responseUpdateSubspace = await updateSpaceContext(subspaceId, secondName, {
      why: 'test why update',
      who: 'test who update',
    });

    // Assert
    expect(responseUpdateSubspace.error).toBeUndefined();
    expect(responseUpdateSubspace.data?.updateSpace.about.displayName).toEqual(secondName);
  });

  test('should creating 2 subspaces with same name', async () => {
    // Act: same display name, another handle.
    const response = await createSubspace(subspaceName, `${subspaceHandle}-2`, baseScenario.space.id);

    // Assert
    expect(response.error).toBeUndefined();
    expect((await readSpaceNode(response.data!.createSpace.node.id))?.about.displayName).toEqual(subspaceName);
  });

  test('should throw error - creating 2 subspaces with different name and same nameId', async () => {
    // Act (JRN-02): a handle already used inside the top-level space is refused.
    const response = await createSubspace(subspaceName + subspaceName, subspaceHandle, baseScenario.space.id);

    // Assert: a taken handle has its own code since server-go#371 (alkem-io/server-go#303), so a client can
    // tell the user that the URL is the problem.
    expect(response.data).toBeUndefined();
    expect(response.error?.errors[0].code).toBe(PhoenixErrorCode.HANDLE_TAKEN);
  });
});
