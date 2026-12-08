/**
 * Giving a top-level space the plus plan switches on the plus tier and multi-user whiteboards; taking it away returns
 * the space to the free set at once (entitlements knowledge ENT-05, ENT-21).
 *
 * Phoenix: a space's licence is `space.entitlements` / `space.planAssignments`; the plan is given and taken by SQL
 * (`plan_assignment`) because `assignPlan` / `revokePlan` are not mounted in core.
 *
 * Observed: `space.planAssignments` reads [] even while the plan rows are applied (the entitlements change), so the
 * case asserts the licence through `space.entitlements` only.
 */
import { createSpace, TestUser, TestUserManager, UniqueIDGenerator, unwrap } from '@alkemio/tests-lib';
import {
  assignLicensePlanToSpace,
  getLicensePlanByName,
  getSpaceLicenseSubscriptions,
  revokeLicensePlanFromSpace,
} from '../license/license.params.request';

const uniqueId = UniqueIDGenerator.getID();
let spaceId = '';

const entitlementNames = async (id: string) =>
  ((await getSpaceLicenseSubscriptions(id, TestUser.GLOBAL_ADMIN)).data?.node?.entitlements ?? [])
    .filter(e => e.limit === null || e.limit > 0)
    .map(e => e.name)
    .sort();

describe('Functional tests - licenses updates', () => {
  describe('Space licenses', () => {
    test('Add License Plus to space', async () => {
      await TestUserManager.ensure();
      const [plus] = await getLicensePlanByName('SPACE_LICENSE_PLUS');
      const handle = `space-name-${uniqueId}`;
      const created = unwrap(
        await createSpace({ account: TestUserManager.users.globalAdmin.accountId, handle, displayName: handle }, TestUser.GLOBAL_ADMIN),
        'createSpace'
      );
      spaceId = created.createSpace.node.id;
      const before = await entitlementNames(spaceId);

      await assignLicensePlanToSpace(spaceId, plus.id);
      const afterPlus = await entitlementNames(spaceId);

      await revokeLicensePlanFromSpace(spaceId, plus.id);
      const afterRevoke = await entitlementNames(spaceId);

      // ENT-21: a new top-level space has the free plan, virtual contributor access and save-as-template.
      expect(before).toEqual(['space-flag-save-as-template', 'space-flag-virtual-contributor-access', 'space-free']);
      expect(before).not.toContain('space-plus');
      expect(afterPlus).toEqual(expect.arrayContaining(['space-plus', 'space-flag-whiteboard-multi-user', 'space-flag-save-as-template']));
      expect(afterRevoke).not.toContain('space-plus');
      expect(afterRevoke).not.toContain('space-flag-whiteboard-multi-user');
      expect(afterRevoke).toEqual(before);
    });
  });
});
