 
import {
  execute,
  registerTestUser,
  resolveUrl,
  setSetting,
  TestUser,
  UniqueIDGenerator,
  updateActor,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';
import { phoenixGap, rememberActor } from '@functional-api/roleset/roles-request.params';

/**
 * Users over Phoenix. A user exists once its Kratos identity registers and verifies (core captures it); there is no
 * admin `createUser` and no deletion (PHOENIX GAP). Reads go through `node(id)` on the User face.
 */

export type PhoenixUser = {
  id: string;
  handle: string;
  /** Legacy name of `handle`. */
  nameID: string;
  url: string | null;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  settings: Record<string, any> | null;
  profile: { displayName: string; description: string | null; tagline: string | null; location: unknown };
  accountId: string | null;
};

const USER = `query PhoenixUser($id: UUID!) {
  node(id: $id) {
    id
    ... on User {
      handle url firstName lastName email settings
      about { displayName description tagline location }
      account { id }
    }
  }
}`;

type UserNode = {
  id: string;
  handle?: string;
  url?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  settings?: Record<string, any> | null;
  about?: { displayName: string; description: string | null; tagline: string | null; location: unknown } | null;
  account?: { id: string } | null;
};

const toUser = (n: UserNode): PhoenixUser => ({
  id: n.id,
  handle: n.handle ?? '',
  nameID: n.handle ?? '',
  url: n.url ?? null,
  email: n.email ?? null,
  firstName: n.firstName ?? null,
  lastName: n.lastName ?? null,
  settings: n.settings ?? null,
  profile: {
    displayName: n.about?.displayName ?? '',
    description: n.about?.description ?? null,
    tagline: n.about?.tagline ?? null,
    location: n.about?.location ?? null,
  },
  accountId: n.account?.id ?? null,
});

/** The user `userId` as `userRole` sees it (`user` null when it cannot be read). */
export const getUserData = async (
  userId: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<{ user: PhoenixUser | null }>> => {
  const res = await execute<{ node: UserNode | null }, { id: string }>(USER, { id: userId }, userRole);
  if (res.error) return { error: res.error };
  return { data: { user: res.data.node ? toUser(res.data.node) : null } };
};

/** The user at `/user/<nameId>` (legacy nameID = Phoenix handle). */
export const getUserByNameId = async (nameId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const resolved = await resolveUrl(`/user/${nameId}`, userRole);
  if (resolved.error) return resolved;
  const id = resolved.data.resolve.node?.id;
  if (!id || resolved.data.resolve.node?.entityType !== 'user') return { data: { user: null } } as GraphqlResult<{ user: PhoenixUser | null }>;
  return getUserData(id, userRole);
};

/**
 * Registers and verifies a user through Kratos (core captures it) and returns its id. The user's session is
 * remembered for the role helpers (accepting invitations).
 */
export const registerVerifiedUser = async (email: string, firstName: string, lastName: string): Promise<string> => {
  const user = await registerTestUser({ email, name: { first: firstName, last: lastName } });
  rememberActor(user.id, { session: user.session });
  return user.id;
};

/** Users are never deleted in Phoenix, so a "re-registration" has nothing to do. */
export const reregisterUser = async (_email: string, _firstName: string, _lastName: string) => undefined;

export const getDefaultUserData = () => {
  const uniqueId = UniqueIDGenerator.getID();
  return {
    firstName: `fn${uniqueId}`,
    lastName: `ln${uniqueId}`,
    email: `user-email-${uniqueId}@alkem.io`,
  };
};

export type CreatedUserData = PhoenixUser;

/**
 * Phoenix has no admin `createUser`: a user is created by Kratos self-registration + verification. This registers a
 * throwaway user with the given names/address and returns it as `createUser`.
 */
export const createUser = async (
  options: { firstName?: string; lastName?: string; email?: string } = {},
  _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<{ createUser: PhoenixUser }>> => {
  const input = { ...getDefaultUserData(), ...options };
  const id = await registerVerifiedUser(input.email, input.firstName, input.lastName);
  const read = await getUserData(id);
  if (read.error) return { error: read.error };
  return { data: { createUser: read.data.user as PhoenixUser } };
};

export const createUserDataOrFail = async (
  options: { firstName?: string; lastName?: string; email?: string } = {},
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<PhoenixUser> => {
  const res = await createUser(options, userRole);
  if (res.error) throw new Error(`createUser failed: ${JSON.stringify(res.error)}`);
  return res.data.createUser;
};

/** Updates the user's About (`updateActor`). Phoenix has no phone field on the user (legacy `phone` is ignored). */
export const updateUser = (
  updateUserId: string,
  _phoneUser: string,
  profileData?: { location?: { country?: string; city?: string }; description?: string; displayName?: string; tagline?: string },
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => updateActor(updateUserId, { about: profileData }, userRole);

/** PHOENIX GAP: users cannot be deleted. */
export const deleteUser = async (_userId: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  phoenixGap('users cannot be deleted (no deleteUser mutation)');

/**
 * Sets user settings (`setSettings(id, namespace, name, value)`). `settings` maps `<namespace>.<name>` (or
 * `{ <namespace>: { <name>: value } }`) to values; the namespace is Phoenix's (e.g. `core`).
 */
export const updateUserSettings = async (
  userID: string,
  settings: Record<string, any>,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  let last: GraphqlResult<unknown> = { data: null };
  for (const [namespace, values] of Object.entries(settings)) {
    for (const [name, value] of Object.entries(values as Record<string, unknown>)) {
      last = await setSetting(userID, namespace, name, value, userRole);
      if (last.error) return last;
    }
  }
  return last;
};
