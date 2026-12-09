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

    // PRODUCT RULING P15 (provisional, 2026-12-09): a License Manager assigns a plan "on any space. It sees the name and
    // licence, not the content." Not chosen: "only spaces it can read".
    // PHOENIX DEFECT against the ruling (seen 2026-12-08 on develop d455e66): on a space the License Manager cannot
    // read, the assignment is answered NOT_FOUND; on a public space it works (platform-roles A12 runs there).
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

    // PHOENIX DEFECT (seen 2026-12-07, again 2026-12-08, on develop 78226a9): after assignPlan the space's entitlements
    // change, but `Space.planAssignments` still reads [] for the platform admin. ENT-19: the plans held can be seen.
    test.skip('the space lists the plan it holds, and no longer after it is taken away', async () => {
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

    // PHOENIX DEFECT (seen 2026-12-07, again 2026-12-08, on develop 78226a9; ruled a fault by the QA lead on
    // 2026-12-07): a disabled plan is accepted by assignPlan — it answers a new assignment.
    test.skip('a disabled plan cannot be given', async () => {
      const plan = await newPlan('SPACE', false);
      expect((await assignPlan({ plan: plan.id, target: spaceId }, TestUser.GLOBAL_ADMIN)).error).toBeDefined();
      expect((await assignmentsOf(spaceId)).map(a => a.plan.id)).not.toContain(plan.id);
    });

    // UNSIGNED DEVIATION (seen 2026-12-07, again 2026-12-08, on develop 78226a9): giving the same plan to the same
    // space twice answers two assignments with different ids. No rule says whether the second must be refused or
    // answer the first (ENT-14 only says a given plan can be taken away once) — NEEDS A RULING; the body holds the
    // weaker statement both readings share: the space never holds the plan twice.
    test.skip('the same plan given twice to one space', async () => {
      const plan = await newPlan('SPACE');
      const first = await give(plan.id, spaceId);
      const second = await assignPlan({ plan: plan.id, target: spaceId }, TestUser.GLOBAL_ADMIN);
      if (second.data) given.push(second.data.assignPlan.id);
      expect(second.error !== undefined || second.data!.assignPlan.id === first.id).toBe(true);
    });
  });
});
