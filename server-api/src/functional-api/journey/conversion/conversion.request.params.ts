/**
 * Conversions and moves of spaces under their legacy names (convertSpaceL1ToSpaceL0, convertSpaceL2ToSpaceL1,
 * moveSpaceL1ToSpaceL0, moveSpaceL1ToSpaceL2, moveSpaceL2ToSpaceL1).
 *
 * Phoenix replaces the legacy operations with one `moveSpace(id, parent, account, autoInvite, message)` intent
 * (FC-SPACE-MOVE-ANY-DEPTH, served since develop 78226a9). Each helper keeps its legacy name and signature and
 * calls `moveSpace`; a promotion names the platform as the new parent. The level checks the legacy operations made
 * ("source must be L1") are gone with them: Phoenix validates the depth of the result, not the level of the source.
 *
 * The specs of this directory use `moveSpace` through move.support.ts; these wrappers are for callers elsewhere.
 */
import { execute, moveSpace, TestUser, type GraphqlActor } from '@alkemio/tests-lib';

type MoveOptions = { autoInvite?: boolean; invitationMessage?: string };

const options = (o?: MoveOptions) => ({ autoInvite: o?.autoInvite, message: o?.invitationMessage });

const platformId = async (): Promise<string> =>
  (await execute<any, any>('query ConversionPlatformId { config { platformId } }' as any, {}, 'anonymous')).data.config.platformId;

const parentOf = async (space: string): Promise<string> =>
  (await execute<any, any>('query ConversionParent($id: UUID!) { node(id: $id) { ... on Space { parent { parent { id } } } } }' as any, { id: space }, TestUser.GLOBAL_ADMIN))
    .data.node.parent.parent.id;

/** Promotes a subspace to a top-level space. */
export const convertSpaceL1ToSpaceL0 = async (spaceL1ID: string, role: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  moveSpace(spaceL1ID, await platformId(), role);

/** Moves a sub-subspace up to be a subspace of its own top-level space. */
export const convertSpaceL2ToSpaceL1 = async (spaceL2ID: string, role: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  moveSpace(spaceL2ID, await parentOf(spaceL2ID), role);

export const moveSpaceL1ToSpaceL0 = (
  spaceL1ID: string,
  targetSpaceL0ID: string,
  moveOptions?: MoveOptions,
  role: GraphqlActor = TestUser.GLOBAL_ADMIN
) => moveSpace(spaceL1ID, targetSpaceL0ID, role, options(moveOptions));

export const moveSpaceL1ToSpaceL2 = (
  spaceL1ID: string,
  targetSpaceL1ID: string,
  moveOptions?: MoveOptions,
  role: GraphqlActor = TestUser.GLOBAL_ADMIN
) => moveSpace(spaceL1ID, targetSpaceL1ID, role, options(moveOptions));

export const moveSpaceL2ToSpaceL1 = (
  spaceL2ID: string,
  targetSpaceL1ID: string,
  moveOptions?: MoveOptions,
  role: GraphqlActor = TestUser.GLOBAL_ADMIN
) => moveSpace(spaceL2ID, targetSpaceL1ID, role, options(moveOptions));
