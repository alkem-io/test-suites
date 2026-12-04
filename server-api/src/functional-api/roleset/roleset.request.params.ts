import {
  execute,
  readRequests,
  TestUser,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Role-set reads over Phoenix. A space's role set is the space itself: every `roleSetId` below is a space id.
 * The results keep the legacy `lookup.roleSet.*` shape so the ported specs read as before.
 */

export type RoleSetUser = { id: string; email: string | null; nameID: string; displayName: string; roles: string[] };

const MEMBERS = `query RoleSetMembers($resource: UUID!) {
  members(resource: $resource, first: 500) {
    totalCount
    edges { node { roles actor { id actorType about { displayName } ... on User { email handle } } } }
  }
}`;

type MembersRead = {
  members: {
    totalCount: number;
    edges: { node: { roles: string[]; actor: { id: string; actorType: string; about: { displayName: string } | null; email?: string | null; handle?: string } } }[];
  };
};

export type RoleSetMembersList = {
  lookup: {
    roleSet: {
      memberUsers: RoleSetUser[];
      leadUsers: RoleSetUser[];
      adminUsers: RoleSetUser[];
      /** PHOENIX GAP: organizations cannot be created; always empty. */
      memberOrganizations: { id: string }[];
      leadOrganizations: { id: string }[];
    };
  };
};

/** The space's users by role (`members`), read as `role`. */
export const getRoleSetMembersList = async (
  roleSetId: string,
  role: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<RoleSetMembersList>> => {
  const res = await execute<MembersRead, { resource: string }>(MEMBERS, { resource: roleSetId }, role);
  if (res.error) return { error: res.error };
  const users = res.data.members.edges
    .filter(e => e.node.actor.actorType === 'user')
    .map(e => ({
      id: e.node.actor.id,
      email: e.node.actor.email ?? null,
      nameID: e.node.actor.handle ?? '',
      displayName: e.node.actor.about?.displayName ?? '',
      roles: e.node.roles,
    }));
  const holding = (r: string) => users.filter(u => u.roles.includes(r));
  return {
    data: {
      lookup: {
        roleSet: {
          memberUsers: holding('member'),
          leadUsers: holding('lead'),
          adminUsers: holding('admin'),
          memberOrganizations: [],
          leadOrganizations: [],
        },
      },
    },
  };
};

export const getRoleSetUsersInMemberRole = async (roleSetId: string): Promise<Array<{ id: string; nameId: string }>> => {
  const res = await getRoleSetMembersList(roleSetId);
  return (res.data?.lookup.roleSet.memberUsers ?? []).map(u => ({ id: u.id, nameId: u.nameID }));
};

export const getRoleSetUsersInLeadRole = async (roleSetId: string): Promise<Array<{ id: string; nameId: string }>> => {
  const res = await getRoleSetMembersList(roleSetId);
  return (res.data?.lookup.roleSet.leadUsers ?? []).map(u => ({ id: u.id, nameId: u.nameID }));
};

export type RoleSetRequest = {
  id: string;
  state: string | null;
  direction: string;
  roles: string[];
  /** Legacy name of `availableEvents` (viewer-specific in Phoenix). */
  nextEvents: string[];
  actor: { id: string; actorType: string } | null;
  email: string | null;
  language: string | null;
  message: string | null;
  createdBy: { id: string } | null;
};

/**
 * Applications (inbound), user invitations (outbound, to an actor) and email ("platform") invitations (outbound, to
 * an address) on a space, from Phoenix's single `requests(resource)` list.
 */
export const getCommunityApplicationsInvitations = async (
  roleSetId: string,
  role: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<
  GraphqlResult<{
    lookup: { roleSet: { applications: RoleSetRequest[]; invitations: RoleSetRequest[]; platformInvitations: RoleSetRequest[] } };
  }>
> => {
  const res = await readRequests({ resource: roleSetId }, role);
  if (res.error) return { error: res.error };
  const all: RoleSetRequest[] = res.data.requests.edges.map(({ node }) => ({
    id: node.id,
    state: node.state ?? null,
    direction: node.direction,
    roles: node.roles,
    nextEvents: node.availableEvents,
    actor: node.actor ? { id: node.actor.id, actorType: node.actor.actorType } : null,
    email: node.email ?? null,
    language: node.language ?? null,
    message: node.message ?? null,
    createdBy: node.createdBy ? { id: node.createdBy.id } : null,
  }));
  return {
    data: {
      lookup: {
        roleSet: {
          applications: all.filter(r => r.direction === 'INBOUND'),
          invitations: all.filter(r => r.direction === 'OUTBOUND' && r.actor),
          platformInvitations: all.filter(r => r.direction === 'OUTBOUND' && !r.actor && r.email),
        },
      },
    },
  };
};

/** The Phoenix error code (`PhoenixErrorCode`) of the first error. */
export const getErrorCode = (res: { error?: { errors: Array<{ code?: string }> } } | undefined): string | undefined =>
  res?.error?.errors?.[0]?.code;

/** The first outcome of an `invite` result. */
export const getSingleInvitationResult = <T extends { invite: unknown[] }>(
  res: GraphqlResult<T> | undefined
): T['invite'][number] | undefined => res?.data?.invite?.[0];

const SPACE_CAN = 'query SpaceCan($id: UUID!) { node(id: $id) { id ... on Space { can { privileges } membership { roles status } } } }';

/** The viewer's privileges on the space (legacy `roleSet.authorization.myPrivileges`). */
export const getUserCommunityPrivilege = (roleSetId: string, role: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute<
    { node: { id: string; can?: { privileges: string[] }; membership?: { roles: string[]; status: string } | null } | null },
    { id: string }
  >(SPACE_CAN, { id: roleSetId }, role);
