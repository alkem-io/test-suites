import {
  ensureVerifiedIdentity,
  PlatformRole,
  readViewer,
  setPlatformRoles,
  TestUser,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';

/**
 * workspace#027 — the single-role users, Phoenix-native. The legacy lib's `seedPlatformRoleUsers()` (bearer tokens,
 * `PlatformRolesAssignRoleToUser`) is gone; this area-local helper does the same with `setPlatformRoles` granted by
 * the admin (a roles-admin; Phoenix forbids self-assignment, never used on the admin itself).
 *
 * The legacy role names stay as keys (the specs and their expectations are written in them); each maps to its
 * Phoenix platform role.
 */
export const PLATFORM_ROLE_USERS = {
  PLATFORM_ROLES_ADMIN: ['platform.rolesadmin', PlatformRole.ROLES_ADMIN],
  PLATFORM_CONTENT_FULL_ACCESS: ['platform.contentfullaccess', PlatformRole.CONTENT_FULL_ACCESS],
  PLATFORM_RESOURCE_ADMIN: ['platform.resourceadmin', PlatformRole.RESOURCE_ADMIN],
  PLATFORM_SETTINGS_ADMIN: ['platform.settingsadmin', PlatformRole.SETTINGS_ADMIN],
  PLATFORM_OPERATIONS_ADMIN: ['platform.opsadmin', PlatformRole.OPERATIONS_ADMIN],
  PLATFORM_USERS_ADMIN: ['platform.usersadmin', PlatformRole.USERS_ADMIN],
  PLATFORM_SUPPORT: ['platform.support', PlatformRole.SUPPORT],
  PLATFORM_LICENSE_MANAGER: ['platform.licensemanager', PlatformRole.LICENSE_MANAGER],
  PLATFORM_SPACES_READER: ['platform.spacesreader', PlatformRole.SPACES_READER],
  PLATFORM_AUDIT_READER: ['platform.auditreader', PlatformRole.AUDIT_READER],
  FEATURE_BETA_TESTER: ['feature.betatester', PlatformRole.FEATURE_BETA_TESTER],
  FEATURE_VIRTUAL_ASSISTANT: ['feature.virtualassistant', PlatformRole.FEATURE_VIRTUAL_ASSISTANT],
  FEATURE_ORGANIZATION_CREATOR: ['feature.orgcreator', PlatformRole.FEATURE_ORGANIZATION_CREATOR],
  FEATURE_VC_CAMPAIGN: ['feature.vccampaign', PlatformRole.FEATURE_VC_CAMPAIGN],
} as const;

export type PlatformRoleName = keyof typeof PLATFORM_ROLE_USERS;

/**
 * PHOENIX GAP: spaces-reader needs a service profile on the target, and Phoenix has no mutation to set one, so
 * that user cannot be seeded; it is left out of every seeded set.
 */
export const UNSEEDABLE: ReadonlySet<PlatformRoleName> = new Set(['PLATFORM_SPACES_READER']);

export const PLATFORM_ROLE_NAMES = (Object.keys(PLATFORM_ROLE_USERS) as PlatformRoleName[]).filter(
  role => !UNSEEDABLE.has(role)
);

export const platformRoleEmail = (role: PlatformRoleName): string => `${PLATFORM_ROLE_USERS[role][0]}@alkem.io`;
export const phoenixRoleOf = (role: PlatformRoleName): string => PLATFORM_ROLE_USERS[role][1];
export const platformRoleActor = (role: PlatformRoleName): GraphqlActor => ({ email: platformRoleEmail(role) });

const SEED_ATTEMPTS = 3;

export type SeededPlatformRoleUsers = { userIds: Record<PlatformRoleName, string> };

/**
 * Makes every single-role user hold EXACTLY its one Phoenix role (granted by the admin, a roles-admin), and
 * refuses to continue if any holds anything else. Idempotent: one sign-in and one read per user once seeded.
 */
export const seedPlatformRoleUsers = async (): Promise<SeededPlatformRoleUsers> => {
  const userIds = {} as Record<PlatformRoleName, string>;
  const contaminated: string[] = [];
  for (const role of PLATFORM_ROLE_NAMES) {
    const email = platformRoleEmail(role);
    const wanted = phoenixRoleOf(role);
    // Several workers seed these shared users at the same moment, and the loser of a race is answered CONFLICT (the
    // grant) or 404 (the verification). Every step is idempotent, so a lost race is settled by doing the user again.
    const seedOne = async (): Promise<{ id: string; platformRoles: string[] }> => {
      const [first, last] = PLATFORM_ROLE_USERS[role][0].split('.');
      await ensureVerifiedIdentity(email, { first, last });
      let viewer = must(await readViewer({ email }), `viewer of ${email}`).viewer;
      if (viewer.platformRoles.length !== 1 || viewer.platformRoles[0] !== wanted) {
        must(await setPlatformRoles(viewer.id, [wanted], TestUser.GLOBAL_ADMIN), `grant ${wanted} to ${email}`);
        viewer = must(await readViewer({ email }), `viewer of ${email}`).viewer;
      }
      return viewer;
    };
    let viewer: { id: string; platformRoles: string[] } | undefined;
    for (let attempt = 1; viewer === undefined; attempt += 1) {
      try {
        viewer = await seedOne();
      } catch (error) {
        if (attempt === SEED_ATTEMPTS) throw error;
      }
    }
    userIds[role] = viewer.id;
    if (viewer.platformRoles.length !== 1 || viewer.platformRoles[0] !== wanted) {
      contaminated.push(`${email} holds [${viewer.platformRoles.join(', ')}]`);
    }
  }
  if (contaminated.length > 0) {
    throw new Error(
      'platform-role users: every test user must hold EXACTLY its one role.\n  ' + contaminated.join('\n  ')
    );
  }
  return { userIds };
};
