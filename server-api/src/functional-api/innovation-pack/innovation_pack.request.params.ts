 
import { TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * LEGACY-NAMED PLACEHOLDERS, not a server gap (re-checked 2026-12-14 on server-go develop 3f4861a). Packs CAN be
 * created and deleted on server-go: `createCatalogue(input)` and `deleteCatalogue(id)`
 * (server-go internal/adapter/graphql/schema/catalogue_writes.graphql), wrapped by the lib as
 * `createInnovationPack(account, displayName, actor)` and `deleteCatalogue(id, actor)` (lib/src/domain/admin.ts) and
 * used by the innovation-pack specs beside this file. The two functions below keep the legacy signatures
 * (display name, nameID, provider) and still answer an error without calling the server; their only caller is the
 * seeding script innovation-pack-with-templates.ts. No spec depends on them.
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
