import { execute, queryHarnessDb, readPlans, TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * Licensing over Phoenix: plans are readable (`plans(scope)`), a space's plans and entitlements are on the space
 * (`space.planAssignments`, `space.entitlements`), an account's on `AccountSummary`. `assignPlan` / `revokePlan`
 * exist in the schema but core does not mount the plan-write service (UNAVAILABLE), so assignment is done in SQL
 * (`plan_assignment`, as `grantHarnessAccountPlan` does) — replace with the mutation once it is served.
 */

export const getLicensePlans = (userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => readPlans(userRole);

/** Plans whose name contains `name` (legacy licenseCredential) or whose id is `name`. */
export const getLicensePlanByName = async (name: string) => {
  const res = await readPlans(TestUser.GLOBAL_ADMIN);
  return (res.data?.plans ?? []).filter(p => p.name.toLowerCase().includes(name.toLowerCase()) || p.id === name);
};

const SPACE_PLANS = `query SpacePlans($id: UUID!) {
  node(id: $id) { id ... on Space { planAssignments { id plan { id name scope } } entitlements { name limit usage } } }
}`;

export type SpacePlans = {
  node: {
    id: string;
    planAssignments?: { id: string; plan: { id: string; name: string; scope: string } }[] | null;
    entitlements?: { name: string; limit: number | null; usage: number | null }[] | null;
  } | null;
};

/** The space's plan assignments and entitlements. */
export const getSpaceLicenseSubscriptions = (ID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<GraphqlResult<SpacePlans>> =>
  execute<SpacePlans, { id: string }>(SPACE_PLANS, { id: ID }, userRole);

/** Assigns a plan to a space or an account (SQL; see the module comment). Idempotent. */
export const assignPlanByHarness = async (targetId: string, planId: string): Promise<void> => {
  await queryHarnessDb(
    `INSERT INTO plan_assignment(plan_id, target_entity_id)
     SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM plan_assignment WHERE plan_id = $1 AND target_entity_id = $2)`,
    [planId, targetId]
  );
};

/** Removes a plan from a space or an account (SQL). */
export const revokePlanByHarness = async (targetId: string, planId: string): Promise<void> => {
  await queryHarnessDb('DELETE FROM plan_assignment WHERE plan_id = $1 AND target_entity_id = $2', [planId, targetId]);
};

export const assignLicensePlanToSpace = (spaceID: string, licensePlanID: string) => assignPlanByHarness(spaceID, licensePlanID);
export const revokeLicensePlanFromSpace = (spaceID: string, licensePlanID: string) => revokePlanByHarness(spaceID, licensePlanID);
export const assignLicensePlanToAccount = (accountID: string, licensePlanID: string) => assignPlanByHarness(accountID, licensePlanID);
export const revokeLicensePlanFromAccount = (accountID: string, licensePlanID: string) => revokePlanByHarness(accountID, licensePlanID);
