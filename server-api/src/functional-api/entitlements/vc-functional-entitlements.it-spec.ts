/**
 * Virtual contributor creation against the account's allowance (entitlements knowledge ENT-01, ENT-03, ENT-10).
 *
 * Phoenix: the VC Campaign feature role puts the user's account on the plus plan, which allows three virtual
 * contributors. Each creation is counted; the fourth is refused with ENTITLEMENT and creates nothing.
 */
import { createAgent, errorCode, PhoenixErrorCode, PlatformRole, UniqueIDGenerator } from '@alkemio/tests-lib';
import { platformUser, type Person } from '../_support/platform-users';
import { canCreate, getMyEntitlementsQuery } from './entitlements-request.params';

const VC = 'account-virtual-contributor';
const uid = () => `entvc${UniqueIDGenerator.getID()}`.toLowerCase();

describe('Virtual contributor creation and the account allowance', () => {
  let user: Person;
  const allowance = async () => {
    const res = await getMyEntitlementsQuery(user.actor);
    return { counted: res.data!.viewer.account!.entitlements!.find(e => e.name === VC)!, verdict: canCreate(res, 'vc')! };
  };

  beforeAll(async () => {
    user = await platformUser('ent-vc', PlatformRole.FEATURE_VC_CAMPAIGN);
  });

  test('the VC Campaign role allows three virtual contributors, none used yet', async () => {
    const { counted, verdict } = await allowance();
    expect(counted).toMatchObject({ limit: 3, usage: 0 });
    expect(verdict).toMatchObject({ allowed: true });
  });

  // Each row depends on the ones before it: the count goes 0 → 3.
  test.each([1, 2, 3])('virtual contributor %i of 3 is created and counted', async n => {
    const created = await createAgent(user.accountId, { displayName: uid() }, user.actor);
    expect(created.error, JSON.stringify(created.error)).toBeUndefined();

    const { counted, verdict } = await allowance();
    expect(counted).toMatchObject({ limit: 3, usage: n });
    expect(verdict.allowed).toBe(n < 3);
  });

  // Depends on the three creations above.
  test('a fourth is refused for the allowance and is not counted', async () => {
    const before = await allowance();
    expect(before.verdict).toMatchObject({ allowed: false, reason: 'ENTITLEMENT' });

    expect(errorCode(await createAgent(user.accountId, { displayName: uid() }, user.actor))).toBe(PhoenixErrorCode.ENTITLEMENT);
    expect((await allowance()).counted).toMatchObject({ limit: 3, usage: 3 });
  });

  test('a user without the role has no allowance and is refused', async () => {
    const plain = await platformUser('ent-vc-none');
    const res = await getMyEntitlementsQuery(plain.actor);
    expect(canCreate(res, 'vc')).toMatchObject({ allowed: false, reason: 'ENTITLEMENT' });
    expect(errorCode(await createAgent(plain.accountId, { displayName: uid() }, plain.actor))).toBe(PhoenixErrorCode.ENTITLEMENT);
  });
});
