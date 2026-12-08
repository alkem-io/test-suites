import { readViewer, setPlatformRoles, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { readOrganizationProfile, resolveUrl, type OrganizationProfileRead } from '@alkemio/tests-lib/domain/orgmisc';
import { must } from '../helpers/lib-actor.helper';

/**
 * Phoenix reads and grants for the organisation walks of us3 (an organisation created from User Settings). Kept
 * beside the spec: `profile-editing.helpers.ts` still carries the PHOENIX GAP stand-ins of the time Phoenix could
 * not create organisations, and belongs to the other walks of this area.
 */

/** The platform roles the user holds, as the user's own `viewer` read reports them (lowercase Phoenix names). */
export const platformRolesOf = async (actor: GraphqlActor): Promise<string[]> =>
  must(await readViewer(actor), 'viewer').viewer.platformRoles;

/** Sets the user's platform roles as the platform admin (a roles-admin; Phoenix forbids self-assignment). */
export const grantPlatformRoles = async (userId: string, roles: string[]): Promise<void> => {
  must(await setPlatformRoles(userId, roles, TestUser.GLOBAL_ADMIN), `setPlatformRoles(${roles.join('+')})`);
};

/** The id behind an organisation handle (legacy nameID), read by the platform admin; null when nothing resolves. */
export const organizationIdByHandle = async (handle: string): Promise<string | null> => {
  const node = (await resolveUrl(`/organization/${handle}`, TestUser.GLOBAL_ADMIN)).data?.resolve?.node;
  return node && node.entityType.toLowerCase() === 'organization' ? node.id : null;
};

export type OrganizationRecord = NonNullable<OrganizationProfileRead['node']>;

/** The organisation as the server holds it (platform admin read): identity, text, tags and its links (references). */
export const organizationRecord = async (id: string): Promise<OrganizationRecord> => {
  const node = must(await readOrganizationProfile(id, TestUser.GLOBAL_ADMIN), `organization record ${id}`).node;
  if (!node?.handle) throw new Error(`organization record ${id}: no organisation answered`);
  return node;
};
