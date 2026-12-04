/**
 * Memo signing is gated by the space-flag-memo-signing entitlement (entitlements knowledge ENT-06, ENT-26, ENT-29;
 * server#6478).
 *
 * Phoenix: a space's entitlements are `space.entitlements` (a flag is on when present with a null or positive limit);
 * the SPACE_FEATURE_MEMO_SIGNING plan is given and taken by SQL (`assignPlan` is not mounted).
 * PHOENIX GAP: there is no memo-signing mutation (no prepareMemoSigning in phoenix/internal/adapter/graphql/schema),
 * so the refusal cases cannot run.
 */
import { TestUser } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import {
  assignLicensePlanToSpace,
  getLicensePlanByName,
  getSpaceLicenseSubscriptions,
  revokeLicensePlanFromSpace,
} from '@functional-api/license/license.params.request';

const MEMO_SIGNING = 'space-flag-memo-signing';
let baseScenario: OrganizationWithSpaceModel;
let memoSigningPlanId = '';

/** Whether the space's licence switches memo signing on. */
const memoSigningEnabled = async (spaceId: string): Promise<boolean> => {
  const res = await getSpaceLicenseSubscriptions(spaceId, TestUser.GLOBAL_ADMIN);
  expect(res.error).toBeUndefined();
  const entitlement = res.data?.node?.entitlements?.find(e => e.name === MEMO_SIGNING);
  return !!entitlement && (entitlement.limit === null || entitlement.limit > 0);
};

describe('Memo signing — SPACE_FLAG_MEMO_SIGNING entitlement (server#6478)', () => {
  beforeAll(async () => {
    baseScenario = await TestScenarioFactory.createBaseScenario({
      name: 'memo-signing-entitlement',
      space: { subspace: {} },
    });
    const [plan] = await getLicensePlanByName('SPACE_FEATURE_MEMO_SIGNING');
    memoSigningPlanId = plan.id;
  });

  afterAll(async () => {
    if (memoSigningPlanId && baseScenario?.space?.id) await revokeLicensePlanFromSpace(baseScenario.space.id, memoSigningPlanId);
  });

  test('a new space and its subspace carry the entitlement, disabled', async () => {
    expect(await memoSigningEnabled(baseScenario.space.id)).toBe(false);
    expect(await memoSigningEnabled(baseScenario.subspace.id)).toBe(false);
  });

  // PHOENIX GAP: no memo-signing mutation (prepareMemoSigning) to be refused.
  test.skip('prepareMemoSigning is refused on the ENTITLEMENT while it is off ($role, $memo memo)', () => {});

  test('granting the memo-signing plan to the L0 space enables it there and on the subspace', async () => {
    await assignLicensePlanToSpace(baseScenario.space.id, memoSigningPlanId);
    expect(await memoSigningEnabled(baseScenario.space.id)).toBe(true);
    expect(await memoSigningEnabled(baseScenario.subspace.id)).toBe(true);
  });

  // PHOENIX GAP: no memo-signing mutation, so there is no identity gate to reach.
  test.skip('with the entitlement on, the refusal moves to the identity gate ($role, $memo memo)', () => {});

  test('revoking the plan closes the gate again', async () => {
    await revokeLicensePlanFromSpace(baseScenario.space.id, memoSigningPlanId);
    expect(await memoSigningEnabled(baseScenario.space.id)).toBe(false);
    expect(await memoSigningEnabled(baseScenario.subspace.id)).toBe(false);
  });
});
