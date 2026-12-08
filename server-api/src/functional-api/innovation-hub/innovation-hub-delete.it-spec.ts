/**
 * Innovation hubs: deletion (account knowledge ACC-04, ACC-05).
 *
 * The rule: a hub is the platform-curated offering. Platform Content Full Access manages any hub; a registered user
 * without a role, Platform Support (on a hub that no organisation owns) and the Resource Admin cannot delete one.
 * A deleted hub frees its subdomain.
 *
 * Phoenix: `deleteCatalogue(id)` (served since develop 78226a9). Every refusal is checked twice: the answer is
 * FORBIDDEN and the hub is still there. Every case works on a hub it creates on the platform admin's account.
 */
import {
  createInnovationHub,
  deleteCatalogue,
  errorCode,
  PhoenixErrorCode,
  PlatformRole,
  readCatalogueView,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { plainUser, platformUser } from '../_support/platform-users';

const uid = () => `hubdel${UniqueIDGenerator.getID()}`.toLowerCase();

let admin: TestUserAccount;

const newHub = async (subdomain = uid()) => {
  const res = await createInnovationHub(admin.accountId, { displayName: subdomain, subdomain }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return { id: res.data!.createCatalogue.id, subdomain };
};

const read = async (id: string) => (await readCatalogueView(id, TestUser.GLOBAL_ADMIN)).data!.node as any;

describe('Innovation hub - delete', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
  });

  test.each([
    ['no platform role', []],
    ['Platform Support', [PlatformRole.SUPPORT]],
    ['Platform Resource Admin', [PlatformRole.RESOURCE_ADMIN]],
    ['Platform Users Admin', [PlatformRole.USERS_ADMIN]],
  ])('a user with %s is refused and the hub stays', async (_label, roles) => {
    const hub = await newHub();
    const user = roles.length ? await platformUser('hubdel-role', ...roles) : await plainUser('hubdel-plain');

    expect(errorCode(await deleteCatalogue(hub.id, user.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await read(hub.id)).toMatchObject({ id: hub.id, subdomain: hub.subdomain });
  });

  test('an anonymous request is refused and the hub stays', async () => {
    const hub = await newHub();
    expect((await deleteCatalogue(hub.id, 'anonymous')).error).toBeDefined();
    expect(await read(hub.id)).not.toBeNull();
  });

  // ACC-05: content-full-access manages hubs on any account.
  test('Platform Content Full Access deletes a hub', async () => {
    const hub = await newHub();
    const contentAdmin = await platformUser('hubdel-cfa', PlatformRole.CONTENT_FULL_ACCESS);

    const res = await deleteCatalogue(hub.id, contentAdmin.actor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.deleteCatalogue.deletedId).toBe(hub.id);
    expect(await read(hub.id)).toBeNull();
  });

  test('a deleted hub cannot be deleted again', async () => {
    const hub = await newHub();
    expect((await deleteCatalogue(hub.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    expect(errorCode(await deleteCatalogue(hub.id, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.NOT_FOUND);
  });

  test('a subdomain is taken while its hub exists and free again once the hub is deleted', async () => {
    const hub = await newHub();
    const clash = await createInnovationHub(admin.accountId, { displayName: uid(), subdomain: hub.subdomain }, TestUser.GLOBAL_ADMIN);
    expect(clash.error).toBeDefined();

    expect((await deleteCatalogue(hub.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();

    const reused = await newHub(hub.subdomain);
    expect(reused.id).not.toBe(hub.id);
    expect((await read(reused.id)).subdomain).toBe(hub.subdomain);
  });
});
