import { readMembers, SpaceRole, TestUser } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import type { OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * API fixtures for the organization Membership tab walks (Organization → Settings → Membership), ported to
 * Phoenix. The read side is generic: `members(space, role, actorType: organization)` lists the organizations
 * holding a role on a Space (the legacy `roleSetId` is the space id).
 *
 * PHOENIX DEFECT (DEFECT-1): organizations can be created now, but every organization page and settings tab shows
 * the error page (`Organization.can.invite` is answered UNAVAILABLE), so both walks in this directory stay skipped.
 * The pre-port helpers (invite/accept an organization, role changes, the tab's locators) are in git history
 * (git show d0a79b7:client-web/src/functional-e2e/organization-space-membership/organization-space-membership.helpers.ts).
 */

export const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

/** Organization ids holding `role` on a Space, read by the platform admin. */
export const organizationsInRole = async (spaceId: string, role: SpaceRole): Promise<string[]> => {
  const data = must(
    await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { role, actorType: 'organization' }),
    `organization ${role}s of ${spaceId}`
  );
  return data.members.edges.map(e => e.node.actor.id);
};

export const orgIsMemberOf = async (roleSetId: string, orgId: string) =>
  (await organizationsInRole(roleSetId, SpaceRole.MEMBER)).includes(orgId);

export const orgIsLeadOf = async (roleSetId: string, orgId: string) =>
  (await organizationsInRole(roleSetId, SpaceRole.LEAD)).includes(orgId);

/**
 * Legacy: the hosting organization was made MEMBER and LEAD of a Space at creation, and walks removed that Lead.
 * On Phoenix a scenario Space is hosted by the admin persona's account, not by an organization, so there
 * is no host Lead to clear: a no-op kept so importers keep their shape.
 */
export const clearHostLead = async (_scenario: OrganizationWithSpaceModel): Promise<void> => {};
