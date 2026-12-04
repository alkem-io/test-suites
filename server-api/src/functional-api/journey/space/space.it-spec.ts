import { TestUser, UniqueIDGenerator, PhoenixErrorCode, readSpace } from '@alkemio/tests-lib';
import { TestScenarioFactory, TestScenarioNoPreCreationConfig } from '@alkemio/tests-lib/legacy/scenario';
import {
  accountOf,
  createSpaceAndGetData,
  createSpaceBasicDataOrFail,
  spaceNodeOf,
  updateSpaceNameId,
} from './space.request.params';

const uniqueId = UniqueIDGenerator.getID();

// PHOENIX GAP: organizations cannot be created, so the spaces are hosted on the admin persona's own account
// (legacy: a freshly created organization's account).
let accountId = '';
let spaceId = '';
const spaceName = 'space-nam' + uniqueId;
const spaceNameId = 'space-namei' + uniqueId;

const scenarioConfig: TestScenarioNoPreCreationConfig = {
  name: 'space',
};
beforeAll(async () => {
  await TestScenarioFactory.createBaseScenarioEmpty(scenarioConfig);
  accountId = await accountOf(TestUser.GLOBAL_ADMIN);
});

describe('Space entity', () => {
  beforeAll(async () => {
    spaceId = await createSpaceBasicDataOrFail(spaceName, spaceNameId, accountId);
  });

  test('should create space', async () => {
    // Act
    const spaceData = await createSpaceAndGetData(spaceName + 'a', spaceNameId + 'a', accountId);
    const space = spaceNodeOf(spaceData);

    // Assert (JRN-07, JRN-10): the created space reads back with its name and handle, at the top level.
    expect(spaceData.error).toBeUndefined();
    expect(space?.about.displayName).toEqual(spaceName + 'a');
    expect(space?.handle).toEqual(spaceNameId + 'a');
    expect(space?.depth).toBe(0);
  });

  test('should update space nameId', async () => {
    // Act (JRN-03): the space's own admin (the creator) renames its URL handle.
    const response = await updateSpaceNameId(spaceId, spaceNameId + 'b');

    // Assert
    expect(response.error).toBeUndefined();
    expect(response.data?.updateSpace.handle).toEqual(spaceNameId + 'b');
    const read = spaceNodeOf(await readSpace(spaceId, TestUser.GLOBAL_ADMIN));
    expect(read?.handle).toEqual(spaceNameId + 'b');
  });

  test('should not update space nameId', async () => {
    // Arrange
    await createSpaceBasicDataOrFail(spaceName + 'c', spaceNameId + 'c', accountId);

    // Act (JRN-02/03): a handle already taken by another top-level space is refused.
    const responseUpdate = await updateSpaceNameId(spaceId, spaceNameId + 'c');

    // Assert: Phoenix answers a generic code, not legacy's message text.
    expect(responseUpdate.data).toBeUndefined();
    expect([PhoenixErrorCode.CONFLICT, PhoenixErrorCode.VALIDATION]).toContain(
      responseUpdate.error?.errors[0].code
    );
    const read = spaceNodeOf(await readSpace(spaceId, TestUser.GLOBAL_ADMIN));
    expect(read?.handle).not.toEqual(spaceNameId + 'c');
  });

  // PHOENIX GAP: spaces cannot be deleted — the schema has no deleteSpace mutation (only the `deletePreflight`
  // read, FC-R1; phoenix/internal/adapter/graphql/schema/admin.graphql).
  test.skip('should remove space', async () => {
    // Legacy: delete a fresh space, then `spaces` no longer lists it.
  });
});
