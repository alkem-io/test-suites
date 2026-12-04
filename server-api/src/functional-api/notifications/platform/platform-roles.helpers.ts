import { PlatformRole, registerTestUser, setPlatformRoles, TestUser, unwrap, type TestUserAccount } from '@alkemio/tests-lib';

/**
 * Single-role platform holders for routing assertions: throwaway users, each granted exactly one platform role by
 * GLOBAL_ADMIN (`setPlatformRoles`), so muting one never touches a shared persona. `releaseHolders` takes the roles
 * back — a holder left with a role keeps receiving every routed mail of later runs.
 */
export type Holder = TestUserAccount & { role: string };

export const holderWithRole = async (role: string): Promise<Holder> => {
  const user = await registerTestUser({ prefix: `holder-${role}` });
  unwrap(await setPlatformRoles(user.id, [role], TestUser.GLOBAL_ADMIN), `grant ${role}`);
  return { ...user, role };
};

export const releaseHolders = async (holders: Holder[]) => {
  for (const h of holders.filter(Boolean)) await setPlatformRoles(h.id, [], TestUser.GLOBAL_ADMIN);
};

/** The roles none of the platform-admin mails is routed to (a sample of the legacy "never a recipient" list). */
export const NOT_ROUTED_ROLES = [
  PlatformRole.ROLES_ADMIN,
  PlatformRole.SETTINGS_ADMIN,
  PlatformRole.CONTENT_FULL_ACCESS,
  PlatformRole.FEATURE_BETA_TESTER,
];
