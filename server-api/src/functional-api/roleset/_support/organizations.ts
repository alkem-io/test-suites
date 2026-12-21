/**
 * Organisations for the role-set specs. Every organisation is created by a throwaway "organisation creator" (its
 * first associate and admin), so no shared persona is ever part of it and a case cannot be changed by another file.
 */
import {
  createOrganization,
  execute,
  invite,
  PlatformRole,
  readMembers,
  RequestEvent,
  respondToRequest,
  setRoles,
  TestUser,
  UniqueIDGenerator,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';

const ADMIN = TestUser.GLOBAL_ADMIN;
export const orgUid = (prefix = 'org') => `${prefix}${UniqueIDGenerator.getID()}`.toLowerCase();

export type Org = { id: string; name: string; admin: Person };

/** An organisation whose only person is `admin` (its creator: associate + admin). */
export const newOrganization = async (init: { domain?: string } = {}): Promise<Org> => {
  const admin = await platformUser('org-creator', PlatformRole.FEATURE_ORGANIZATION_CREATOR);
  const name = orgUid();
  const res = await createOrganization({ displayName: name, handle: name, ...init }, admin.actor);
  if (res.error) throw new Error(`createOrganization: ${JSON.stringify(res.error)}`);
  return { id: res.data!.createOrganization.node.id, name, admin };
};

/** A new user in the organisation with exactly `roles` (invited by its admin, accepted, then given the extra roles). */
export const personIn = async (org: Org, prefix: string, roles: string[] = ['associate']): Promise<Person> => {
  const user = await plainUser(prefix);
  const sent = (await invite(org.id, { actors: [user.id] }, org.admin.actor)).data?.invite[0] as any;
  if (sent?.outcome !== 'SENT') throw new Error(`invite to organisation: ${JSON.stringify(sent)}`);
  const accepted = await respondToRequest(sent.request.id, RequestEvent.ACCEPT, user.actor);
  if (accepted.error) throw new Error(`accept: ${JSON.stringify(accepted.error)}`);
  if (roles.some(r => r !== 'associate')) {
    const set = await setRoles(org.id, user.id, roles, org.admin.actor);
    if (set.error) throw new Error(`setRoles ${roles.join()}: ${JSON.stringify(set.error)}`);
  }
  return user;
};

/** The roles `subject` holds on `resource`, sorted ([] when it is not in). Read by the platform admin unless told. */
export const rolesOn = async (resource: string, subject: string, reader: GraphqlActor = ADMIN): Promise<string[]> =>
  [...((await readMembers(resource, reader)).data!.members.edges.find(e => e.node.actor.id === subject)?.node.roles ?? [])]
    .filter(r => r !== 'invitee')
    .sort();

export type OrgInviteOutcome = { outcome: string; request: { id: string } | null; noOrganizationAdmin: boolean };

/** Invites the organisation into a space; one outcome. */
export const inviteOrganization = async (space: string, org: string, roles: string[] = ['member'], actor: GraphqlActor = ADMIN) => {
  const res = await invite(space, { actors: [org], roles }, actor);
  if (res.error) throw new Error(`invite organisation: ${JSON.stringify(res.error)}`);
  return res.data!.invite[0] as OrgInviteOutcome;
};

/** The organisation is in the space with `roles`: invited by the platform admin, accepted by the organisation admin. */
export const organizationIn = async (space: string, org: Org, roles: string[] = ['member']) => {
  const sent = await inviteOrganization(space, org.id, roles);
  if (sent.outcome !== 'SENT') throw new Error(`organisation invitation: ${sent.outcome}`);
  const accepted = await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, org.admin.actor);
  if (accepted.error) throw new Error(`organisation accept: ${JSON.stringify(accepted.error)}`);
};

export type RequestRow = {
  id: string;
  state: string;
  roles: string[];
  email: string | null;
  message: string | null;
  language: string | null;
  actor: { id: string } | null;
  createdBy: { id: string } | null;
  availableEvents: string[];
  wouldJoin: { displayName: string; url: string }[] | null;
};

const REQUESTS = `query RoleSetRequests($id: UUID!, $state: RequestState) {
  requests(resource: $id, state: $state, first: 100) {
    edges { node { id state roles email message language actor { id } createdBy { id } availableEvents wouldJoin { displayName url } } }
  }
}`;

/**
 * The membership requests of a resource as `reader` is given them; an error is returned, not thrown. Without `state`
 * this is the default list, which leaves out cancelled and archived requests (server-go#204); naming a state reads those.
 */
export const requestsAs = async (
  resource: string,
  reader: GraphqlActor,
  state?: 'ARCHIVED' | 'CANCELLED',
): Promise<{ rows: RequestRow[]; error?: unknown }> => {
  const res = await execute<any, any>(REQUESTS as any, { id: resource, state }, reader);
  return { rows: (res.data?.requests.edges ?? []).map((e: any) => e.node), error: res.error };
};

export type PendingRow = { id: string; state: string; roles: string[]; resource: { id: string; entityType: string }; wouldJoin: { displayName: string; url: string }[] | null };

const PENDING = `query ViewerPending {
  viewer { pageStatus {
    pendingInvitations { id state roles resource { id entityType } wouldJoin { displayName url } }
    pendingApplications { id state roles resource { id entityType } wouldJoin { displayName url } }
  } }
}`;

/** What the viewer has to answer (invitations) and is waiting for (applications). */
export const pendingOf = async (viewer: GraphqlActor): Promise<{ invitations: PendingRow[]; applications: PendingRow[] }> => {
  const res = await execute<any, any>(PENDING as any, {}, viewer);
  if (res.error) throw new Error(`viewer pending: ${JSON.stringify(res.error)}`);
  const status = res.data.viewer.pageStatus;
  return { invitations: status.pendingInvitations ?? [], applications: status.pendingApplications ?? [] };
};
