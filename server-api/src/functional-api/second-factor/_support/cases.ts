import { afterEach, inject } from 'vitest';
import type { GraphqlActor } from '@alkemio/tests-lib';
import { createThrowawayUser, deleteThrowawayUsers, type ThrowawayUser } from './throwaway';
import type { RoleUser, SecondFactorRunContext } from './global-setup';

/** A single-role user of the run (seeded once by the project's global setup), signed in on first use. */
export type RoleActor = RoleUser & { actor: GraphqlActor };

/** The run's single-role users: Platform Support, Users Admin, Settings Admin and Audit Reader. */
export const roleUsers = (): Record<keyof SecondFactorRunContext['users'], RoleActor> => {
  const users = inject('secondFactor').users;
  const withActor = (user: RoleUser): RoleActor => ({ ...user, actor: { email: user.email } });
  return {
    support: withActor(users.support),
    usersAdmin: withActor(users.usersAdmin),
    settingsAdmin: withActor(users.settingsAdmin),
    auditReader: withActor(users.auditReader),
  };
};

/**
 * Wires a spec file's cases: every identity a case makes through the returned function is removed (platform user,
 * sessions and Kratos identity) after it.
 *
 * Phoenix: nothing clears the login proxy's counters between cases. The harness cannot reach them, and it does not
 * need to: a successful password sign-in clears the runner's address (server-go deploy/dev/kratos/hooks.json), and
 * every case signs in more often than it sends a wrong code.
 */
export const secondFactorCases = (): ((tag: string) => Promise<ThrowawayUser>) => {
  const made: ThrowawayUser[] = [];
  afterEach(async () => {
    await deleteThrowawayUsers(made.splice(0).reverse());
  });
  return async tag => {
    const user = await createThrowawayUser(tag);
    made.push(user);
    return user;
  };
};
