import { execute, unwrap } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  ApplyDocument,
  CandidatesDocument,
  CandidateEntry,
  CreateOfferDocument,
  InviteDocument,
  JoinOrganizationDocument,
  JoinSpaceDocument,
  LeaveDocument,
  MembersDocument,
  RequestsDocument,
  ResendInvitationDocument,
  RespondToRequestDocument,
  RevokeOfferDocument,
  RolePoliciesDocument,
  SetPlatformRolesDocument,
  SetRolesDocument,
  SpaceMembershipDocument,
  type InviteInput,
  type RequestState,
} from '../generated/graphql';

/**
 * Roles are plain strings on a resource (space, organization, platform). Space roles: member, lead, admin,
 * invitee, inviter, guest-viewer, guest-contributor; `rolePolicies(resource)` lists them with their entry modes
 * and holder limits.
 *
 * How an actor gets a role (credential_allowed_role):
 * - top-level space: `member` only by join (open policy), apply + approve, or invite + accept — no direct grant;
 *   admin/lead need `member` first, then `setRoles` (GRANT) or are carried by the invitation's roles;
 * - subspace: direct `setRoles` for members of the parent (`subspace_only`).
 */
export const SpaceRole = {
  MEMBER: 'member',
  LEAD: 'lead',
  ADMIN: 'admin',
} as const;
export type SpaceRole = (typeof SpaceRole)[keyof typeof SpaceRole];

/** Platform roles (`setPlatformRoles`; legacy global roles). */
export const PlatformRole = {
  ROLES_ADMIN: 'roles-admin',
  OPERATIONS_ADMIN: 'operations-admin',
  USERS_ADMIN: 'users-admin',
  SETTINGS_ADMIN: 'settings-admin',
  RESOURCE_ADMIN: 'resource-admin',
  CONTENT_FULL_ACCESS: 'content-full-access',
  SUPPORT: 'support',
  LICENSE_MANAGER: 'license-manager',
  SPACES_READER: 'spaces-reader',
  AUDIT_READER: 'audit-reader',
  FEATURE_BETA_TESTER: 'feature-beta-tester',
  FEATURE_VIRTUAL_ASSISTANT: 'feature-virtual-assistant',
  FEATURE_ORGANIZATION_CREATOR: 'feature-organization-creator',
  FEATURE_VC_CAMPAIGN: 'feature-vc-campaign',
} as const;
export type PlatformRole = (typeof PlatformRole)[keyof typeof PlatformRole];

/** Request lifecycle events for `respondToRequest` (the request's `availableEvents` lists the allowed ones). */
export const RequestEvent = {
  ACCEPT: 'accept',
  REJECT: 'reject',
  APPROVE: 'approve',
  CANCEL: 'cancel',
  ARCHIVE: 'archive',
} as const;

/** Sets the exact role set of `subject` on `resource` (removing the entry role cascades, FC-C5). */
export const setRoles = (resource: string, subject: string, roles: string[], actor: GraphqlActor) =>
  execute(SetRolesDocument, { resource, actor: subject, roles }, actor);

/** Leaves (own roles, SELF_LEAVE) or removes another actor (GRANT on it) from a resource and its subtree. */
export const leave = (resource: string, actor: GraphqlActor, subject?: string) =>
  execute(LeaveDocument, { resource, actor: subject }, actor);

export const joinSpace = (space: string, subject: string, actor: GraphqlActor) =>
  execute(JoinSpaceDocument, { space, actor: subject }, actor);

export const joinOrganization = (organization: string, subject: string, actor: GraphqlActor) =>
  execute(JoinOrganizationDocument, { organization, actor: subject }, actor);

/** Applies `subject` to `target` with the form answers (`[{question, value, sort_order}]`). */
export const apply = (target: string, subject: string, answers: unknown[], actor: GraphqlActor) =>
  execute(ApplyDocument, { target, actor: subject, answers }, actor);

/** Invites actors and/or email addresses; one outcome per invitee (SENT, ALREADY_MEMBER, …). */
export const invite = (resource: string, input: InviteInput, actor: GraphqlActor) =>
  execute(InviteDocument, { resource, input }, actor);

export const respondToRequest = (id: string, event: string, actor: GraphqlActor) =>
  execute(RespondToRequestDocument, { id, event }, actor);

export const resendInvitation = (id: string, actor: GraphqlActor) =>
  execute(ResendInvitationDocument, { id }, actor);

/** A bearer offer on a target (a guest link, a document share). */
export const createOffer = (
  target: string,
  role: string,
  actor: GraphqlActor,
  options: { expiresAt?: string; useLimit?: number } = {},
) => execute(CreateOfferDocument, { target, role, ...options }, actor);

export const revokeOffer = (id: string, actor: GraphqlActor) => execute(RevokeOfferDocument, { id }, actor);

export const readRequests = (
  filter: { resource?: string; actor?: string; state?: RequestState },
  actor: GraphqlActor,
  first = 100,
) => execute(RequestsDocument, { ...filter, first }, actor);

export const readMembers = (
  resource: string,
  actor: GraphqlActor,
  filter: { role?: string; actorType?: string; terms?: string } = {},
  first = 500,
) => execute(MembersDocument, { resource, ...filter, first }, actor);

export const readRolePolicies = (resource: string, actor: GraphqlActor) =>
  execute(RolePoliciesDocument, { resource }, actor);

export const readCandidates = (
  resource: string,
  role: string,
  entry: CandidateEntry,
  actor: GraphqlActor,
  filter: { actorType?: string; terms?: string } = {},
) => execute(CandidatesDocument, { resource, role, entry, ...filter, first: 50 }, actor);

/** The viewer's membership state on a space (roles, NONE/MEMBER/INVITED/APPLIED, open request). */
export const readSpaceMembership = (space: string, actor: GraphqlActor) =>
  execute(SpaceMembershipDocument, { id: space }, actor);

export const setPlatformRoles = (subject: string, roles: string[], actor: GraphqlActor) =>
  execute(SetPlatformRolesDocument, { actor: subject, roles }, actor);

/** Roles of one actor on a resource ([] when none), read through `members` by the reading actor. */
export const readRolesOf = async (resource: string, subject: string, reader: GraphqlActor): Promise<string[]> => {
  const data = unwrap(await readMembers(resource, reader), `members of ${resource}`);
  return data.members.edges.find(e => e.node.actor.id === subject)?.node.roles ?? [];
};

/**
 * Brings `subject` into a top-level space with `roles` the way Phoenix allows: `inviter` invites with the roles,
 * `subject` accepts. Idempotent for an existing member (only the missing roles are set, by `inviter`).
 */
export const addToSpaceByInvitation = async (
  space: string,
  subject: { id: string; actor: GraphqlActor },
  roles: string[],
  inviter: GraphqlActor,
): Promise<void> => {
  const held = await readRolesOf(space, subject.id, inviter);
  if (held.includes(SpaceRole.MEMBER)) {
    const wanted = [...new Set([...held, ...roles])];
    if (wanted.length !== held.length) unwrap(await setRoles(space, subject.id, wanted, inviter), `setRoles on ${space}`);
    return;
  }
  const outcomes = unwrap(await invite(space, { actors: [subject.id], roles }, inviter), `invite to ${space}`).invite;
  const outcome = outcomes[0];
  const requestId = outcome?.request?.id;
  if (!requestId || (outcome.outcome !== 'SENT' && outcome.outcome !== 'ALREADY_INVITED')) {
    throw new Error(`invite of ${subject.id} to ${space}: outcome ${outcome?.outcome}`);
  }
  unwrap(await respondToRequest(requestId, RequestEvent.ACCEPT, subject.actor), `accept invitation ${requestId}`);
};

/**
 * Gives `subject` `roles` on a subspace directly (Phoenix allows a direct grant only below the top level, for
 * members of the parent). Merges with the roles already held.
 */
export const addToSubspace = async (
  subspace: string,
  subjectId: string,
  roles: string[],
  granter: GraphqlActor,
): Promise<void> => {
  const held = await readRolesOf(subspace, subjectId, granter);
  const wanted = [...new Set([...held, SpaceRole.MEMBER, ...roles])];
  if (wanted.length !== held.length) unwrap(await setRoles(subspace, subjectId, wanted, granter), `setRoles on ${subspace}`);
};
