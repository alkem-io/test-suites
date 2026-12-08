/**
 * Throwaway users for cases that need "a user with exactly this platform role" or "a user with no role at all".
 * Each call registers a new user, so a case never depends on what another case did to a shared persona.
 */
import { registerTestUser, setPlatformRoles, TestUser, type GraphqlActor, type TestUserAccount } from '@alkemio/tests-lib';

export type Person = TestUserAccount & { actor: GraphqlActor };

const withActor = (user: TestUserAccount): Person => ({ ...user, actor: { session: user.session } });

/** A registered user who holds no platform role. */
export const plainUser = async (prefix: string): Promise<Person> => withActor(await registerTestUser({ prefix }));

/**
 * Users this file gave a platform role to. A role holder left behind keeps receiving the platform's admin mail (one
 * sign-up mails every Users Admin, one public space every Support and License Manager), so leftovers from earlier
 * files multiply the mail of every later one and put the server's single mail worker far behind.
 */
const holders = new Set<string>();

/** A registered user who holds exactly the given platform roles. Released after the file (setupTests.ts). */
export const platformUser = async (prefix: string, ...roles: string[]): Promise<Person> => {
  const user = withActor(await registerTestUser({ prefix }));
  const res = await setPlatformRoles(user.id, roles, TestUser.GLOBAL_ADMIN);
  if (res.error) throw new Error(`setPlatformRoles ${roles.join(',')}: ${JSON.stringify(res.error)}`);
  if (roles.length) holders.add(user.id);
  return user;
};

/** Takes the platform roles back from every user `platformUser` made since the last call. Never throws. */
export const releasePlatformUsers = async (): Promise<void> => {
  const ids = [...holders];
  holders.clear();
  // A user deleted by its own test answers an error here; that is fine.
  await Promise.all(ids.map(id => setPlatformRoles(id, [], TestUser.GLOBAL_ADMIN).catch(() => undefined)));
};
