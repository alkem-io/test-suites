/**
 * The three Feature roles that open no administrative surface (027: F1, F2, F3; spec rows 11, 12, 14). What each
 * gives is observed here as the holder sees it.
 *
 *  - F1: Feature Beta Tester gives the holder's own account the trial licence (ACCOUNT_LICENSE_PLUS) while the role is
 *    held, and nothing else — in particular not the right to create an organisation, which is Feature Organization
 *    Creator's.
 *  - F2: Feature Virtual Assistant gives ACCESS_VIRTUAL_ASSISTANT on the platform; a user without the role lacks it.
 *  - F3: Feature VC Campaign gives the same trial licence and no privilege at all.
 *
 * Phoenix (seen 2026-12-08 on develop d455e66): a role's licence is the account plan the role sustains (the user
 * type's `account_plan_by_platform_role`: both roles → the plan named ACCOUNT_LICENSE_PLUS). The expected allowances
 * are read from that plan as the platform lists it (`plans(scope: ACCOUNT)`, by the admin persona) and compared with
 * what the holder's own account reports (`viewer.account.entitlements`), so neither side is copied from the other.
 * Holding any platform role also gives SELF_LEAVE — one may drop one's own role (signed FC-LEAVE-ANY-DECLARED-ROLE) —
 * which is why "no privilege" below reads "nothing but SELF_LEAVE".
 */
import { createOrganization, PlatformRole, readOwnAccountAllowance, readPlans, setPlatformRoles, UniqueIDGenerator, type GraphqlActor } from '@alkemio/tests-lib';
import { ADMIN, accessOf, expectNotAllowed, ok, rolesOf, subject } from './rules.support';

const TRIAL_PLAN = 'ACCOUNT_LICENSE_PLUS';
const ASSISTANT = 'ACCESS_VIRTUAL_ASSISTANT';
type Allowance = { name: string; limit: number | null };

const byName = (a: Allowance, b: Allowance) => a.name.localeCompare(b.name);
/** The allowances of the trial plan, as the platform's plan list states them. */
const trialAllowances = async (): Promise<Allowance[]> => {
  const plans = ok(await readPlans(ADMIN), 'plans').plans.filter(plan => plan.name === TRIAL_PLAN);
  expect(plans.map(plan => plan.scope)).toEqual(['ACCOUNT']);
  const allowances = plans[0].entitlements.map(({ name, limit }) => ({ name, limit: limit ?? null }));
  expect(allowances.length).toBeGreaterThan(0);
  return allowances.sort(byName);
};
/** The allowances of the caller's own account. */
const ownAllowances = async (actor: GraphqlActor): Promise<Allowance[]> =>
  (ok(await readOwnAccountAllowance(actor), 'own account').viewer.account?.entitlements ?? []).map(({ name, limit }) => ({ name, limit: limit ?? null })).sort(byName);
const added = (before: string[], after: string[]) => after.filter(privilege => !before.includes(privilege));
const newOrganizationBy = (actor: GraphqlActor) => {
  const name = `feat${UniqueIDGenerator.getID()}`.toLowerCase();
  return createOrganization({ displayName: name, handle: name }, actor);
};

describe('F1.beta-tester-entitlement', () => {
  test('positive: the holder’s account reports the trial entitlement after the grant, not after the revoke', async () => {
    const tester = await subject('f1-tester');
    const trial = await trialAllowances();
    const before = await ownAllowances(tester.actor);
    for (const allowance of trial) expect(before.map(a => a.name)).not.toContain(allowance.name);

    ok(await setPlatformRoles(tester.id, [PlatformRole.FEATURE_BETA_TESTER], ADMIN), 'grant');
    expect(await ownAllowances(tester.actor)).toEqual(trial);

    ok(await setPlatformRoles(tester.id, [], ADMIN), 'revoke');
    expect(await ownAllowances(tester.actor)).toEqual(before);
  });

  test('negative: the holder cannot create an organization', async () => {
    const tester = await subject('f1-no-org');
    ok(await setPlatformRoles(tester.id, [PlatformRole.FEATURE_BETA_TESTER], ADMIN), 'grant');

    expectNotAllowed(await newOrganizationBy(tester.actor));
    expect((await accessOf(tester.actor)).privileges).not.toContain('CREATE_ORGANIZATION');

    // Control: the role that does carry it lets the same person create one.
    ok(await setPlatformRoles(tester.id, [PlatformRole.FEATURE_BETA_TESTER, PlatformRole.FEATURE_ORGANIZATION_CREATOR], ADMIN), 'grant creator');
    expect((await newOrganizationBy(tester.actor)).error).toBeUndefined();
  });
});

describe('F2.virtual-assistant-access', () => {
  test('positive: the holder has ACCESS_VIRTUAL_ASSISTANT on the platform policy', async () => {
    const user = await subject('f2-assistant');
    const before = await accessOf(user.actor);

    ok(await setPlatformRoles(user.id, [PlatformRole.FEATURE_VIRTUAL_ASSISTANT], ADMIN), 'grant');
    const held = await accessOf(user.actor);
    expect(added(before.privileges, held.privileges)).toEqual([ASSISTANT, 'SELF_LEAVE']);

    ok(await setPlatformRoles(user.id, [], ADMIN), 'revoke');
    expect(await accessOf(user.actor)).toEqual(before);
  });

  test('negative: a registered user without the role does not', async () => {
    const user = await subject('f2-plain');
    const access = await accessOf(user.actor);
    expect(access.roles).toEqual([]);
    expect(access.privileges).not.toContain(ASSISTANT);

    // Nor does a holder of another Feature role; the control is the positive above (same read, the role given).
    ok(await setPlatformRoles(user.id, [PlatformRole.FEATURE_BETA_TESTER], ADMIN), 'grant another feature role');
    expect((await accessOf(user.actor)).privileges).not.toContain(ASSISTANT);
  });
});

describe('F3.vc-campaign-entitlement', () => {
  test('positive: the holder’s account reports the trial entitlement and myRoles lists the role', async () => {
    const campaigner = await subject('f3-campaign');
    const trial = await trialAllowances();
    const before = await ownAllowances(campaigner.actor);
    for (const allowance of trial) expect(before.map(a => a.name)).not.toContain(allowance.name);

    ok(await setPlatformRoles(campaigner.id, [PlatformRole.FEATURE_VC_CAMPAIGN], ADMIN), 'grant');
    expect(await ownAllowances(campaigner.actor)).toEqual(trial);
    expect(await rolesOf(campaigner.actor)).toEqual([PlatformRole.FEATURE_VC_CAMPAIGN]);

    ok(await setPlatformRoles(campaigner.id, [], ADMIN), 'revoke');
    expect(await ownAllowances(campaigner.actor)).toEqual(before);
  });

  test('negative: the role adds no privilege on the platform or the role-set policy', async () => {
    const campaigner = await subject('f3-nothing');
    const before = await accessOf(campaigner.actor);

    ok(await setPlatformRoles(campaigner.id, [PlatformRole.FEATURE_VC_CAMPAIGN], ADMIN), 'grant');
    expect(added(before.privileges, (await accessOf(campaigner.actor)).privileges)).toEqual(['SELF_LEAVE']);

    // Control: on the same person the same read does show what a role adds, when the role adds something.
    ok(await setPlatformRoles(campaigner.id, [PlatformRole.FEATURE_VIRTUAL_ASSISTANT], ADMIN), 'swap the role');
    expect(added(before.privileges, (await accessOf(campaigner.actor)).privileges)).toEqual([ASSISTANT, 'SELF_LEAVE']);
  });
});
