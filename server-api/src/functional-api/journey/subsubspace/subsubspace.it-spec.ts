import { PhoenixErrorCode, UniqueIDGenerator } from '@alkemio/tests-lib';
import { readSpaceNode, updateSpaceContext } from '../space/space.request.params';
import { createSubspace, createSubspaceOrFail, subspaceVariablesData } from '../subspace/subspace.request.params';
import { OrganizationWithSpaceModel, TestScenarioConfig, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';

const uniqueId = UniqueIDGenerator.getID();
// PHOENIX GAP: spaces cannot be deleted, so each case gets its own run-unique handle (legacy deleted in afterEach).
let seq = 0;

let subsubspaceName = '';
let subsubspaceNameId = '';
let subsubspaceId = '';

beforeEach(async () => {
  subsubspaceName = `subsubspaceName ${uniqueId}`;
  subsubspaceNameId = `op${uniqueId}-${++seq}`;
});

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'subsubspace',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    subspace: {
      subspace: {},
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

describe('Opportunities', () => {
  test('should create subsubspace and query the data', async () => {
    // Act
    subsubspaceId = await createSubspaceOrFail(subsubspaceName, subsubspaceNameId, baseScenario.subspace.id);

    // Query Subsubspace data
    const queried = await readSpaceNode(subsubspaceId);

    // Assert the content we submitted round-tripped: compare against the exact input createSubspace sent.
    const expected = subspaceVariablesData(subsubspaceName, subsubspaceNameId, baseScenario.subspace.id);
    expect(queried?.id).toEqual(subsubspaceId);
    expect(queried?.handle).toEqual(subsubspaceNameId);
    expect(queried?.depth).toBe(2);
    expect({
      displayName: queried?.about?.displayName,
      tagline: queried?.about?.tagline,
      description: queried?.about?.description,
    }).toEqual({
      displayName: expected.displayName,
      tagline: expected.tagline,
      description: expected.description,
    });
    // Legacy also sent why/who and references at creation; Phoenix's create blueprint carries the profile only
    // (why/who are the `core.purpose` facet, written by updateSpace — covered by the update case).
  });

  test('should update subsubspace and query the data', async () => {
    // Arrange
    subsubspaceId = await createSubspaceOrFail(subsubspaceName, subsubspaceNameId, baseScenario.subspace.id);

    // Act
    const response = await updateSpaceContext(subsubspaceId, `${subsubspaceName} updated`, {
      why: 'Updated Why',
      who: 'Updated Who',
    });

    // Query Subsubspace data
    const read = await readSpaceNode(subsubspaceId);

    // Assert: the update answer is what a read returns.
    expect(response.error).toBeUndefined();
    expect(response.data?.updateSpace.about).toEqual(read?.about);
    expect(read?.about.displayName).toEqual(`${subsubspaceName} updated`);
  });

  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): a space cannot be deleted — the schema has no deleteSpace
  // mutation (only the `deletePreflight` read, FC-R1). Legacy: delete the sub-subspace; reading it answers nothing.
  test.skip('should remove subsubspace and query the data', async () => {
    expect.fail('no mutation deletes a space on Phoenix; write the case when one exists');
  });

  test('should throw an error for creating subsubspace with same name/NameId on different subspaces', async () => {
    // Arrange
    const additionalSubspaceId = await createSubspaceOrFail(
      `${subsubspaceName}ch`,
      `${uniqueId}ch`,
      baseScenario.space.id
    );
    subsubspaceId = await createSubspaceOrFail(subsubspaceName, `${subsubspaceNameId}new`, baseScenario.subspace.id);

    // Act
    const response = await createSubspace(subsubspaceName, `${subsubspaceNameId}new`, additionalSubspaceId);

    // Assert — CHANGED (FC-U3, signed): Phoenix keeps handles unique per ACTUAL PARENT ("canonical coarse
    // entity_type/actual-parent uniqueness"), not across the whole top-level space (legacy JRN-02). The same handle
    // under another subspace is accepted; its URL differs by the parent segment.
    expect(response.error).toBeUndefined();
    const node = response.data!.createSpace.node;
    const first = await readSpaceNode(subsubspaceId);
    expect('handle' in node && node.handle).toEqual(`${subsubspaceNameId}new`);
    expect('url' in node && node.url).not.toEqual(first?.url);
  });
});

describe('DDT should not create opportunities with same nameID within the same subspace', () => {
  // Arrange (Phoenix: a duplicate handle answers an error code instead of legacy's message text)
  test.each`
    subsubspaceDisplayName | subsubspaceNameIdD | expected
    ${'opp name a'}        | ${'opp-nameid-a'}  | ${'nameID":"opp-nameid-a'}
    ${'opp name b'}        | ${'opp-nameid-a'}  | ${'Unable to create entity: the provided nameID is already taken: opp-nameid-a'}
  `(
    'should expect: "$expected" for subsubspace creation with name: "$subsubspaceDisplayName" and nameID: "$subsubspaceNameIdD"',
    async ({ subsubspaceDisplayName, subsubspaceNameIdD, expected }) => {
      // Act
      const response = await createSubspace(subsubspaceDisplayName, subsubspaceNameIdD, baseScenario.subspace.id);

      // Assert
      if (String(expected).startsWith('nameID')) {
        expect(response.error).toBeUndefined();
        const node = response.data?.createSpace.node;
        expect(node && 'handle' in node ? node.handle : undefined).toEqual(subsubspaceNameIdD);
      } else {
        expect(response.data).toBeUndefined();
        expect([PhoenixErrorCode.CONFLICT, PhoenixErrorCode.VALIDATION]).toContain(response.error?.errors[0].code);
      }
    }
  );
});
