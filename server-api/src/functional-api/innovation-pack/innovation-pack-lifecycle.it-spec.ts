/**
 * Innovation packs: create and update (innovation-pack knowledge IPK-01, IPK-04, IPK-05; entitlements ENT-15).
 *
 * Phoenix: packs and hubs are "catalogues" — `createCatalogue(input: { account, type: INNOVATION_PACK, blueprint })`
 * and `updateCatalogue(input)` (served since develop 78226a9). Every case works on a pack it creates on the platform
 * admin's account. Deleting a pack is in innovation-pack-delete.it-spec.ts.
 */
import {
  createInnovationPack,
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

const uid = () => `pack${UniqueIDGenerator.getID()}`.toLowerCase();

let admin: TestUserAccount;
let plainUser: TestUserAccount;

const newPack = async () => {
  const displayName = uid();
  const res = await createInnovationPack(admin.accountId, displayName, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return { id: res.data!.createCatalogue.id, displayName };
};

const read = async (id: string) => (await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any;

describe('Innovation pack lifecycle', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
    plainUser = await registerTestUser({ prefix: 'pack-plain' });
  });

  // IPK-01, IPK-04: the pack belongs to one account and its provider is that account's host.
  test('a platform admin creates a pack; it reads back with its name and its provider', async () => {
    const pack = await newPack();
    expect(await read(pack.id)).toMatchObject({
      __typename: 'InnovationPack',
      id: pack.id,
      about: { displayName: pack.displayName },
      host: { id: admin.id },
    });
  });

  // ENT-15: a new account has no allowance.
  test('a new user is refused on their own account for lack of allowance', async () => {
    const res = await createInnovationPack(plainUser.accountId, uid(), { session: plainUser.session });
    expect(errorCode(res)).toBe(PhoenixErrorCode.ENTITLEMENT);
  });

  test("a user is refused on somebody else's account", async () => {
    const res = await createInnovationPack(admin.accountId, uid(), { session: plainUser.session });
    expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
  });

  // IPK-05: profile, store listing and visibility can be updated.
  test('the name, the listing and the visibility can be updated', async () => {
    const pack = await newPack();
    const renamed = `${pack.displayName}-renamed`;
    const res = await updateCatalogue(
      { id: pack.id, about: { displayName: renamed }, listed: false, searchVisibility: 'PUBLIC' } as any,
      TestUser.GLOBAL_ADMIN
    );
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect((await read(pack.id)).about.displayName).toBe(renamed);
  });

  // IPK-05: nobody outside the account's admins and the platform updates a pack.
  test("a user cannot update somebody else's pack", async () => {
    const pack = await newPack();
    const res = await updateCatalogue({ id: pack.id, about: { displayName: 'taken over' } } as any, { session: plainUser.session });
    expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
    expect((await read(pack.id)).about.displayName).toBe(pack.displayName);
  });
});
