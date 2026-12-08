/**
 * Space visibility: active, demo, inactive, archived (journey knowledge JRN-28).
 *
 * Phoenix: `setSpaceStatus(id, event)` with the events the client sends (demo, archive, restore, deactivate,
 * activate); the value reads back as `Space.status` (served since develop 78226a9). The visibility belongs to the
 * top-level space. Every case works on a space it creates on the platform admin's account.
 */
import {
  createSpace,
  errorCode,
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  setSpaceStatus,
  SpaceStatusEvent,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';

const uid = () => `st${UniqueIDGenerator.getID()}`.toLowerCase();

let adminAccount: string;

const newSpace = async (parent?: string) => {
  const name = uid();
  const res = await createSpace(parent ? { parent, displayName: name } : { account: adminAccount, handle: name, displayName: name }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createSpace.node.id;
};

const statusOf = async (id: string) => ((await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any).status;

describe('Space status', () => {
  let spaceId: string;

  beforeAll(async () => {
    adminAccount = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId;
    spaceId = await newSpace();
  });

  test('a new space is active', async () => {
    expect(await statusOf(spaceId)).toBe('ACTIVE');
  });

  // JRN-28: one space walks every state; the rows run in order.
  test.each`
    event                          | status
    ${SpaceStatusEvent.Demo}       | ${'DEMO'}
    ${SpaceStatusEvent.Archive}    | ${'ARCHIVED'}
    ${SpaceStatusEvent.Restore}    | ${'ACTIVE'}
    ${SpaceStatusEvent.Deactivate} | ${'INACTIVE'}
    ${SpaceStatusEvent.Activate}   | ${'ACTIVE'}
  `('event "$event" sets the status to $status', async ({ event, status }) => {
    const res = await setSpaceStatus(spaceId, event, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.setSpaceStatus).toEqual({ id: spaceId, status });
    expect(await statusOf(spaceId)).toBe(status);
  });

  test('an unknown event is refused and the status stays', async () => {
    expect(errorCode(await setSpaceStatus(spaceId, 'bogus', TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect(await statusOf(spaceId)).toBe('ACTIVE');
  });

  // JRN-28: the visibility belongs to the top-level space.
  test('a subspace has no status of its own: the change is refused', async () => {
    const subspace = await newSpace(spaceId);
    expect(errorCode(await setSpaceStatus(subspace, SpaceStatusEvent.Archive, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
  });

  // JRN-28: only the platform changes it.
  test('a registered user without a platform role is refused and the status stays', async () => {
    const user = await registerTestUser({ prefix: 'status-plain' });
    expect(errorCode(await setSpaceStatus(spaceId, SpaceStatusEvent.Archive, { session: user.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await statusOf(spaceId)).toBe('ACTIVE');
  });
});
