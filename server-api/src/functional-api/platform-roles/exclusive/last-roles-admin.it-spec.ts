/**
 * R5 — the last Platform Roles Admin cannot be removed (workspace#027 FR-013a).
 *
 * EXCLUSIVE — run alone, on demand, never in the nightly. To make one account the LAST Roles Admin this spec takes
 * the role from every other holder, the admin persona included, and gives it back in `afterAll`. While it runs nobody
 * else can assign a Platform role, so every other spec on the stack fails.
 *
 * Phoenix: the role declares `minHolders: 1` (`rolePolicies(<platform>)`). Only a Roles Admin may remove the role
 * from somebody, and never from itself through `setPlatformRole(s)` — so with one holder left the only way to try is
 * that holder stepping down with `leave(resource: <platform>, role: "roles-admin")` (FC-LEAVE-ANY-DECLARED-ROLE:
 * "the last holder of an owner or admin role cannot step down"). The floor answers VALIDATION
 * (phoenix internal/app/membership_roles.go, `floor`: "at least 1 holder(s) of roles-admin required").
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { errorCode, execute, readPlatformConfig, registerTestUser, PlatformRole as Role, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { auditTrail, ROLE_ASSIGNMENT } from '../_support/audit-assertions';
import { platformAccessOf, REFUSED } from '../lists-audit.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const ROLE = Role.ROLES_ADMIN;

const HOLDERS = `query LastRolesAdminHolders($role: String!, $after: String) {
  actors(filter: { platformRole: $role }, first: 100, after: $after) { edges { node { id } } pageInfo { hasNextPage endCursor } }
}`;
type HoldersPage = { actors: { edges: { node: { id: string } }[]; pageInfo: { hasNextPage: boolean; endCursor?: string | null } } };
const SET_ONE = 'mutation LastRolesAdminSet($actor: UUID!, $role: String!, $held: Boolean!) { setPlatformRole(actor: $actor, role: $role, held: $held) }';
const STEP_DOWN = 'mutation LastRolesAdminStepDown($resource: UUID!, $role: String) { leave(resource: $resource, role: $role) { viewer { platformRoles } } }';

const holdersOf = async (reader: GraphqlActor): Promise<string[]> => {
  const ids: string[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await execute<HoldersPage, { role: string; after?: string }>(HOLDERS, { role: ROLE, after }, reader);
    if (page.error) throw new Error(`holders of ${ROLE}: ${JSON.stringify(page.error)}`);
    ids.push(...page.data.actors.edges.map(edge => edge.node.id));
    if (!page.data.actors.pageInfo.hasNextPage || !page.data.actors.pageInfo.endCursor) return ids.sort();
    after = page.data.actors.pageInfo.endCursor;
  }
};
const setHeld = (actor: string, held: boolean, by: GraphqlActor) => execute<unknown, { actor: string; role: string; held: boolean }>(SET_ONE, { actor, role: ROLE, held }, by);

// NOT RUN (2026-12-08, develop d455e66): the set-up takes Roles Admin from the admin persona and from every other
// holder, on a stack two other agents were running the platform-roles suite on. Written against the Phoenix API and
// type-checked, never executed — the VALIDATION code is read from the server source, not observed. To run it: a
// stack of your own, remove `.skip`, `pnpm test:platform-roles:exclusive`.
describe.skip('R5.last-roles-admin', () => {
  let platformId: string;
  let last: { id: string; actor: GraphqlActor };
  /** The admin persona's own id is found as "a holder that is not `last`"; it is restored first, by `last`. */
  let stripped: string[] = [];

  beforeAll(async () => {
    platformId = (await readPlatformConfig(ADMIN)).data!.config.platformId;
    const user = await registerTestUser({ prefix: 'pr-lastadmin' });
    last = { id: user.id, actor: { session: user.session } };
    const granted = await setHeld(last.id, true, ADMIN);
    if (granted.error) throw new Error(`grant the fixture: ${JSON.stringify(granted.error)}`);

    // The admin persona reads the list while it still may; `last` does the stripping (nobody strips itself).
    for (const id of (await holdersOf(ADMIN)).filter(holder => holder !== last.id)) {
      const taken = await setHeld(id, false, last.actor);
      if (taken.error) throw new Error(`strip ${id}: ${JSON.stringify(taken.error)}`);
      stripped.push(id);
    }
  }, 180_000);

  afterAll(async () => {
    // `last` is the one that re-grants everybody else; if rule 5 is broken it no longer can, and nobody can.
    const notRestored: string[] = [];
    for (const id of stripped) {
      const restored = await setHeld(id, true, last.actor);
      if (restored.error) notRestored.push(`${id}: ${JSON.stringify(restored.error)}`);
    }
    if (notRestored.length > 0) {
      throw new Error(`last-roles-admin: holders NOT restored — ${notRestored.join(' | ')}. Recovery: restart the server (the bootstrap seeds a Roles Admin) and re-grant by hand.`);
    }
    stripped = [];
    await setHeld(last.id, false, ADMIN);
  }, 180_000);

  test('negative: the last Roles Admin cannot step down, and cannot be removed any other way; the holder stays', async () => {
    // The role's own holder may read the holder count; the admin persona, stripped, is no longer asked.
    expect((await platformAccessOf(last.actor)).roles).toEqual([ROLE]);

    const steppedDown = await execute<unknown, { resource: string; role: string }>(STEP_DOWN, { resource: platformId, role: ROLE }, last.actor);
    expect(errorCode(steppedDown)).toBe('VALIDATION');
    // Nobody removes a role from themselves through the assignment mutation either (rule 6).
    expect(REFUSED).toContain(errorCode(await setHeld(last.id, false, last.actor)));
    // And the stripped admin persona has no say any more.
    expect(REFUSED).toContain(errorCode(await setHeld(last.id, false, ADMIN)));

    expect((await platformAccessOf(last.actor)).roles).toEqual([ROLE]);
  });

  // PHOENIX GAP (seen 2026-12-08 on develop d455e66 for every other refused role change, see AR2 in
  // ../audit-records.it-spec.ts): a refused role change leaves no audit record. FR-018a asks for one.
  // Issue: alkem-io/server-go#210 (filed 2026-12-15).
  test.skip('negative: the refusal is recorded against the last holder', async () => {
    const before = await auditTrail({ subject: last.id, category: ROLE_ASSIGNMENT });
    await execute<unknown, { resource: string; role: string }>(STEP_DOWN, { resource: platformId, role: ROLE }, last.actor);
    const after = await auditTrail({ subject: last.id, category: ROLE_ASSIGNMENT });
    expect(after).toHaveLength(before.length + 1);
    expect(after[0].outcome).toMatch(/reject|refus/i);
    expect(JSON.stringify(after[0].payload)).toMatch(/holder|last/i);
  });
});
