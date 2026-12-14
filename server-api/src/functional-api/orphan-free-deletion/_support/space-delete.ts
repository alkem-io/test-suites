import { execute, TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * `deleteSpace(id)` on Phoenix (schema/spaces_move.graphql; served on develop 3f4861a, seen 2026-12-14). The lib has
 * no operation for it yet, so the document lives here. The answer names the deleted space and its former parent (the
 * platform for a top-level space). A space with a live subspace is refused with CONFLICT (`deletePreflight` lists
 * the blocker as CHILD_SPACES): delete the subspaces first.
 */
const DELETE_SPACE = `mutation DeleteSpace($id: UUID!) {
  deleteSpace(id: $id) {
    deletedId
    parent { id }
  }
}`;

export type DeleteSpaceData = { deleteSpace: { deletedId: string; parent: { id: string } | null } };

export const deleteSpace = (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<GraphqlResult<DeleteSpaceData>> =>
  execute<DeleteSpaceData, { id: string }>(DELETE_SPACE as any, { id }, actor);
