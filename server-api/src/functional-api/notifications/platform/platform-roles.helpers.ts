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

/**
 * The name a platform role is shown by in a notification (NTF-23: "shows the role by its name", a label and never the
 * raw slug). The table is the legacy one (server `src/platform/platform-role/platform.role.display.labels.ts`), written
 * out here so that it does not follow whatever the server under test happens to render.
 */
export const ROLE_LABEL: Record<PlatformRole, string> = {
  [PlatformRole.ROLES_ADMIN]: 'Platform Roles Admin',
  [PlatformRole.OPERATIONS_ADMIN]: 'Platform Operations Admin',
  [PlatformRole.USERS_ADMIN]: 'Platform Users Admin',
  [PlatformRole.SETTINGS_ADMIN]: 'Platform Settings Admin',
  [PlatformRole.RESOURCE_ADMIN]: 'Platform Resource Admin',
  [PlatformRole.CONTENT_FULL_ACCESS]: 'Platform Content Full Access',
  [PlatformRole.SUPPORT]: 'Platform Support',
  [PlatformRole.LICENSE_MANAGER]: 'Platform License Manager',
  [PlatformRole.SPACES_READER]: 'Platform Spaces Reader',
  [PlatformRole.AUDIT_READER]: 'Platform Audit Reader',
  [PlatformRole.FEATURE_BETA_TESTER]: 'Feature Beta Tester',
  [PlatformRole.FEATURE_VIRTUAL_ASSISTANT]: 'Feature Virtual Assistant',
  [PlatformRole.FEATURE_ORGANIZATION_CREATOR]: 'Feature Organization Creator',
  [PlatformRole.FEATURE_VC_CAMPAIGN]: 'Feature VC Campaign',
};

/** The roles none of the platform-admin mails is routed to (a sample of the legacy "never a recipient" list). */
export const NOT_ROUTED_ROLES = [
  PlatformRole.ROLES_ADMIN,
  PlatformRole.SETTINGS_ADMIN,
  PlatformRole.CONTENT_FULL_ACCESS,
  PlatformRole.FEATURE_BETA_TESTER,
];
