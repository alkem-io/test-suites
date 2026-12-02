/**
 * Membership operations of the rebuilt server (schema: membership.graphql, membership_invite.graphql).
 * One model serves Spaces and organisations: `resource` is the Space or organisation id.
 */
import type { Account } from './config';
import { graphql, graphqlOk, type GraphqlResult } from './graphql';

export type MembershipRequest = {
  id: string;
  /** INBOUND = application, OUTBOUND = invitation. */
  direction: 'INBOUND' | 'OUTBOUND';
  state: string;
  roles: string[];
  email: string | null;
  actor: { id: string } | null;
  resource: { id: string };
  /** What THIS viewer may do with the request. */
  availableEvents: string[];
};

export type InviteOutcome = { actor: string | null; email: string | null; outcome: string; request: MembershipRequest | null };
export type RolePolicy = { role: string; actorType: string; minHolders: number | null; maxHolders: number | null; holders: number };
export type Member = { roles: string[]; actor: { id: string } };
export type Standing = { roles: string[]; status: 'NONE' | 'MEMBER' | 'INVITED' | 'APPLIED'; privileges: string[] };

const REQUEST = /* GraphQL */ `
  fragment ApiNextRequest on MembershipRequest {
    id direction state roles email actor { id } resource { id } availableEvents
  }
`;

const run = <T>(account: Account, query: string, variables: Record<string, unknown>) =>
  graphql<T>(account, `${query}\n${REQUEST}`, variables);

export const apply = (account: Account, actor: string, target: string): Promise<GraphqlResult<{ apply: { request: MembershipRequest } }>> =>
  run(account, `mutation ApiNextApply($actor: UUID!, $target: UUID!) { apply(actor: $actor, target: $target, answers: []) { request { ...ApiNextRequest } } }`, { actor, target });

export const invite = (
  account: Account,
  resource: string,
  input: { actors?: string[]; emails?: string[]; roles?: string[] }
): Promise<GraphqlResult<{ invite: InviteOutcome[] }>> =>
  run(account, `mutation ApiNextInvite($resource: UUID!, $input: InviteInput!) { invite(resource: $resource, input: $input) { actor email outcome request { ...ApiNextRequest } } }`, { resource, input });

/** Events seen on dev: approve / reject (application), accept / reject / cancel (invitation), archive / reopen (rejected). */
export const respond = (account: Account, id: string, event: string): Promise<GraphqlResult<{ respondToRequest: { request: MembershipRequest } }>> =>
  run(account, `mutation ApiNextRespond($id: UUID!, $event: String!) { respondToRequest(id: $id, event: $event) { request { ...ApiNextRequest } } }`, { id, event });

export const setRoles = (account: Account, resource: string, actor: string, roles: string[]): Promise<GraphqlResult<unknown>> =>
  graphql(account, `mutation ApiNextSetRoles($resource: UUID!, $actor: UUID!, $roles: [String!]!) { setRoles(resource: $resource, actor: $actor, roles: $roles) { node { id } } }`, { resource, actor, roles });

/** Without `actor` the caller leaves; with it the caller removes that actor. */
export const leave = (account: Account, resource: string, actor?: string): Promise<GraphqlResult<unknown>> =>
  graphql(account, `mutation ApiNextLeave($resource: UUID!, $actor: UUID) { leave(resource: $resource, actor: $actor) { node { id } } }`, { resource, actor });

export const joinOrganization = (account: Account, actor: string, organization: string): Promise<GraphqlResult<unknown>> =>
  graphql(account, `mutation ApiNextJoinOrganization($actor: UUID!, $organization: UUID!) { joinOrganization(actor: $actor, organization: $organization) { node { id } } }`, { actor, organization });

/** The requests of a Space or organisation that `account` is allowed to see. */
export const getRequests = async (account: Account, resource: string): Promise<MembershipRequest[]> => {
  const data = await graphqlOk<{ requests: { edges: { node: MembershipRequest }[] } }>(
    account,
    `query ApiNextRequests($resource: UUID!) { requests(resource: $resource, first: 200) { edges { node { ...ApiNextRequest } } } }\n${REQUEST}`,
    { resource }
  );
  return data.requests.edges.map(edge => edge.node);
};

export const getPending = async (account: Account): Promise<{ invitations: MembershipRequest[]; applications: MembershipRequest[] }> => {
  const { viewer } = await graphqlOk<{ viewer: { pendingInvitations: MembershipRequest[]; pendingApplications: MembershipRequest[] } }>(
    account,
    `query ApiNextPending { viewer { pendingInvitations { ...ApiNextRequest } pendingApplications { ...ApiNextRequest } } }\n${REQUEST}`
  );
  return { invitations: viewer.pendingInvitations, applications: viewer.pendingApplications };
};

export const getRolePolicies = async (account: Account | 'anonymous', resource: string): Promise<RolePolicy[]> =>
  (await graphqlOk<{ rolePolicies: RolePolicy[] }>(account, `query ApiNextRolePolicies($resource: UUID!) { rolePolicies(resource: $resource) { role actorType minHolders maxHolders holders } }`, { resource })).rolePolicies;

export const getMembers = async (account: Account, resource: string, actorType?: string): Promise<Member[]> =>
  (
    await graphqlOk<{ members: { edges: { node: Member }[] } }>(
      account,
      `query ApiNextMembers($resource: UUID!, $actorType: String) { members(resource: $resource, actorType: $actorType) { edges { node { roles actor { id } } } } }`,
      { resource, actorType }
    )
  ).members.edges.map(edge => edge.node);

/** The caller's own standing towards an organisation. */
export const getOrganizationStanding = async (account: Account, organization: string): Promise<Standing> => {
  const { node } = await graphqlOk<{ node: { membership: { roles: string[]; status: Standing['status'] }; can: { privileges: string[] } } }>(
    account,
    `query ApiNextStanding($id: UUID!) { node(id: $id) { ... on Organization { membership { roles status } can { privileges } } } }`,
    { id: organization }
  );
  return { ...node.membership, privileges: node.can.privileges };
};
