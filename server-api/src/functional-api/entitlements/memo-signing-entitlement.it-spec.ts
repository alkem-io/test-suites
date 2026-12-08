/**
 * Memo signing is gated by the space-flag-memo-signing entitlement (entitlements knowledge ENT-06, ENT-26, ENT-29;
 * server#6478).
 *
 * Phoenix: a space's entitlements are `space.entitlements` (a flag is on when present with a null or positive limit);
 * the SPACE_FEATURE_MEMO_SIGNING plan is given and taken by the harness. Legacy `prepareMemoSigning(memo)` is
 * `requestSignature(subject: <the memo document>)`: refused with ENTITLEMENT while the feature is off, and — one gate
 * later — with "Link a Cleverbase identity before signing this memo" once it is on (no harness persona has such an
 * identity, so nothing here reaches the trust gateway). The memos are memo posts created by the platform admin.
 */
import { errorCode, execute, TestUser } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import {
  assignLicensePlanToSpace,
  getLicensePlanByName,
  getSpaceLicenseSubscriptions,
  revokeLicensePlanFromSpace,
} from '@functional-api/license/license.params.request';
import { createDocumentPost } from '../callout/phoenix-posts.helpers';

const MEMO_SIGNING = 'space-flag-memo-signing';
let baseScenario: OrganizationWithSpaceModel;
let memoSigningPlanId = '';
const memo = { L0: '', L1: '' };
const IDENTITY_ERROR = /Link a Cleverbase identity before signing this memo/;

const requestSignature = (document: string, role: TestUser) =>
  execute<any, any>('mutation RequestSignature($subject: UUID!) { requestSignature(subject: $subject) { redirectUrl expiresAt } }' as any, { subject: document }, role);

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
      space: {
        community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER] },
        subspace: {},
      },
    });
    memo.L0 = (await createDocumentPost(baseScenario.space.id, 'memo to sign L0', 'richtext', TestUser.GLOBAL_ADMIN)).documentId;
    memo.L1 = (await createDocumentPost(baseScenario.subspace.id, 'memo to sign L1', 'richtext', TestUser.GLOBAL_ADMIN)).documentId;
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

  // ENT-06: "While it is closed, preparing a memo for signing is refused." The entitlement gate runs before the
  // identity gate: no identity message leaks. (The control is the case two below: same call, feature on, other refusal.)
  test.each`
    role                     | level
    ${TestUser.SPACE_ADMIN}  | ${'L0'}
    ${TestUser.SPACE_MEMBER} | ${'L0'}
    ${TestUser.SPACE_ADMIN}  | ${'L1'}
  `('prepareMemoSigning is refused on the ENTITLEMENT while it is off ($role, $level memo)', async ({ role, level }) => {
    const res = await requestSignature(memo[level as 'L0'], role);

    expect(res.data).toBeUndefined();
    expect(errorCode(res)).toBe('ENTITLEMENT');
    expect(res.error?.errors[0].message).not.toMatch(IDENTITY_ERROR);
  });

  test('granting the memo-signing plan to the L0 space enables it there and on the subspace', async () => {
    await assignLicensePlanToSpace(baseScenario.space.id, memoSigningPlanId);
    expect(await memoSigningEnabled(baseScenario.space.id)).toBe(true);
    expect(await memoSigningEnabled(baseScenario.subspace.id)).toBe(true);
  });

  // Depends on the case above (the plan is on). ENT-29: the subspace memo passes the same gate as the top-level one.
  test.each`
    role                    | level
    ${TestUser.SPACE_ADMIN} | ${'L0'}
    ${TestUser.SPACE_ADMIN} | ${'L1'}
  `('with the entitlement on, the refusal moves to the identity gate ($role, $level memo)', async ({ role, level }) => {
    const res = await requestSignature(memo[level as 'L0'], role);

    expect(res.data).toBeUndefined();
    expect(errorCode(res)).not.toBe('ENTITLEMENT');
    expect(res.error?.errors[0].message).toMatch(IDENTITY_ERROR);
  });

  test('revoking the plan closes the gate again', async () => {
    await revokeLicensePlanFromSpace(baseScenario.space.id, memoSigningPlanId);
    expect(await memoSigningEnabled(baseScenario.space.id)).toBe(false);
    expect(await memoSigningEnabled(baseScenario.subspace.id)).toBe(false);
    expect(errorCode(await requestSignature(memo.L0, TestUser.SPACE_ADMIN))).toBe('ENTITLEMENT');
  });
});
