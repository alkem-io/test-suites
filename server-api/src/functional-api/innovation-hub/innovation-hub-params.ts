 
import { TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * Legacy-named hub helpers. Hubs can be created and deleted on Phoenix since develop 78226a9 —
 * `createInnovationHub(account, { displayName, subdomain })` and `deleteCatalogue(id)` in the lib; the specs
 * innovation-hub-lifecycle and innovation-hub-delete use those. The two helpers below keep the legacy signatures,
 * which carry no name or subdomain, and still answer the gap result; nothing calls them.
 */
const gap = (what: string): GraphqlResult<never> => ({
  error: { status: 0, errors: [{ message: `PHOENIX GAP: ${what}`, code: 'PHOENIX_GAP' }] },
});

export const createInnovationHub = async (_accountID: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  gap('innovation hubs cannot be created (no createInnovationHub mutation)');

export const deleteInnovationHub = async (_ID: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  gap('innovation hubs cannot be deleted (no deleteInnovationHub mutation)');
