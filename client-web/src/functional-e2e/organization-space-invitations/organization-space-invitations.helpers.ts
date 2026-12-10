import {
  invite,
  leave,
  readMembers,
  readPendingMemberships,
  readRequests,
  RequestEvent,
  respondToRequest,
  setRoles,
  setSetting,
  SpaceRole,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization as createRunOrganization,
  OrganizationRole,
} from '../helpers/organization.helper';
import { getUserIdsInRole } from '../organization-user-associates/organization-user-associates.helpers';

/**
 * Helpers for the organization-space-invitations walks, on Phoenix.
 *
 * What Phoenix does (probed on the local stack, 2026-12-07):
 * - an organization joins a Space only by invitation: `invite(space, { actors: [organizationId], roles })` with the
 *   roles `member` and optionally `lead` (an `admin` offer is NOT_ALLOWED); one outcome per organization — `SENT`,
 *   `ALREADY_INVITED`, `ALREADY_MEMBER`, `ORGANIZATION_NOT_ACCEPTING_INVITATIONS`,
 *   `ORGANIZATION_LEAD_ROLE_LIMIT_REACHED` — plus `noOrganizationAdmin` when nobody can answer for it;
 * - the invitation is answered by an admin of the organization (`respondToRequest(id, accept | reject)`); the Space
 *   admin and a platform admin can only `cancel` (revoke) it;
 * - `createOrganization` makes the creator (the platform admin persona here) associate + admin of the organization;
 * - the Space id is the resource for roles and requests (the legacy `roleSetId`);
 * - nothing can be deleted, so every display name is run-unique.
 */

export { TestUser, TestUserManager };

export const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

export const runSuffix = UniqueIDGenerator.getID();

/** One organization fixture: what a walk needs to drive the UI and assert outcomes. */
export type OrgFixture = {
  id: string;
  /** The organization's URL segment (`/organization/<nameID>`). */
  nameID: string;
  displayName: string;
};

/** Creates a run-owned organization named `<label> <suffix>`; the platform admin persona becomes its admin. */
export const createTestOrganization = async (label: string, suffix: string = runSuffix): Promise<OrgFixture> => {
  const displayName = `${label} ${suffix}`;
  const created = await createRunOrganization({ displayName });
  return { id: created.id, nameID: created.nameID, displayName };
};

export type OrganizationSpaceRole = typeof SpaceRole.MEMBER | typeof SpaceRole.LEAD;

/** Invites an organization to a Space through the API and returns its outcome (throws on a GraphQL error). */
export const inviteOrganizationViaApi = async (
  spaceId: string,
  organizationId: string,
  message: string,
  actor: GraphqlActor = TestUser.SPACE_ADMIN,
  roles: OrganizationSpaceRole[] = [SpaceRole.MEMBER]
) => {
  const outcome = must(
    await invite(spaceId, { actors: [organizationId], roles, message }, actor),
    `invite organization ${organizationId} to ${spaceId}`
  ).invite[0];
  if (!outcome) throw new Error(`invite organization ${organizationId} to ${spaceId}: no outcome`);
  return outcome;
};

/**
 * Makes an organization a member of a Space the only way Phoenix allows: `inviter` invites it with `roles`, an admin
 * of the organization (`acceptor`, by default the platform admin persona that created it) accepts.
 */
export const addOrganizationToSpace = async (
  spaceId: string,
  organizationId: string,
  roles: OrganizationSpaceRole[] = [SpaceRole.MEMBER],
  inviter: GraphqlActor = TestUser.GLOBAL_ADMIN,
  acceptor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  const outcome = await inviteOrganizationViaApi(spaceId, organizationId, `fixture ${runSuffix}`, inviter, roles);
  const requestId = outcome.request?.id;
  if (outcome.outcome !== 'SENT' || !requestId) {
    throw new Error(`addOrganizationToSpace(${organizationId}): invite outcome ${outcome.outcome}`);
  }
  must(await respondToRequest(requestId, RequestEvent.ACCEPT, acceptor), `accept ${requestId}`);
};

/** The organization setting "Allow Spaces to invite this organisation". */
export const setAllowSpaceInvitations = async (
  organizationId: string,
  allowSpaceInvitations: boolean,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  must(
    await setSetting(
      organizationId,
      'core',
      'org_settings',
      { membership: { allow_space_invitations: allowSpaceInvitations } },
      actor
    ),
    `setSetting(allow_space_invitations=${allowSpaceInvitations}) on ${organizationId}`
  );
};

/**
 * Takes the platform admin persona — the creator, and so an admin, of every organization made here — out of the
 * organization entirely. Phoenix refuses an admin's `leave` outright (VALIDATION), so the Admin role is dropped
 * first (`setRoles` down to Associate) and the associate then leaves (probed 2026-12-07).
 */
export const removeCreatorFromOrganization = async (organizationId: string): Promise<void> => {
  await TestUserManager.ensure();
  const creator = TestUserManager.users.globalAdmin.id;
  must(
    await setRoles(organizationId, creator, ['associate'], TestUser.GLOBAL_ADMIN),
    `setRoles(associate) of the creator on ${organizationId}`
  );
  must(await leave(organizationId, TestUser.GLOBAL_ADMIN), `leave ${organizationId}`);
};

/** The ids of the organizations holding `role` on a Space. */
export const organizationsInRole = async (spaceId: string, role: OrganizationSpaceRole): Promise<string[]> =>
  must(
    await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { role, actorType: 'organization' }),
    `members(${spaceId}, ${role}, organization)`
  ).members.edges.map(e => e.node.actor.id);

/** The ids of the organization invitations still open on a Space. */
export const getSpaceInvitationIds = async (
  spaceId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<string[]> =>
  must(await readRequests({ resource: spaceId }, actor), `requests(${spaceId})`)
    .requests.edges.map(e => e.node)
    .filter(r => r.state === 'INVITED' && r.actor?.actorType === 'organization')
    .map(r => r.id);

/** The ids of every pending invitation `actor` can answer — its own and those of the organizations it administers. */
export const getMyPendingInvitationIds = async (actor: GraphqlActor): Promise<string[]> =>
  must(await readPendingMemberships(actor), 'viewer.pendingInvitations').viewer.pendingInvitations.map(i => i.id);

/** Makes `user` an associate + admin of the organization (invited by the platform admin, accepted by the user). */
export const assignOrganizationAdmin = (organizationId: string, user: { id: string; actor: GraphqlActor }) =>
  addOrganizationAssociate(organizationId, user, [OrganizationRole.ADMIN]);

/** The ids of the users holding Admin on the organization. */
export const getOrganizationAdminIds = (organizationId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  getUserIdsInRole(organizationId, OrganizationRole.ADMIN, actor);
