 
/**
 * Conversions and moves of spaces (legacy convertSpaceL1ToSpaceL0, convertSpaceL2ToSpaceL1, moveSpaceL1ToSpaceL0,
 * moveSpaceL1ToSpaceL2, moveSpaceL2ToSpaceL1).
 *
 * PHOENIX GAP: none of them is in Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql has no
 * convert* / move* space mutation). The signed design FC-SPACE-MOVE-ANY-DEPTH replaces the six legacy operations
 * with one `moveSpace(id, parent, account, autoInvite, message)` intent, which is not mounted yet. Each helper keeps
 * its name and signature and answers an error result (`code: 'PHOENIX_GAP'`) without calling the server, so callers
 * compile and can detect the gap.
 */
import { TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

export const CONVERSION_GAP =
  'spaces cannot be converted or moved (no convert*/move* mutation; FC-SPACE-MOVE-ANY-DEPTH signed, moveSpace not mounted)';

const gap = async (): Promise<GraphqlResult<never>> => ({
  error: { status: 0, errors: [{ message: `PHOENIX GAP: ${CONVERSION_GAP}`, code: 'PHOENIX_GAP' }] },
});

type MoveOptions = { autoInvite?: boolean; invitationMessage?: string };

export const convertSpaceL1ToSpaceL0 = (_spaceL1ID: string, _role: GraphqlActor = TestUser.GLOBAL_ADMIN) => gap();

export const convertSpaceL2ToSpaceL1 = (_spaceL2ID: string, _role: GraphqlActor = TestUser.GLOBAL_ADMIN) => gap();

export const moveSpaceL1ToSpaceL0 = (
  _spaceL1ID: string,
  _targetSpaceL0ID: string,
  _options?: MoveOptions,
  _role: GraphqlActor = TestUser.GLOBAL_ADMIN
) => gap();

export const moveSpaceL1ToSpaceL2 = (
  _spaceL1ID: string,
  _targetSpaceL1ID: string,
  _options?: MoveOptions,
  _role: GraphqlActor = TestUser.GLOBAL_ADMIN
) => gap();

export const moveSpaceL2ToSpaceL1 = (
  _spaceL2ID: string,
  _targetSpaceL1ID: string,
  _options?: MoveOptions,
  _role: GraphqlActor = TestUser.GLOBAL_ADMIN
) => gap();
