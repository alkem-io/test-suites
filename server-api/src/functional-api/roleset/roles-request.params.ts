import {
  invite,
  joinSpace,
  readMembers,
  readViewer,
  respondToRequest,
  RequestEvent,
  setRoles,
  TestUser,
  TestUserManager,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Space roles over Phoenix (`setRoles(resource, actor, roles)` on the space; a space's role set IS the space, so the
 * legacy `roleSetID` arguments below take the space id).
 *
 * How Phoenix grants a role (roleset knowledge RS-03, membership.ts):
 * - a subspace: a direct grant (`setRoles`) for a member of the parent;
 * - a top-level space: `member` only by join / apply + approve / invite + accept — a direct grant to a non-member is
 *   FORBIDDEN. `assignRoleToUser` therefore falls back to invite + accept when it knows how to act as the subject (a
 *   persona, or a user registered with `rememberActor`).
 */

export const RoleName = { Member: 'member', Lead: 'lead', Admin: 'admin' } as const;
export type RoleName = (typeof RoleName)[keyof typeof RoleName];

/** A failure result for a capability Phoenix does not serve (keeps callers' `{ data } | { error }` handling). */
export const phoenixGap = <T = never>(what: string): GraphqlResult<T> => ({
  error: { status: 0, errors: [{ message: `PHOENIX GAP: ${what}`, code: 'PHOENIX_GAP' }] },
});

const knownActors = new Map<string, GraphqlActor>();

/** Lets the role helpers act as a non-persona user (to accept an invitation on a top-level space). */
export const rememberActor = (userId: string, actor: GraphqlActor) => knownActors.set(userId, actor);

const actorOf = (userId: string): GraphqlActor | undefined => {
  const known = knownActors.get(userId);
  if (known) return known;
  const persona = Object.values(TestUserManager.users).find(u => u.id === userId);
  return persona?.persona;
};

/** The roles `userId` holds on `spaceId` (read as the platform admin). */
export const rolesOf = async (spaceId: string, userId: string): Promise<string[]> => {
  const res = await readMembers(spaceId, TestUser.GLOBAL_ADMIN);
  return res.data?.members.edges.find(e => e.node.actor.id === userId)?.node.roles ?? [];
};

const userRoles = (held: string[]) => held.filter(r => r === 'member' || r === 'lead' || r === 'admin');

/**
 * Gives `userID` `role` on the space `roleSetID`, acting as `userRole`. A member gets the role added by `setRoles`;
 * a non-member gets `member` (+ role) by `setRoles` (subspace) or, when that is refused and the subject can act, by
 * invitation + acceptance (top-level space).
 */
export const assignRoleToUser = async (
  userID: string,
  roleSetID: string,
  role: RoleName | string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<unknown>> => {
  const held = await rolesOf(roleSetID, userID);
  const wanted = [...new Set([...held, RoleName.Member, role])];
  const direct = await setRoles(roleSetID, userID, wanted, userRole);
  if (!direct.error || held.includes(RoleName.Member)) return direct;
  const subject = actorOf(userID);
  if (!subject) return direct;
  const sent = await invite(roleSetID, { actors: [userID], roles: role === RoleName.Member ? [] : [role] }, userRole);
  if (sent.error) return sent;
  const request = sent.data.invite[0]?.request;
  if (!request) return direct;
  return respondToRequest(request.id, RequestEvent.ACCEPT, subject);
};

export const assignRoleToUserExtendedData = assignRoleToUser;

/** Removes `role` from `userID` on the space; removing `member` removes every role (and the subspace roles, FC-C5). */
export const removeRoleFromUser = async (
  userID: string,
  roleSetID: string,
  role: RoleName | string = RoleName.Member,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<unknown>> => {
  const held = await rolesOf(roleSetID, userID);
  const wanted = role === RoleName.Member ? [] : held.filter(r => r !== role);
  return setRoles(roleSetID, userID, wanted, userRole);
};

export const removeRoleFromUserExtendedData = removeRoleFromUser;

/** The viewer joins the space (open membership policy). */
export const joinRoleSet = async (roleSetID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const viewer = await readViewer(userRole);
  const actorId = viewer.data?.viewer.actor?.id;
  if (!actorId) {
    return { error: viewer.error ?? { status: 0, errors: [{ message: 'the caller has no actor', code: 'UNAUTHENTICATED' }] } };
  }
  return joinSpace(roleSetID, actorId, userRole);
};

/** PHOENIX GAP: organizations cannot be created, so they cannot be given roles. */
const orgGap = async (...args: unknown[]) =>
  phoenixGap(`organizations cannot be created (no createOrganization mutation); called with ${args.length} arguments`);
export const assignRoleToOrganization = orgGap;
export const removeRoleFromOrganization = orgGap;

export { userRoles };
