/**
 * Plans: the catalogue and giving or taking a plan (entitlements knowledge ENT-14, ENT-18, ENT-19).
 *
 * Phoenix: `plans(scope)`, `upsertPlan`, `deletePlan`, `assignPlan`, `revokePlan` (the writes are served since
 * develop 78226a9); a space's plans read as `Space.planAssignments`. Every case works on a plan and a space it
 * creates, and removes its plan afterwards.
 */
import {
  assignPlan,
  createSpace,
  deletePlan,
  errorCode,
  PhoenixErrorCode,
  PlatformRole,
  readAdminNode,
  readPlans,
  registerTestUser,
  revokePlan,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  upsertPlan,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { platformUser } from '../_support/platform-users';
import { newSpace } from '../journey/conversion/move.support';
import { getSpaceData, spaceNodeOf } from '../journey/space/space.request.params';
import { getSpaceLicenseSubscriptions } from '../license/license.params.request';

const uid = () => `plan${UniqueIDGenerator.getID()}`.toLowerCase();
const created: string[] = [];
const given: string[] = [];

let admin: TestUserAccount;
let plainUser: TestUserAccount;
let spaceId: string;

const newPlan = async (scope: 'SPACE' | 'ACCOUNT' = 'SPACE', enabled = true) => {
  const res = await upsertPlan({ name: uid(), scope: scope as any, tier: 'qa', sortOrder: 99, enabled }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  created.push(res.data!.upsertPlan.id);
  return res.data!.upsertPlan;
};

const assignmentsOf = async (space: string): Promise<{ id: string; plan: { id: string } }[]> =>
  ((await readAdminNode(space, TestUser.GLOBAL_ADMIN)).data!.node as any).planAssignments ?? [];

const give = async (plan: string, target: string) => {
  const res = await assignPlan({ plan, target }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  given.push(res.data!.assignPlan.id);
  return res.data!.assignPlan;
};

describe('Plans', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
    plainUser = await registerTestUser({ prefix: 'plans-plain' });
    const name = uid();
    const space = await createSpace({ account: admin.accountId, handle: name, displayName: name }, TestUser.GLOBAL_ADMIN);
    expect(space.error, JSON.stringify(space.error)).toBeUndefined();
    spaceId = space.data!.createSpace.node.id;
  });

  afterAll(async () => {
    for (const id of given) await revokePlan(id, TestUser.GLOBAL_ADMIN);
    for (const id of created) await deletePlan(id, TestUser.GLOBAL_ADMIN);
  });

  describe('catalogue', () => {
    test('a new plan is listed under its scope only', async () => {
      const plan = await newPlan('SPACE');
      const spacePlans = (await readPlans(TestUser.GLOBAL_ADMIN, 'SPACE' as any)).data!.plans.map(p => p.id);
      const accountPlans = (await readPlans(TestUser.GLOBAL_ADMIN, 'ACCOUNT' as any)).data!.plans.map(p => p.id);
      expect(spacePlans).toContain(plan.id);
      expect(accountPlans).not.toContain(plan.id);
    });

    test('a plan can be renamed and disabled', async () => {
      const plan = await newPlan();
      const renamed = `${plan.name}-renamed`;
      const res = await upsertPlan({ id: plan.id, name: renamed, scope: plan.scope, enabled: false }, TestUser.GLOBAL_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      const listed = (await readPlans(TestUser.GLOBAL_ADMIN, 'SPACE' as any)).data!.plans.find(p => p.id === plan.id);
      expect(listed).toMatchObject({ name: renamed, enabled: false });
    });

    test('a plan that nothing holds can be deleted', async () => {
      const plan = await newPlan();
      const res = await deletePlan(plan.id, TestUser.GLOBAL_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect((await readPlans(TestUser.GLOBAL_ADMIN, 'SPACE' as any)).data!.plans.map(p => p.id)).not.toContain(plan.id);
    });

    test('a registered user without a platform role cannot create, change or delete a plan', async () => {
      const plan = await newPlan();
      const actor = { session: plainUser.session };
      expect(errorCode(await upsertPlan({ name: uid(), scope: 'SPACE' as any }, actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(errorCode(await upsertPlan({ id: plan.id, name: 'taken over', scope: plan.scope }, actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect((await deletePlan(plan.id, actor)).error).toBeDefined();
      const listed = (await readPlans(TestUser.GLOBAL_ADMIN, 'SPACE' as any)).data!.plans.find(p => p.id === plan.id);
      expect(listed?.name).toBe(plan.name);
    });
  });

  describe('giving and taking a plan', () => {
    // ENT-14: a given plan can be taken away once.
    test('a space plan is given to a space and taken away again', async () => {
      const plan = await newPlan('SPACE');
      const assignment = await give(plan.id, spaceId);
      expect(assignment.plan.id).toBe(plan.id);

      const taken = await revokePlan(assignment.id, TestUser.GLOBAL_ADMIN);
      expect(taken.error, JSON.stringify(taken.error)).toBeUndefined();
      expect(errorCode(await revokePlan(assignment.id, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.NOT_FOUND);
      // Nothing holds the plan any more, so it can be deleted.
      expect((await deletePlan(plan.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    });

    // PRODUCT RULING P15 (confirmed 2026-12-14): a License Manager assigns a plan "on any space. It sees the name and
    // licence, not the content." Not chosen: "only spaces it can read".
    // PHOENIX DEFECT against the ruling (seen 2026-12-08 on develop d455e66): on a space the License Manager cannot
    // read, the assignment is answered NOT_FOUND; on a public space it works (platform-roles A12 runs there).
    // Issue: alkem-io/server-go#177 (filed 2026-12-14).
    test.skip('a License Manager gives a plan to a private space it is no member of, and takes it away again', async () => {
      const manager = await platformUser('plans-lm', PlatformRole.LICENSE_MANAGER);
      const closed = await newSpace({ account: admin.accountId });
      // The space is private and the License Manager is no member: it holds no READ on it.
      const seen = spaceNodeOf(await getSpaceData(closed.id, manager.actor));
      expect(seen?.can.privileges ?? []).not.toContain('READ');
      const plan = await newPlan('SPACE');

      const res = await assignPlan({ plan: plan.id, target: closed.id }, manager.actor);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(res.data!.assignPlan.plan.id).toBe(plan.id);
      const taken = await revokePlan(res.data!.assignPlan.id, manager.actor);
      if (taken.error) given.push(res.data!.assignPlan.id);
      expect(taken.error, JSON.stringify(taken.error)).toBeUndefined();
    });

    // ENT-19: the plans held can be seen. Passes on the new server since develop 470be13 (2026-12-14); on 78226a9
    // `Space.planAssignments` read [] after assignPlan.
    test('the space lists the plan it holds, and no longer after it is taken away', async () => {
      const plan = await newPlan('SPACE');
      const assignment = await give(plan.id, spaceId);
      expect((await assignmentsOf(spaceId)).map(a => a.id)).toContain(assignment.id);
      expect((await revokePlan(assignment.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect((await assignmentsOf(spaceId)).map(a => a.id)).not.toContain(assignment.id);
    });

    // ENT-18: a plan is accepted only on its own kind.
    test('a space plan is refused on an account, and an account plan on a space', async () => {
      const spacePlan = await newPlan('SPACE');
      const accountPlan = await newPlan('ACCOUNT');
      expect(errorCode(await assignPlan({ plan: spacePlan.id, target: plainUser.accountId }, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
      expect(errorCode(await assignPlan({ plan: accountPlan.id, target: spaceId }, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    });

    test('an account plan is given to an account', async () => {
      const plan = await newPlan('ACCOUNT');
      const assignment = await give(plan.id, plainUser.accountId);
      expect(assignment.plan.id).toBe(plan.id);
      expect((await revokePlan(assignment.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    });

    test('a plan that a space holds cannot be deleted', async () => {
      const plan = await newPlan('SPACE');
      await give(plan.id, spaceId);
      expect((await deletePlan(plan.id, TestUser.GLOBAL_ADMIN)).error).toBeDefined();
      expect((await readPlans(TestUser.GLOBAL_ADMIN, 'SPACE' as any)).data!.plans.map(p => p.id)).toContain(plan.id);
    });

    test('a registered user without a platform role cannot give or take a plan', async () => {
      const plan = await newPlan('SPACE');
      const actor = { session: plainUser.session };
      expect((await assignPlan({ plan: plan.id, target: spaceId }, actor)).error).toBeDefined();
      const assignment = await give(plan.id, spaceId);
      expect((await revokePlan(assignment.id, actor)).error).toBeDefined();
      // Still there: the admin can take it away exactly once.
      expect((await revokePlan(assignment.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    });

    // The two cases below read what a plan GIVES on a space of their own: a space entitlement is a flag, on when it
    // is listed with a null or positive limit (`Space.entitlements`). FC-L1 (signed 2026-10-20): only the assignments
    // of ENABLED plans count, and "duplicate/overlapping grants do not add capacity twice".
    const FLAG = 'space-flag-memo-signing';
    const flagPlan = async (enabled: boolean) => {
      const input = { name: uid(), scope: 'SPACE' as any, tier: 'qa', sortOrder: 99, enabled, entitlements: [{ entitlement: FLAG, quantity: null }] };
      const res = await upsertPlan(input, TestUser.GLOBAL_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      created.push(res.data!.upsertPlan.id);
      return { ...input, id: res.data!.upsertPlan.id };
    };
    const flagsOf = async (space: string): Promise<{ name: string; limit: number | null }[]> => {
      const res = await getSpaceLicenseSubscriptions(space, TestUser.GLOBAL_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      return (res.data!.node!.entitlements ?? []).filter(e => e.name === FLAG).map(e => ({ name: e.name, limit: e.limit }));
    };
    const flagOn = async (space: string) => (await flagsOf(space)).some(e => e.limit === null || e.limit > 0);

    // Product decision 2026-12-14 (page entry N4): "The new behaviour is accepted" — a disabled plan can be given to
    // a Space; "it gives nothing". (Before: the QA lead had judged on 2026-12-07 that it must be refused, and this
    // case was skipped as a defect.) No knowledge rule covers it; the nearest, ENT-14, needs a line for it.
    // State transition on the plan's switch: disabled → held but gives nothing; enabled → the same assignment gives.
    test('a disabled plan can be given and gives nothing until it is enabled', async () => {
      const target = await newSpace({ account: admin.accountId });
      const plan = await flagPlan(false);
      expect(await flagOn(target.id)).toBe(false);

      const res = await assignPlan({ plan: plan.id, target: target.id }, TestUser.GLOBAL_ADMIN);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      given.push(res.data!.assignPlan.id);
      // A new space already holds the plans given to every space; this plan is held once beside them.
      expect((await assignmentsOf(target.id)).filter(a => a.plan.id === plan.id).map(a => a.id)).toEqual([res.data!.assignPlan.id]);
      expect(await flagOn(target.id), 'a disabled plan gives nothing').toBe(false);
      // Control: the same assignment gives the flag once the plan is enabled, so "nothing" above is the switch.
      const { id, name, scope, entitlements } = plan;
      expect((await upsertPlan({ id, name, scope, enabled: true, entitlements }, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect(await flagOn(target.id)).toBe(true);
    });

    // Product decision 2026-12-14 (page entry N5): "The new behaviour is accepted" — the same plan given twice to
    // one Space makes two assignments; "the second adds nothing". (Before: an unsigned deviation that waited on a
    // ruling.) ENT-14 ("a given plan can be taken away once") holds per assignment; the knowledge needs a line for
    // the duplicate.
    test('the same plan given twice to one space makes two assignments, and the second adds nothing', async () => {
      const target = await newSpace({ account: admin.accountId });
      const plan = await flagPlan(true);
      const first = await give(plan.id, target.id);
      const afterFirst = await flagsOf(target.id);
      expect(await flagOn(target.id)).toBe(true);

      const second = await give(plan.id, target.id);

      expect(second.id).not.toBe(first.id);
      const held = async () => (await assignmentsOf(target.id)).filter(a => a.plan.id === plan.id).map(a => a.id).sort();
      expect(await held()).toEqual([first.id, second.id].sort());
      // The flag is listed once and is unchanged.
      expect(await flagsOf(target.id)).toEqual(afterFirst);
      expect(afterFirst).toHaveLength(1);
      // Each assignment is taken away on its own; the flag stays while one of them is left, and goes with the last.
      expect((await revokePlan(first.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect(await held()).toEqual([second.id]);
      expect(await flagOn(target.id)).toBe(true);
      expect((await revokePlan(second.id, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect(await held()).toEqual([]);
      expect(await flagOn(target.id)).toBe(false);
    });
  });
});
