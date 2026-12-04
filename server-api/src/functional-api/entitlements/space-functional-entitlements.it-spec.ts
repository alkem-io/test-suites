/**
 * Space creation against the account's free-space allowance (entitlements knowledge ENT-03, ENT-10, ENT-16).
 *
 * Phoenix: the legacy precondition (the VC Campaign feature role grants ACCOUNT_LICENSE_PLUS, ENT-01) is a PHOENIX GAP
 * — granting `feature-vc-campaign` leaves the account on its Base plan (see user-entitlements.it-spec.ts). The plus
 * plan is therefore assigned to a throwaway user's account directly (SQL, `assignPlan` is not mounted), and the
 * allowance rules are proven on top of it: 3 free spaces, the 4th refused with ENTITLEMENT.
 */
import { createSpace, PhoenixErrorCode, registerTestUser, UniqueIDGenerator, type TestUserAccount } from '@alkemio/tests-lib';
import { assignPlanByHarness, getLicensePlanByName } from '../license/license.params.request';
import { availableEntitlements, canCreate, getMyEntitlementsQuery } from './entitlements-request.params';

const uniqueId = UniqueIDGenerator.getID();
let user: TestUserAccount;

const allPrivileges = [
  'account-ai-assistant-tokens-month',
  'account-innovation-hub',
  'account-innovation-pack',
  'account-space-free',
  'account-virtual-contributor',
].sort();
const withoutCreateSpace = allPrivileges.filter(e => e !== 'account-space-free');

const createSpaceAsUser = (name: string) =>
  createSpace({ account: user.accountId, handle: name, displayName: name }, { session: user.session });

describe('Functional tests - Space', () => {
  describe('VC Campaign user space creation', () => {
    beforeAll(async () => {
      user = await registerTestUser({ prefix: 'ent-space' });
      const [plus] = await getLicensePlanByName('ACCOUNT_LICENSE_PLUS');
      await assignPlanByHarness(user.accountId, plus.id);
    });

    test.each`
      spaceName               | available
      ${`space1-${uniqueId}`} | ${allPrivileges}
      ${`space2-${uniqueId}`} | ${allPrivileges}
      ${`space3-${uniqueId}`} | ${allPrivileges}
    `('User: VC campaign has license $available to creates a space with name: $spaceName', async ({ spaceName, available }) => {
      const before = await getMyEntitlementsQuery({ session: user.session });

      const created = await createSpaceAsUser(spaceName);

      expect(availableEntitlements(before)).toEqual(available);
      expect(created.error).toBeUndefined();
    });

    // Depends on the three creations above.
    test('Create a space over the license limit', async () => {
      const before = await getMyEntitlementsQuery({ session: user.session });

      const created = await createSpaceAsUser(`space4-${uniqueId}`);

      expect(availableEntitlements(before)).toEqual(withoutCreateSpace);
      expect(before.data?.viewer.account?.entitlements?.find(e => e.name === 'account-space-free')).toMatchObject({ limit: 3, usage: 3 });
      expect(canCreate(before, 'space')).toMatchObject({ allowed: false, reason: 'ENTITLEMENT' });
      expect(created.error?.errors[0].code, 'the create is refused for the space entitlement limit').toBe(PhoenixErrorCode.ENTITLEMENT);
    });

    // PHOENIX GAP: spaces cannot be deleted (no deleteSpace mutation; only deletePreflight), so the freed slot cannot
    // be shown.
    test.skip('Create a space after third over the license limit was removed', () => {});
  });
});
