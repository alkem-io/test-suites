import { readMembers, readRolesOf, setRoles, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';

/**
 * Organization role helpers for the organization-user-associates walks (workspace#062), ported to Phoenix.
 *
 * Phoenix sets roles on any resource (space, organization) through one `setRoles(resource, actor, roles)` and
 * reads them through `members(resource, role)`, so the two helpers other areas import
 * (authz-admin-guard/org-associates-authorization.spec.ts) are plain role calls on the organization id — the legacy
 * `roleSetId` is the organization id itself.
 *
 * PHOENIX GAP: organizations cannot be created (phoenix internal/adapter/graphql/schema/actors.graphql:6
 * "createOrganization is deferred"; the scenario's `organization` is an empty placeholder), so every walk in this
 * directory but US7-AS3 is skipped and these helpers have no organization to act on yet. The pre-port helpers
 * (organization fixtures, settings, apply/invite, in-app notifications) are in git history
 * (git show HEAD:client-web/src/functional-e2e/organization-user-associates/organization-user-associates.helpers.ts).
 */

/** Legacy role names map onto Phoenix's lower-case role strings (`RoleName.Associate` → `associate`). */
const roleOf = (role: string): string => role.toLowerCase();

/** Adds `role` to the roles `userId` holds on the organization (an idempotent merge), as `actor`. */
export const assignUserRoleOnOrganization = async (
  organizationId: string,
  userId: string,
  role: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  const held = await readRolesOf(organizationId, userId, actor);
  const wanted = [...new Set([...held, roleOf(role)])];
  if (wanted.length !== held.length) {
    must(await setRoles(organizationId, userId, wanted, actor), `setRoles(${roleOf(role)}) on ${organizationId}`);
  }
};

/** Ids of the users holding `role` on the organization, read as `actor`. */
export const getUserIdsInRole = async (
  organizationId: string,
  role: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<string[]> => {
  const data = must(
    await readMembers(organizationId, actor, { role: roleOf(role), actorType: 'user' }),
    `members(${organizationId}, ${roleOf(role)})`
  );
  return data.members.edges.map(e => e.node.actor.id);
};
