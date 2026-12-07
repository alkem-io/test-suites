 
import { TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * PHOENIX GAP: innovation packs cannot be created or deleted through Phoenix's API. Phoenix serves only the minimal
 * pack face a template's scope answers (`type InnovationPack implements Node { id, entityType, about }`,
 * phoenix/internal/adapter/graphql/schema/boot.graphql:96-97) and lists packs through `library(filter: { itemType:
 * INNOVATION_PACK })`; there is no createInnovationPack / deleteInnovationPack mutation. Kept under the legacy names.
 */
const gap = (what: string): GraphqlResult<any> =>
  ({ data: undefined, error: { status: 0, errors: [{ message: `PHOENIX GAP: ${what} is not served`, code: 'UNAVAILABLE', path: [what] }] } }) as any;

export const createInnovationPack = async (
  _displayName: string,
  _nameID: string,
  _providerID: string,
  _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => gap('createInnovationPack');

export const deleteInnovationPack = async (_innovationPackId: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  gap('deleteInnovationPack');
