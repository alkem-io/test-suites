/**
 * Throwaway users for cases that need "a user with exactly this platform role" or "a user with no role at all".
 * Each call registers a new user, so a case never depends on what another case did to a shared persona.
 */
import { registerTestUser, setPlatformRoles, TestUser, type GraphqlActor, type TestUserAccount } from '@alkemio/tests-lib';

export type Person = TestUserAccount & { actor: GraphqlActor };

const withActor = (user: TestUserAccount): Person => ({ ...user, actor: { session: user.session } });

/** A registered user who holds no platform role. */
export const plainUser = async (prefix: string): Promise<Person> => withActor(await registerTestUser({ prefix }));

/** A registered user who holds exactly the given platform roles. */
export const platformUser = async (prefix: string, ...roles: string[]): Promise<Person> => {
  const user = withActor(await registerTestUser({ prefix }));
  const res = await setPlatformRoles(user.id, roles, TestUser.GLOBAL_ADMIN);
  if (res.error) throw new Error(`setPlatformRoles ${roles.join(',')}: ${JSON.stringify(res.error)}`);
  return user;
};
