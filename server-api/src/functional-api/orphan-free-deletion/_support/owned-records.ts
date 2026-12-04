import { readNode, queryHarnessDb, TestUser, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Orphan-free deletion oracles on Phoenix.
 *
 * Legacy pinned leaked `authorization_policy` rows. Phoenix has no per-entity policy rows: authorization is evaluated
 * from the entity tree, and a delete is the tombstone transition in one transaction (S19-DELETE-TOMBSTONE): the deleted
 * entity and everything it owns become `entity_type = 'tombstone'` (identity and attribution stay, content and files
 * go). So "orphan-free" here means:
 *
 * - API: every owned record the caller could read before the delete reads as null afterwards (`node(id)`);
 * - store: no live (non-tombstone) entity remains anywhere under the deleted root (`entity.parent_id` tree, read
 *   through the harness DB — loopback stack only, the way Phoenix's own tests check it).
 */

/** `node(id)` as `actor`: the id and entity type, or null when gone / hidden. */
export const nodeOf = async (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readNode(id, actor);
  if ('error' in res && res.error) throw new Error(`node(${id}): ${JSON.stringify(res.error.errors)}`);
  return (res as { data: { node: { id: string; entityType: string } | null } }).data.node;
};

export const expectReadable = async (ids: string[], actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  for (const id of ids) expect(await nodeOf(id, actor), `owned record ${id} readable before the delete`).not.toBeNull();
};

export const expectGone = async (ids: string[], label: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  for (const id of ids) expect(await nodeOf(id, actor), `${label}: ${id} still readable`).toBeNull();
};

/** Entity types of every entity under `root` (recursive), the root included. */
export const subtreeTypes = async (root: string): Promise<{ id: string; entity_type: string }[]> =>
  queryHarnessDb<{ id: string; entity_type: string }>(
    `WITH RECURSIVE t AS (SELECT id, entity_type FROM entity WHERE id = $1
       UNION ALL SELECT e.id, e.entity_type FROM entity e JOIN t ON e.parent_id = t.id)
     SELECT id::text, entity_type FROM t`,
    [root]
  );

/** Asserts the subtree under `root` holds only tombstones (and holds `atLeast` entities, so it is not vacuous). */
export const expectNoLiveDescendants = async (root: string, atLeast: number, label: string) => {
  const rows = await subtreeTypes(root);
  expect(rows.length, `${label}: subtree size`).toBeGreaterThanOrEqual(atLeast);
  expect(rows.filter(r => r.entity_type !== 'tombstone'), `${label}: live entities left under ${root}`).toEqual([]);
};

/** Entity types under `root` before the delete — the precondition that the oracle is not vacuous. */
export const liveSubtree = async (root: string) => (await subtreeTypes(root)).filter(r => r.entity_type !== 'tombstone');
