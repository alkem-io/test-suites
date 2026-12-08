 
import { TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * PHOENIX GAP: innovation hubs cannot be created or deleted through Phoenix's API — no createInnovationHub /
 * deleteInnovationHub mutation (schema: a hub is a HOMEPAGE-kind space with a `subdomain`, served read-only via
 * `library(itemType: INNOVATION_HUB)` and `HostedResources.homepages`). Both helpers answer an error result
 * without calling the server, so callers can detect the gap (`error.errors[0].code === 'PHOENIX_GAP'`).
 */
const gap = (what: string): GraphqlResult<never> => ({
  error: { status: 0, errors: [{ message: `PHOENIX GAP: ${what}`, code: 'PHOENIX_GAP' }] },
});

export const createInnovationHub = async (_accountID: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  gap('innovation hubs cannot be created (no createInnovationHub mutation)');

export const deleteInnovationHub = async (_ID: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  gap('innovation hubs cannot be deleted (no deleteInnovationHub mutation)');
