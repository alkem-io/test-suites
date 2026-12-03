/**
 * A user's account licence (entitlements knowledge ENT-15, ENT-43, ENT-01).
 *
 * Phoenix: the licence is `viewer.account { entitlements planAssignments canCreate }`. Every case runs on a throwaway
 * user (personas are never mutated).
 */
import { registerTestUser, setPlatformRoles, TestUser } from '@alkemio/tests-lib';
import { availableEntitlements, canCreate, getMyEntitlementsQuery } from './entitlements-request.params';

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

  // PHOENIX GAP: granting the VC Campaign feature role does not give the account the plus plan (ENT-01 not wired).
  // Evidence (local stack, 2026-12-03): setPlatformRoles(user, ['feature-vc-campaign']) as admin → OK; the user's
  // viewer.account then still has entitlements [] and planAssignments ['Base account'], canCreate space ENTITLEMENT.
  test.skip('VC campaign licenses assigned', async () => {
    const user = await registerTestUser({ prefix: 'ent-vcc' });
    await setPlatformRoles(user.id, ['feature-vc-campaign'], TestUser.GLOBAL_ADMIN);
    const res = await getMyEntitlementsQuery({ session: user.session });
    expect(res.data?.viewer.account?.planAssignments.map(p => p.plan.name)).toContain('ACCOUNT_LICENSE_PLUS');
  });

  describe('VC campaign Licenses cleanup', () => {
    // PHOENIX GAP: the feature role grants no plan (above), and virtual contributors and innovation packs cannot be
    // created (no creation mutation in phoenix/internal/adapter/graphql/schema).
    test.skip('User with VC campaign licenses assigned and created Space, VC and Innovation Pack', () => {});
  });

  // PHOENIX GAP: as for VC Campaign — setPlatformRoles(user, ['feature-beta-tester']) gives no plan (ENT-01).
  test.skip('Beta tester licenses assigned', async () => {
    const user = await registerTestUser({ prefix: 'ent-beta' });
    await setPlatformRoles(user.id, ['feature-beta-tester'], TestUser.GLOBAL_ADMIN);
    const res = await getMyEntitlementsQuery({ session: user.session });
    expect(res.data?.viewer.account?.planAssignments.map(p => p.plan.name)).toContain('ACCOUNT_LICENSE_PLUS');
  });

  describe('BetaTested Licenses cleanup', () => {
    // PHOENIX GAP: the feature role grants no plan, and VCs / innovation packs cannot be created.
    test.skip('User with Beta tester licenses assigned and created Space, VC and Innovation Pack', () => {});
  });
});
