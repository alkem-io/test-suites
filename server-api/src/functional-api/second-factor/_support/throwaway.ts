import {
  invite,
  PlatformRole,
  registerTestUser,
  RequestEvent,
  respondToRequest,
  setPlatformRoles,
  TestUser,
  UniqueIDGenerator,
  type GraphqlActor,
  type Session,
} from '@alkemio/tests-lib';
import { createOrganization, parkActor, ParkMode } from '@alkemio/tests-lib/domain/organizations';
import { setOrganizationRule } from './graphql';

/**
 * Identities and organisations each case creates for itself and removes afterwards: no shared persona is ever
 * enrolled, covered or reset.
 */
export type ThrowawayUser = {
  email: string;
  identityId: string;
  userId: string;
  /**
   * The session of the password sign-in the user was registered with — made before any factor was enrolled, so it
   * holds no second step. A real sign-in: the rule evaluates it like any other.
   */
  session: Session;
  /** `session` as a GraphQL actor. */
  actor: GraphqlActor;
  /** Never set: Phoenix has no bearer token. Declared only so the unported subscription-cost.measure.ts compiles. */
  token?: undefined;
};

/**
 * A Kratos identity (self-service registration, address verified through the mailed link, harness password) and the
 * platform user core creates for it, signed in once with the password.
 */
export const createThrowawayUser = async (tag: string): Promise<ThrowawayUser> => {
  const user = await registerTestUser({ prefix: `sf-${tag}`, name: { first: 'Second', last: `Factor ${tag}` } });
  return {
    email: user.email,
    identityId: user.identityId,
    userId: user.id,
    session: user.session,
    actor: { session: user.session },
  };
};

/**
 * Removes the user the way Phoenix does: the actor is parked by a platform admin, which ends its sessions and removes
 * its sign-in identity.
 */
export const deleteThrowawayUser = async (user: Pick<ThrowawayUser, 'userId'>): Promise<void> => {
  const parked = await parkActor(user.userId, TestUser.GLOBAL_ADMIN);
  if (parked.error) {
    throw new Error(`second-factor: remove user ${user.userId} failed: ${JSON.stringify(parked.error)}`);
  }
};

/** Removes every user in `users`, attempting each even when one fails, then rethrows the first failure. */
export const deleteThrowawayUsers = async (users: (Pick<ThrowawayUser, 'userId'> | undefined)[]): Promise<void> => {
  const failures: unknown[] = [];
  for (const user of users) {
    if (user) await deleteThrowawayUser(user).catch(error => failures.push(error));
  }
  if (failures.length > 0) throw failures[0];
};

export type ThrowawayOrganization = { id: string };

/**
 * Makes `user` an associate of `organizationId` the only way Phoenix allows: the organisation's admin invites, the
 * user accepts. Throws when either step is refused.
 */
export const joinAsAssociate = async (
  organizationId: string,
  user: ThrowawayUser,
  admin: GraphqlActor
): Promise<void> => {
  const sent = await invite(organizationId, { actors: [user.userId] }, admin);
  const outcome = sent.data?.invite[0];
  if (!outcome?.request || outcome.outcome !== 'SENT') {
    throw new Error(`second-factor: invite ${user.email} failed: ${JSON.stringify(sent.error ?? outcome)}`);
  }
  const accepted = await respondToRequest(outcome.request.id, RequestEvent.ACCEPT, user.actor);
  if (accepted.error) {
    throw new Error(`second-factor: ${user.email} could not accept: ${JSON.stringify(accepted.error)}`);
  }
};

/**
 * Runs `fn` on an organisation `admin` creates (and so administers, as its admin and associate), with each of
 * `associates` as its associate, and removes it afterwards. `admin` holds Feature Organization Creator only while the
 * organisation is created: that role is none of the platform rule's roles, and it is taken back at once.
 */
export const withThrowawayOrganization = async <T>(
  people: { admin: ThrowawayUser; associates: ThrowawayUser[] },
  fn: (organization: ThrowawayOrganization) => Promise<T>
): Promise<T> => {
  const granted = await setPlatformRoles(
    people.admin.userId,
    [PlatformRole.FEATURE_ORGANIZATION_CREATOR],
    TestUser.GLOBAL_ADMIN
  );
  if (granted.error) {
    throw new Error(`second-factor: grant Feature Organization Creator failed: ${JSON.stringify(granted.error)}`);
  }
  const name = `sf-${UniqueIDGenerator.getID()}`.toLowerCase();
  const created = await createOrganization({ displayName: `Second factor ${name}` }, people.admin.actor, name);
  const released = await setPlatformRoles(people.admin.userId, [], TestUser.GLOBAL_ADMIN);
  const id = created.data?.createOrganization.node.id;
  if (!id) throw new Error(`second-factor: create organisation failed: ${JSON.stringify(created.error)}`);
  const organization = { id };
  let result: T;
  let removed: Awaited<ReturnType<typeof parkActor>>;
  try {
    if (released.error) {
      throw new Error(`second-factor: Feature Organization Creator was not taken back: ${JSON.stringify(released.error)}`);
    }
    for (const associate of people.associates) {
      await joinAsAssociate(organization.id, associate, people.admin.actor);
    }
    result = await fn(organization);
  } finally {
    // The rule goes off with the organisation; switching it off first leaves no covered member if the removal fails.
    await setOrganizationRule(organization.id, false, people.admin.actor).catch(() => undefined);
    // An organisation has no data-kept removal any more: it is deleted for good (server-go#166, v1.5.0).
    removed = await parkActor(organization.id, TestUser.GLOBAL_ADMIN, ParkMode.SCRUB);
  }
  // Reported only when `fn` passed: a throw from `finally` would hide its error.
  if (removed.error) {
    throw new Error(`second-factor: remove organisation ${organization.id} failed: ${JSON.stringify(removed.error)}`);
  }
  return result;
};
