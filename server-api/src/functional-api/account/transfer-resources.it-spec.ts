/**
 * Moving a resource to another account (account knowledge ACC-11, ACC-12, ACC-13; innovation-pack IPK-04, IPK-07).
 *
 * Phoenix: one `transfer(id, account)` for a top-level space, a virtual contributor, a pack and a hub (served since
 * develop 78226a9). Every case creates its resource on the platform admin's account and moves it to a throwaway
 * user's account.
 */
import {
  createAgent,
  createInnovationHub,
  createInnovationPack,
  createSpace,
  errorCode,
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  TestUser,
  TestUserManager,
  transfer,
  UniqueIDGenerator,
  type TestUserAccount,
} from '@alkemio/tests-lib';

const uid = () => `tr${UniqueIDGenerator.getID()}`.toLowerCase();

let admin: TestUserAccount;
let receiver: TestUserAccount;

const read = async (id: string) => (await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any;

const newSpace = async (parent?: string) => {
  const name = uid();
  const res = await createSpace(parent ? { parent, displayName: name } : { account: admin.accountId, handle: name, displayName: name }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createSpace.node.id;
};

describe('Transfer a resource to another account', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
    receiver = await registerTestUser({ prefix: 'transfer-receiver' });
  });

  // IPK-04, IPK-07, ACC-12: the pack's provider follows the pack to the new account.
  test('a pack moves to the other account and its provider becomes that account\'s host', async () => {
    const pack = (await createInnovationPack(admin.accountId, uid(), TestUser.GLOBAL_ADMIN)).data!.createCatalogue.id;
    expect((await read(pack)).host.id).toBe(admin.id);

    const res = await transfer(pack, receiver.accountId, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.transfer).toMatchObject({ __typename: 'InnovationPack', id: pack });
    expect((await read(pack)).host.id).toBe(receiver.id);
  });

  test('a hub moves to the other account and its host becomes that account\'s host', async () => {
    const name = uid();
    const hub = (await createInnovationHub(admin.accountId, { displayName: name, subdomain: name }, TestUser.GLOBAL_ADMIN)).data!.createCatalogue.id;

    const res = await transfer(hub, receiver.accountId, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect((await read(hub)).host.id).toBe(receiver.id);
  });

  test('a virtual contributor moves to the other account', async () => {
    const agent = (await createAgent(admin.accountId, { displayName: uid() }, TestUser.GLOBAL_ADMIN)).data!.createAgent.node.id;
    const res = await transfer(agent, receiver.accountId, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.transfer).toMatchObject({ __typename: 'Agent', id: agent });
  });

  test('a top-level space moves to the other account', async () => {
    const space = await newSpace();
    const res = await transfer(space, receiver.accountId, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.transfer).toMatchObject({ __typename: 'Space', id: space });
  });

  // ACC-13: only a top-level space changes account; a subspace follows its top-level space.
  test('a subspace cannot be moved to another account', async () => {
    const subspace = await newSpace(await newSpace());
    expect(errorCode(await transfer(subspace, receiver.accountId, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
  });

  // ACC-11: the person must be allowed to offer on the current account and to accept on the target.
  test('a user cannot pull a resource from somebody else\'s account into their own', async () => {
    const pack = (await createInnovationPack(admin.accountId, uid(), TestUser.GLOBAL_ADMIN)).data!.createCatalogue.id;
    const res = await transfer(pack, receiver.accountId, { session: receiver.session });
    expect(res.error).toBeDefined();
    expect((await read(pack)).host.id).toBe(admin.id);
  });

  // ACC-11: the receiving account's owner cannot hand a received resource on to an account they do not manage.
  test('the receiver cannot move a received space to an account they do not manage', async () => {
    const space = await newSpace();
    expect((await transfer(space, receiver.accountId, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    expect(errorCode(await transfer(space, admin.accountId, { session: receiver.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
  });

  test('an unknown target account is refused', async () => {
    const space = await newSpace();
    expect(errorCode(await transfer(space, '00000000-0000-4000-8000-000000000000', TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.NOT_FOUND);
  });
});
