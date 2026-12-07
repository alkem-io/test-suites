import { createSubspace, subspacesOf } from './subspace.request.params';
import { readSpaceNode, updateSpaceContext } from '../space/space.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

let subsubspaceName = '';
let subsubspaceNameId = '';
let subspaceName = '';
let subspaceId = '';
let uniqueTextId = '';

let baseScenario: OrganizationWithSpaceModel;

// PHOENIX GAP: organizations cannot be created (legacy created one here, unused by the cases) and spaces cannot be
// deleted (legacy afterEach), so each case works on fresh run-unique handles.
const scenarioConfig: TestScenarioConfig = {
  name: 'subspace-data-access',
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
  uniqueTextId = Math.random().toString(36).slice(-6).replace(/[^a-z0-9]/g, 'x');
  subspaceName = `testSubspace ${uniqueTextId}`;
  subsubspaceName = `subsubspaceName ${uniqueTextId}`;
  subsubspaceNameId = `opp${uniqueTextId}`;
  const response = await createSubspace(subspaceName, `sub${uniqueTextId}`, baseScenario.space.id);
  expect(response.error).toBeUndefined();
  subspaceId = response.data?.createSpace.node.id ?? '';
});

const purposeOf = (space: Awaited<ReturnType<typeof readSpaceNode>>) =>
  (space as { aboutFacets?: { facets: { namespace: string; name: string; value: unknown }[] } } | undefined)?.aboutFacets?.facets.find(
    f => f.namespace === 'core' && f.name === 'purpose'
  )?.value;

describe('Query Subspace data', () => {
  test('should query community through subspace', async () => {
    // Act
    const space = await readSpaceNode(subspaceId);

    // Assert
    expect(space?.about.displayName).toEqual(subspaceName);
  });

  test('should query subsubspace through subspace', async () => {
    // Act
    const created = await createSubspace(subsubspaceName, subsubspaceNameId, subspaceId);
    expect(created.error).toBeUndefined();
    const subsubspaceId = created.data!.createSpace.node.id;

    // Query the sub-subspace through its parent (Phoenix: spaces(filter: { parent }), see subspacesOf)
    const children = await subspacesOf(subspaceId);

    // Assert
    expect(children).toHaveLength(1);
    expect(children[0].about.displayName).toEqual(subsubspaceName);
    expect(children[0].handle).toEqual(subsubspaceNameId);
    expect(children[0].id).toEqual(subsubspaceId);
    expect(children[0].depth).toBe(2);
  });

  test('should create subsubspace and query the data', async () => {
    // Act
    const created = await createSubspace(subsubspaceName, subsubspaceNameId, subspaceId);
    expect(created.error).toBeUndefined();
    const createdNode = created.data!.createSpace.node as NonNullable<Awaited<ReturnType<typeof readSpaceNode>>>;

    // Query Subsubspace data
    const read = await readSpaceNode(createdNode.id);

    // Assert (JRN-10): the create answer is what the platform stores.
    expect(createdNode.about).toEqual(read?.about);
    expect(createdNode.id).toEqual(read?.id);
    expect(createdNode.handle).toEqual(read?.handle);
    expect(createdNode.parent?.id).toEqual(subspaceId);
    expect(read?.parent?.id).toEqual(subspaceId);
    expect(await subspacesOf(createdNode.id)).toEqual([]);
  });

  test('should update a subspace', async () => {
    // Arrange
    const about = {
      why: 'test vision update',
      who: 'test who update',
    };
    const response = await updateSpaceContext(subspaceId, subspaceName + 'change', about);

    // Act
    const read = await readSpaceNode(subspaceId);

    // Assert (JRN-26): the About change reads back; why/who are the `core.purpose` facet in Phoenix.
    expect(response.error).toBeUndefined();
    expect(response.data?.updateSpace.about.displayName).toEqual(subspaceName + 'change');
    expect(read?.about.displayName).toEqual(subspaceName + 'change');
    expect(purposeOf(read)).toEqual(about);
  });
});
