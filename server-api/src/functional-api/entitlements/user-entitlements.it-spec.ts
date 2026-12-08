/**
 * A user's account licence (entitlements knowledge ENT-15, ENT-43, ENT-01).
 *
 * Phoenix: the licence is `viewer.account { entitlements planAssignments canCreate }`. Every case runs on a throwaway
 * user (personas are never mutated).
 */
import { createAgent, createInnovationPack, createSpace, registerTestUser, setPlatformRoles, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { availableEntitlements, canCreate, getMyEntitlementsQuery } from './entitlements-request.params';

const uid = () => `ent${UniqueIDGenerator.getID()}`.toLowerCase();
const ALL_ALLOWANCES = [
  'account-ai-assistant-tokens-month',
  'account-innovation-hub',
  'account-innovation-pack',
  'account-space-free',
  'account-virtual-contributor',
];

/**
 * Legacy "… licenses assigned and created Space, VC and Innovation Pack": a user with the feature role creates one
 * space, one virtual contributor (its knowledge is that space) and one innovation pack on their own account; the
 * licence then counts one of each against the plus plan's limits (ENT-16: 3 spaces, 3 virtual contributors, 3 packs,
 * 1 hub, 10,000,000 AI tokens a month), and every allowance is still available (ENT-10: use below the limit).
 */
const createsOneOfEach = async (role: string, prefix: string) => {
  const user = await registerTestUser({ prefix });
  const self = { session: user.session };
  expect((await setPlatformRoles(user.id, [role], TestUser.GLOBAL_ADMIN)).error).toBeUndefined();

  const name = uid();
  const space = await createSpace({ account: user.accountId, handle: name, displayName: name }, self);
  expect(space.error, JSON.stringify(space.error)).toBeUndefined();
  const vc = await createAgent(user.accountId, { displayName: uid(), knowledgeSource: 'space', knowledge: space.data!.createSpace.node.id }, self);
  expect(vc.error, JSON.stringify(vc.error)).toBeUndefined();
  const pack = await createInnovationPack(user.accountId, uid(), self);
  expect(pack.error, JSON.stringify(pack.error)).toBeUndefined();

  const res = await getMyEntitlementsQuery(self);
  expect(res.error).toBeUndefined();
  const entitlement = (name: string) => res.data?.viewer.account?.entitlements?.find(e => e.name === name);
  expect(entitlement('account-space-free')).toMatchObject({ limit: 3, usage: 1 });
  expect(entitlement('account-virtual-contributor')).toMatchObject({ limit: 3, usage: 1 });
  expect(entitlement('account-innovation-pack')).toMatchObject({ limit: 3, usage: 1 });
  expect(entitlement('account-innovation-hub')).toMatchObject({ limit: 1, usage: 0 });
  expect(entitlement('account-ai-assistant-tokens-month')?.limit).toBe(10_000_000);
  expect(availableEntitlements(res)).toEqual(ALL_ALLOWANCES);
  expect(res.data?.viewer.account?.planAssignments.map(p => p.plan.name)).toContain('ACCOUNT_LICENSE_PLUS');
  for (const kind of ['space', 'pack', 'vc']) expect(canCreate(res, kind), kind).toMatchObject({ allowed: true });
};

describe('Get User Account Authorization and License privileges ', () => {
  // ENT-15: a new account starts with every allowance at 0 and only its baseline plan, so it can create nothing.
  test('No licenses assigned', async () => {
    const user = await registerTestUser({ prefix: 'ent-none' });

    const res = await getMyEntitlementsQuery({ session: user.session });
    const account = res.data?.viewer.account;

    expect(res.error).toBeUndefined();
    expect(availableEntitlements(res)).toEqual([]);
    expect(account?.planAssignments.map(p => p.plan.name)).toEqual(['Base account']);
    for (const kind of ['space', 'pack', 'vc']) {
      expect(canCreate(res, kind), kind).toMatchObject({ allowed: false, reason: 'ENTITLEMENT' });
    }
    // ENT-39: an account admin can never create an innovation hub (homepage) — refused on the privilege.
    expect(canCreate(res, 'homepage')).toMatchObject({ allowed: false, reason: 'PRIVILEGE' });
  });

  // ENT-01: the VC Campaign feature role gives the account the plus plan (served since phoenix develop 78226a9).
  test('VC campaign licenses assigned', async () => {
    const user = await registerTestUser({ prefix: 'ent-vcc' });
    await setPlatformRoles(user.id, ['feature-vc-campaign'], TestUser.GLOBAL_ADMIN);
    const res = await getMyEntitlementsQuery({ session: user.session });
    expect(res.data?.viewer.account?.planAssignments.map(p => p.plan.name)).toContain('ACCOUNT_LICENSE_PLUS');
  });

  describe('VC campaign Licenses cleanup', () => {
    test('User with VC campaign licenses assigned and created Space, VC and Innovation Pack', async () => {
      await createsOneOfEach('feature-vc-campaign', 'ent-vcc-use');
    });
  });

  // ENT-01: the Beta Tester feature role gives the account the plus plan (served since phoenix develop 78226a9).
  test('Beta tester licenses assigned', async () => {
    const user = await registerTestUser({ prefix: 'ent-beta' });
    await setPlatformRoles(user.id, ['feature-beta-tester'], TestUser.GLOBAL_ADMIN);
    const res = await getMyEntitlementsQuery({ session: user.session });
    expect(res.data?.viewer.account?.planAssignments.map(p => p.plan.name)).toContain('ACCOUNT_LICENSE_PLUS');
  });

  describe('BetaTested Licenses cleanup', () => {
    test('User with Beta tester licenses assigned and created Space, VC and Innovation Pack', async () => {
      await createsOneOfEach('feature-beta-tester', 'ent-beta-use');
    });
  });
});
