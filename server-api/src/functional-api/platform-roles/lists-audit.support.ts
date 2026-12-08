/**
 * What the holder-list, audit and role-integrity specs share on Phoenix: the run's single-role users as lib actors
 * (cookie sessions by e-mail, seeded by `_support/global-setup.ts`) and the two generic answers every refusal is
 * pinned to.
 */
import { errorCode, execute, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';
import { inject } from 'vitest';
import { PLATFORM_ROLES } from './capabilities.data';
import type { PlatformRole } from './capabilities.data';
import { phoenixPlatformRole } from '../platform/authorization-platform-mutation';

/** `PLATFORM_SUPPORT` → `support`, `FEATURE_BETA_TESTER` → `feature-beta-tester`. */
export const slug = phoenixPlatformRole;

/** The 14 target roles under their Phoenix names. */
export const ROLE_SLUGS: readonly string[] = PLATFORM_ROLES.map(slug);

/** A role whose single-role user the run could not seed (see `global-setup.ts`); its cases are skipped. */
export const unseeded = (role: PlatformRole): string | undefined => {
  const ctx = inject('platformRoles');
  return ctx.emails[role] ? undefined : (ctx.unseeded[role] ?? 'not seeded');
};

/** The run's single-role user of `role`, as a lib actor. */
export const roleUser = (role: PlatformRole): GraphqlActor => {
  const email = inject('platformRoles').emails[role];
  if (!email) throw new Error(`${role} has no seeded user: ${unseeded(role)}`);
  return { email };
};

export const roleUserId = (role: PlatformRole): string => inject('platformRoles').userIds[role];

/**
 * A caller without the privilege is answered FORBIDDEN or NOT_FOUND with a generic message (FC-D36: where the
 * privilege also hides the thing, the answer is not-found).
 */
export const REFUSED = ['FORBIDDEN', 'NOT_FOUND'];

/** The first error code of a result, or `allowed`. */
export const answer = (result: GraphqlResult<unknown>): string => errorCode(result) ?? 'allowed';

const VIEWER = 'query PlatformRolesViewer { viewer { platformRoles platformPrivileges } }';
type Viewer = { viewer: { platformRoles: string[]; platformPrivileges: string[] } };

/** What `actor` holds on the platform: its own platform roles and its allowed privileges there. */
export const platformAccessOf = async (actor: GraphqlActor): Promise<{ roles: string[]; privileges: string[] }> => {
  const res = await execute<Viewer, Record<string, never>>(VIEWER, {}, actor);
  if (res.error) throw new Error(`viewer: ${JSON.stringify(res.error)}`);
  return { roles: [...res.data.viewer.platformRoles].sort(), privileges: [...res.data.viewer.platformPrivileges].sort() };
};
