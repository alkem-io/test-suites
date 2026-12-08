import { readSpace, TestUser, updateSpaceSettings, type GraphqlActor } from '@alkemio/tests-lib';
import { must } from './lib-actor.helper';

/**
 * Gives a subspace the sidebar Phoenix should have given it at creation.
 *
 * PHOENIX DEFECT (2026-12-07, phoenix 78226a9): `createSpace` under a parent copies the subspace template's
 * per-stage `settings.sidebar` lists but never sets the space's `settings.subspace_sidebar`, the one list the
 * client renders a subspace sidebar from (client-web `useCrdSubspace`: `resolveSidebarPlan(settings.subspace_sidebar)`).
 * A new subspace therefore opens with no sidebar at all: no About, Community, Subspaces list or Create.
 * Subspace create S3-2 and Sidebar widgets S-01 to S-04 keep that defect visible.
 *
 * This applies the rule Phoenix's own importer uses for an existing subspace (phoenix
 * `cmd/importer/spaces/graph_source.sql`: the first stage's sidebar becomes `subspace_sidebar`), so walks whose
 * subject lies behind the sidebar can still reach it. Returns the list it stored.
 */
export async function seedSubspaceSidebar(
  subspaceId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<string[]> {
  const space = must(await readSpace(subspaceId, actor), `read subspace ${subspaceId}`).node;
  const stages = space && 'stages' in space ? (space.stages ?? []) : [];
  const first = [...stages].sort((a, b) => a.sortOrder - b.sortOrder)[0];
  const sidebar = (first?.settings as { sidebar?: string[] } | null | undefined)?.sidebar;
  if (!sidebar?.length) {
    throw new Error(`seedSubspaceSidebar(${subspaceId}): the first stage carries no sidebar list to copy`);
  }
  must(await updateSpaceSettings(subspaceId, { subspace_sidebar: sidebar }, actor), `seed sidebar of ${subspaceId}`);
  return sidebar;
}
