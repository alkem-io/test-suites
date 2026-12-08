/**
 * Subspace helpers over Phoenix: a subspace is a space created with a `parent` (one `createSpace` mutation for
 * every level). Results are the lib's `{ data } | { error }`; `createSubspace` answers `data.createSpace.node`,
 * the reads answer `data.node` (a Space with `subspaces`, `stages`, `can`, …).
 */
import {
  TestUser,
  UniqueIDGenerator,
  createSpace,
  listSpaces,
  pinSubspace,
  readSpace,
  reorderSubspaces,
  unwrap,
  type GraphqlActor,
} from '@alkemio/tests-lib';

const uniqueId = UniqueIDGenerator.getID();

export const subspaceNameId = `chalNaId${uniqueId}`;

/** A subspace (any space) by id: `data.node`. */
export const getSubspaceData = (subspaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  readSpace(subspaceId, userRole);

/**
 * A space's subspaces, as `spaces(filter: { parent })` (`data.spaces.edges[].node`, in the platform's subspace
 * order). PHOENIX DEFECT: the inline `Space.subspaces` field answers `[]` on the local stack (node, resolve), even for
 * the creator of the children, so the list is read through `spaces` instead.
 */
export const getSubspacesData = (spaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  listSpaces(userRole, { parent: spaceId }, 500);

/** The subspaces of a space in their listed order (throws on an error). */
export const subspacesOf = async (spaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  unwrap(await getSubspacesData(spaceId, userRole), `subspaces of ${spaceId}`).spaces.edges.map(e => e.node);

/** The About a legacy subspace was created with; Phoenix's blueprint carries display name, tagline and description. */
export const subspaceVariablesData = (displayName: string, nameId: string, spaceId: string) => ({
  parent: spaceId,
  handle: nameId.toLowerCase(),
  displayName,
  tagline: 'test tagline' + uniqueId,
  description: 'test description' + uniqueId,
});

/** Creates a subspace under `parentId` (`data.createSpace.node`). */
export const createSubspace = (
  subspaceName: string,
  subspaceNameId: string,
  parentId: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => createSpace(subspaceVariablesData(subspaceName, subspaceNameId, parentId), userRole);

/** Creates a subspace and answers its id; throws with the server's error otherwise. */
export const createSubspaceOrFail = async (
  subspaceName: string,
  subspaceNameId: string,
  parentId: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<string> =>
  unwrap(
    await createSubspace(subspaceName, subspaceNameId, parentId, userRole),
    `create subspace ${subspaceNameId} under ${parentId}`
  ).createSpace.node.id;

/** Pins / unpins a subspace (`pinSubspace`); `spaceID` (the parent) is implied by the subspace in Phoenix. */
export const updateSubspacePinned = (
  _spaceID: string,
  subspaceID: string,
  pinned: boolean,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => pinSubspace(subspaceID, pinned, userRole);

/** Custom order of a space's subspaces (`reorderSubspaces`). */
export const updateSubspacesSortOrder = (
  spaceID: string,
  subspaceIDs: string[],
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => reorderSubspaces(spaceID, subspaceIDs, userRole);
