 
import { TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { phoenixGap } from '@functional-api/roleset/roles-request.params';

/**
 * Organisations can be created since phoenix develop 78226a9: use `createOrganization`, `setOrganizationVerification`,
 * `setSetting` and `parkActor` from the lib, as the organization*.it-spec.ts files do. These legacy-named helpers are
 * not re-pointed yet and still answer the gap result for the specs that are not ported. The legacy helper names are kept so dependent specs
 * compile; every call answers a PHOENIX_GAP failure.
 */
const GAP = 'organizations cannot be created (no createOrganization mutation)';

export const createOrganization = async (..._args: unknown[]) => phoenixGap<{ createOrganization: { id: string } }>(GAP);
export const deleteOrganization = async (..._args: unknown[]) => phoenixGap(GAP);
export const updateOrganization = async (..._args: unknown[]) => phoenixGap(GAP);
export const getOrganizationData = async (_organizationId: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => phoenixGap(GAP);
export const getOrganizations = async (_userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => phoenixGap(GAP);
export const updateOrganizationSettings = async (..._args: unknown[]) => phoenixGap(GAP);
export const verifyOrganizationManually = async (..._args: unknown[]) => phoenixGap(GAP);
