 
// PHOENIX GAP — the legacy-server calls the account-deletion walks are written
// against, and which Phoenix does not serve:
//
//   - there is no user deletion mutation (`deleteUser`); `deletePreflight(id)`
//     exists (admin.graphql) but nothing acts on it;
//   - the phoenix client's Danger Zone (`AccountDangerZone.tsx` →
//     `useDeleteAccount.ts`) still sends the LEGACY `AccountDeletionPreflight`
//     query and `deleteUser` mutation from `@/core/apollo/generated` (CLIENT GAP);
//   - no bearer tokens (`getUserToken`), no BFF session fabrication
//     (`findBffSessionIdBySub`, `ageBffSessionCreatedAt`), no legacy role /
//     notification / privilege reads.
//
// Each name keeps its legacy signature (loosely typed) so the walks keep
// compiling unchanged for the day Phoenix serves account deletion; calling one
// throws. Every spec that reaches one is skipped at describe level with
// `PHOENIX GAP:`.

import type { GraphqlResult } from '@alkemio/tests-lib';

/** A legacy lib call's result: a lib `GraphqlResult` of an untyped legacy payload. */
type LegacyCall = (...args: any[]) => Promise<GraphqlResult<any>>;

const gap = (name: string) => (..._args: unknown[]): any => {
  throw new Error(`PHOENIX GAP: ${name} is not served by Phoenix (no user deletion / legacy-only API)`);
};

export const assignPlatformRole: LegacyCall = gap('assignPlatformRole');
export const removePlatformRoleFromUser: LegacyCall = gap('removePlatformRoleFromUser');
export const assignRoleToUser: LegacyCall = gap('assignRoleToUser');
export const createContributionOnCallout: LegacyCall = gap('createContributionOnCallout');
export const createSpaceOnAccount: LegacyCall = gap('createSpaceOnAccount');
export const deleteSpace: LegacyCall = gap('deleteSpace');
export const deleteUser: LegacyCall = gap('deleteUser');
export const getUserToken: (...args: any[]) => Promise<string> = gap('getUserToken');
export const introspectEnumValues: (...args: any[]) => Promise<any> = gap('introspectEnumValues');
export const provisionTestIdentities: LegacyCall = gap('provisionTestIdentities');
export const readMyNotifications: LegacyCall = gap('readMyNotifications');
export const readMyPlatformRoles: LegacyCall = gap('readMyPlatformRoles');
export const readMyPrivileges: LegacyCall = gap('readMyPrivileges');
export const readMyUser: LegacyCall = gap('readMyUser');
export const readMyUserSettings: LegacyCall = gap('readMyUserSettings');
export const updateUserSettings: LegacyCall = gap('updateUserSettings');
export const readUserAccount: LegacyCall = gap('readUserAccount');
export const readMyAccountDeletionCanDelete: LegacyCall = gap('readMyAccountDeletionCanDelete');
export const findUsersPaginated: LegacyCall = gap('findUsersPaginated');
export const registerVerifiedUser: (...args: any[]) => Promise<any> = gap('registerVerifiedUser');
export const seedPlatformRoleUsers: (...args: any[]) => Promise<any> = gap('seedPlatformRoleUsers');
export const findBffSessionIdBySub: LegacyCall = gap('findBffSessionIdBySub');
export const ageBffSessionCreatedAt: LegacyCall = gap('ageBffSessionCreatedAt');
export const decodeJwtPayloadUnsafe: (...args: any[]) => any = gap('decodeJwtPayloadUnsafe');

/** Legacy enums, kept as plain string maps. */
export const AuthorizationPrivilege = { Update: 'UPDATE', Read: 'READ' } as const;
export const CalloutContributionType = { Post: 'POST' } as const;
export const NotificationEvent = { PlatformAdminUserProfileRemoved: 'PLATFORM_ADMIN_USER_PROFILE_REMOVED' } as const;
export const RoleName = { Member: 'member', Lead: 'lead', Admin: 'admin', FeatureBetaTester: 'feature-beta-tester' } as const;
export type RoleName = (typeof RoleName)[keyof typeof RoleName];
export type PlatformRoleName = string;
