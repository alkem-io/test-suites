/**
 * Space creation against the account's free-space allowance (entitlements knowledge ENT-03, ENT-10, ENT-16).
 *
 * Phoenix: the plus plan is put on a throwaway user's account by the harness (`assignPlanByHarness`); that the feature
 * roles give the same plan (ENT-01) is proven in user-entitlements.it-spec.ts. The allowance rules are proven on top
 * of it: 3 free spaces, the 4th refused with ENTITLEMENT.
 */
import { createSpace, PhoenixErrorCode, registerTestUser, TestUser, UniqueIDGenerator, type TestUserAccount } from '@alkemio/tests-lib';
import { assignPlanByHarness, getLicensePlanByName } from '../license/license.params.request';
import { deleteSpace } from '../orphan-free-deletion/_support/space-delete';
import { availableEntitlements, canCreate, getMyEntitlementsQuery } from './entitlements-request.params';

const uniqueId = UniqueIDGenerator.getID();
let user: TestUserAccount;
const createdSpaces: string[] = [];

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
      createdSpaces.push(created.data!.createSpace.node.id);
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

    // Legacy: the platform admin deletes one of the three spaces, then the fourth creation goes through (the
    // allowance counts live spaces, ENT-10). Depends on the cases above.
    // Was a PHOENIX GAP on 2026-12-08 (develop 78226a9: no `deleteSpace` in the schema). Re-checked 2026-12-14 on
    // develop 3f4861a: `deleteSpace(id)` is served (schema/spaces_move.graphql; FC-R1 preflight, FC-R2).
    test('Create a space after third over the license limit was removed', async () => {
      const freeSpaces = (res: Awaited<ReturnType<typeof getMyEntitlementsQuery>>) =>
        res.data?.viewer.account?.entitlements?.find(e => e.name === 'account-space-free');
      expect(createdSpaces).toHaveLength(3);
      const before = await getMyEntitlementsQuery({ session: user.session });

      const deleted = await deleteSpace(createdSpaces[0], TestUser.GLOBAL_ADMIN);
      const after = await getMyEntitlementsQuery({ session: user.session });
      const created = await createSpaceAsUser(`space5-${uniqueId}`);

      expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
      expect(availableEntitlements(before)).toEqual(withoutCreateSpace);
      expect(freeSpaces(before)).toMatchObject({ limit: 3, usage: 3 });
      // The deleted space gives its slot back.
      expect(availableEntitlements(after)).toEqual(allPrivileges);
      expect(freeSpaces(after)).toMatchObject({ limit: 3, usage: 2 });
      expect(canCreate(after, 'space')).toMatchObject({ allowed: true });
      expect(created.error, JSON.stringify(created.error)).toBeUndefined();
      // The allowance is used up again.
      const full = await getMyEntitlementsQuery({ session: user.session });
      expect(freeSpaces(full)).toMatchObject({ limit: 3, usage: 3 });
      expect(availableEntitlements(full)).toEqual(withoutCreateSpace);
    });
  });
});
