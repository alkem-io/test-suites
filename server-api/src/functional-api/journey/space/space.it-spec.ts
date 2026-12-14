import { TestUser, UniqueIDGenerator, PhoenixErrorCode, listSpaces, readHostedOnAccount, readSpace, unwrap } from '@alkemio/tests-lib';
import { TestScenarioFactory, TestScenarioNoPreCreationConfig } from '@alkemio/tests-lib/legacy/scenario';
import {
  createSpaceAndGetData,
  createSpaceBasicDataOrFail,
  spaceNodeOf,
  updateSpaceNameId,
} from './space.request.params';
import { newOrganization } from '../../roleset/_support/organizations';
import { deleteSpace } from '../../orphan-free-deletion/_support/space-delete';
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
/** A fresh organisation whose account carries the plus plan. */
const newHost = async () => {
  const organization = (await newOrganization()).id;
  const account = ((await readHostedOnAccount(organization, TestUser.GLOBAL_ADMIN)).data!.node as { account: { id: string } }).account.id;
  const [plus] = await getLicensePlanByName('ACCOUNT_LICENSE_PLUS');
  await assignPlanByHarness(account, plus.id);
  return { organization, account };
};

beforeAll(async () => {
  await TestScenarioFactory.createBaseScenarioEmpty(scenarioConfig);
  ({ organization: organizationId, account: accountId } = await newHost());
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
  // Was a PHOENIX GAP on 2026-12-08 (develop 78226a9: no `deleteSpace` in the schema). Re-checked 2026-12-14 on
  // develop 3f4861a: `deleteSpace(id)` is served (schema/spaces_move.graphql; FC-R1 preflight, FC-R2).
  test('should remove space', async () => {
    // Arrange: a fresh top-level space on an account of its own (the three spaces above use up the shared account's
    // allowance), so the account's list of spaces is exactly this one (the
    // platform-wide list is paged and the stack holds more spaces than a page).
    const host = await newHost();
    const spaceIdTwo = await createSpaceBasicDataOrFail(spaceName + 'd', spaceNameId + 'd', host.account);
    const listed = async () =>
      unwrap(await listSpaces(TestUser.GLOBAL_ADMIN, { account: host.account }), 'list spaces').spaces.edges.map(e => e.node.id);
    expect(await listed()).toEqual([spaceIdTwo]);

    // Act
    const deleted = await deleteSpace(spaceIdTwo);

    // Assert: the answer names the deleted space, `spaces` no longer lists it and it no longer reads. The space on
    // the other account is untouched.
    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
    expect(deleted.data?.deleteSpace.deletedId).toEqual(spaceIdTwo);
    expect(await listed()).toEqual([]);
    expect((await readSpace(spaceIdTwo, TestUser.GLOBAL_ADMIN)).data?.node).toBeNull();
    expect(spaceNodeOf(await readSpace(spaceId, TestUser.GLOBAL_ADMIN))?.id).toEqual(spaceId);
  });
});
