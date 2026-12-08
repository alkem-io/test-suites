import { TestUser, UniqueIDGenerator, PhoenixErrorCode, readHostedOnAccount, readSpace } from '@alkemio/tests-lib';
import { TestScenarioFactory, TestScenarioNoPreCreationConfig } from '@alkemio/tests-lib/legacy/scenario';
import {
  createSpaceAndGetData,
  createSpaceBasicDataOrFail,
  spaceNodeOf,
  updateSpaceNameId,
} from './space.request.params';
import { newOrganization } from '../../roleset/_support/organizations';
import { assignPlanByHarness, getLicensePlanByName } from '../../license/license.params.request';

const uniqueId = UniqueIDGenerator.getID();

// As legacy: the spaces are hosted on the account of a freshly created organisation. The account gets the plus plan
// (3 free spaces, ENT-16) from the harness; the platform admin creates the spaces on it.
let accountId = '';
let organizationId = '';
let spaceId = '';
const spaceName = 'space-nam' + uniqueId;
const spaceNameId = 'space-namei' + uniqueId;

const scenarioConfig: TestScenarioNoPreCreationConfig = {
  name: 'space',
};
beforeAll(async () => {
  await TestScenarioFactory.createBaseScenarioEmpty(scenarioConfig);
  organizationId = (await newOrganization()).id;
  accountId = ((await readHostedOnAccount(organizationId, TestUser.GLOBAL_ADMIN)).data!.node as { account: { id: string } }).account.id;
  const [plus] = await getLicensePlanByName('ACCOUNT_LICENSE_PLUS');
  await assignPlanByHarness(accountId, plus.id);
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
    expect(space?.host?.id).toEqual(organizationId);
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

  // Legacy: delete a fresh space, then `spaces` no longer lists it.
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): a space cannot be deleted — the schema has no deleteSpace
  // mutation (phoenix/internal/adapter/graphql/schema/space_writes.graphql); only the `deletePreflight` read is
  // served (FC-R1). Nothing to call, so there is no body.
  test.skip('should remove space', () => {
    expect.fail('not written: needs a space deletion');
  });
});
