import { PhoenixErrorCode, UniqueIDGenerator } from '@alkemio/tests-lib';
import { createSubspace } from './subspace.request.params';
import { readSpaceNode, updateSpaceContext } from '../space/space.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

const uniqueId = UniqueIDGenerator.getID();
// PHOENIX GAP: spaces cannot be deleted, so every test's subspace gets its own run-unique handle.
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
  // ToDo - update test - failing when run in parallel with other suites
  // (Legacy skip kept. In Phoenix a subspace created by a non-member of the parent starts without roles, JRN-13.)
  test.skip('should not result unassigned users to a subspace', async () => {});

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

    // Assert: Phoenix answers a generic code, not legacy's "nameID is already taken" text.
    expect(response.data).toBeUndefined();
    expect([PhoenixErrorCode.CONFLICT, PhoenixErrorCode.VALIDATION]).toContain(response.error?.errors[0].code);
  });
});
