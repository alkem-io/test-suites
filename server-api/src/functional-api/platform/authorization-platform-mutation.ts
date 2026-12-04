import {
  execute,
  PlatformRole,
  readViewer,
  setPlatformRoles,
  TestUser,
  TestUserManager,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Platform roles on Phoenix: one mutation, `setPlatformRoles(actor, roles)`, that sets the subject's EXACT set. Only a
 * roles-admin may call it and never on itself; audit-reader is exclusive; spaces-reader needs a service profile.
 * These helpers keep the legacy add/remove shape on top of it (read the current set, add or drop one role, write).
 */

/**
 * A legacy `RoleName` (`PLATFORM_LICENSE_MANAGER`, `FEATURE_BETA_TESTER`, …) or a Phoenix role name
 * (`license-manager`, `feature-beta-tester`) → the Phoenix role name.
 */
export const phoenixPlatformRole = (role: string): string =>
  role.includes('_') || role === role.toUpperCase()
    ? role.toLowerCase().replace(/^platform_/, '').replace(/_/g, '-')
    : role;

const isPersona = (subject: string): subject is TestUser =>
  (Object.values(TestUser) as string[]).includes(subject);

/** A persona key or an actor id → the actor id. */
export const actorIdOf = async (subject: string): Promise<string> =>
  isPersona(subject) ? TestUserManager.id(subject) : subject;

const HOLDERS = `query PlatformRoleHolders($role: String!, $after: String) {
  actors(filter: { platformRole: $role }, first: 100, after: $after) {
    edges { node { id } }
    pageInfo { hasNextPage endCursor }
  }
}`;

type HoldersPage = {
  actors: { edges: { node: { id: string } }[]; pageInfo: { hasNextPage: boolean; endCursor?: string | null } };
};

/**
 * Every holder of a platform role (actors filter `platformRole`, under the role's holders-read privilege; pages of
 * 100, Phoenix's page cap — a larger `first` answers VALIDATION).
 */
export const platformRoleHolders = async (role: string, reader: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const ids: string[] = [];
  let after: string | undefined;
  for (;;) {
    const res = await execute<HoldersPage, { role: string; after?: string }>(
      HOLDERS,
      { role: phoenixPlatformRole(role), after },
      reader
    );
    if (res.error) throw new Error(`holders of ${role}: ${JSON.stringify(res.error)}`);
    ids.push(...res.data.actors.edges.map(e => e.node.id));
    if (!res.data.actors.pageInfo.hasNextPage || !res.data.actors.pageInfo.endCursor) return ids;
    after = res.data.actors.pageInfo.endCursor;
  }
};

/** The subject's current platform roles: a persona reads its own viewer; an id is looked up role by role. */
export const platformRolesOf = async (subject: string): Promise<string[]> => {
  if (isPersona(subject)) {
    const res = await readViewer(subject);
    if (res.error) throw new Error(`viewer of ${subject}: ${JSON.stringify(res.error)}`);
    return res.data.viewer.platformRoles;
  }
  const roles: string[] = [];
  for (const role of Object.values(PlatformRole)) {
    if ((await platformRoleHolders(role)).includes(subject)) roles.push(role);
  }
  return roles;
};

/** Adds one platform role to `subject` (persona key or actor id), as `granter` (a roles-admin). */
export const assignPlatformRole = async (
  subject: string,
  role: string,
  granter: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<unknown>> => {
  const current = await platformRolesOf(subject);
  const roles = [...new Set([...current, phoenixPlatformRole(role)])];
  return setPlatformRoles(await actorIdOf(subject), roles, granter);
};

/** Removes one platform role from `subject` (persona key or actor id), as `granter` (a roles-admin). */
export const removePlatformRole = async (
  subject: string,
  role: string,
  granter: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<unknown>> => {
  const drop = phoenixPlatformRole(role);
  const roles = (await platformRolesOf(subject)).filter(r => r !== drop);
  return setPlatformRoles(await actorIdOf(subject), roles, granter);
};

/**
 * PHOENIX GAP: Phoenix has no stored authorization policies to reset (privileges are evaluated from live grants), so
 * there is no `authorizationPolicyResetOnPlatform`. Kept as a resolved no-op so legacy set-up steps stay harmless.
 */
export const authorizationPolicyResetOnPlatform = async (
  _actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ data: { authorizationPolicyResetOnPlatform: null } }> => ({
  data: { authorizationPolicyResetOnPlatform: null },
});
