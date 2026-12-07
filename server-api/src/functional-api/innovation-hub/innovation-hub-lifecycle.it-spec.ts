/**
 * Innovation hubs: create and update (account knowledge ACC-05, ACC-10; entitlements ENT-15).
 *
 * Phoenix: packs and hubs are "catalogues" — `createCatalogue(input: { account, type: INNOVATION_HUB, blueprint,
 * subdomain, selection })` and `updateCatalogue(input)` (served since develop 78226a9). Every case works on a hub it
 * creates on the platform admin's account. Deleting a hub (`deleteCatalogue`) is not covered here yet.
 */
import {
  createInnovationHub,
  errorCode,
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateCatalogue,
  type TestUserAccount,
} from '@alkemio/tests-lib';

const uid = () => `hub${UniqueIDGenerator.getID()}`.toLowerCase();

let admin: TestUserAccount;
let plainUser: TestUserAccount;

const newHub = async () => {
  const displayName = uid();
  const res = await createInnovationHub(admin.accountId, { displayName, subdomain: displayName }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return { id: res.data!.createCatalogue.id, displayName };
};

const read = async (id: string) => (await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any;

describe('Innovation hub lifecycle', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
    plainUser = await registerTestUser({ prefix: 'hub-plain' });
  });

  // ACC-05, ACC-10: created on an account, it reads back with its host and starts listed.
  test('a platform admin creates a hub; it reads back with its name, its host and listed', async () => {
    const hub = await newHub();
    expect(await read(hub.id)).toMatchObject({
      __typename: 'InnovationHub',
      id: hub.id,
      about: { displayName: hub.displayName },
      host: { id: admin.id },
      hubListed: true,
    });
  });

  test('a taken subdomain is refused', async () => {
    const hub = await newHub();
    const second = await createInnovationHub(admin.accountId, { displayName: uid(), subdomain: hub.displayName }, TestUser.GLOBAL_ADMIN);
    expect(errorCode(second)).toBe(PhoenixErrorCode.CONFLICT);
  });

  // ENT-15: a new account has no allowance.
  test('a new user is refused on their own account', async () => {
    const name = uid();
    const res = await createInnovationHub(plainUser.accountId, { displayName: name, subdomain: name }, { session: plainUser.session });
    expect(res.error).toBeDefined();
    expect([PhoenixErrorCode.ENTITLEMENT, PhoenixErrorCode.FORBIDDEN]).toContain(errorCode(res));
  });

  test('the listing and the status filter can be updated', async () => {
    const hub = await newHub();
    const res = await updateCatalogue({ id: hub.id, listed: false, statusFilter: ['ACTIVE', 'DEMO'] } as any, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect((await read(hub.id)).hubListed).toBe(false);
  });

  test("a user cannot update somebody else's hub", async () => {
    const hub = await newHub();
    const res = await updateCatalogue({ id: hub.id, listed: false } as any, { session: plainUser.session });
    expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
    expect((await read(hub.id)).hubListed).toBe(true);
  });
});
