import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  Audience,
  CreateSpaceDocument,
  DeletePreflightDocument,
  DeleteSpaceDocument,
  InspectAccessDocument,
  NodeDocument,
  PinSubspaceDocument,
  ReadMetaDocument,
  ReorderStagesDocument,
  ReorderSubspacesDocument,
  ResolveDocument,
  SetCurrentStageDocument,
  SetReferencesDocument,
  SetSpaceAudienceDocument,
  SpaceDocument,
  SpaceTagsDocument,
  SpacesDocument,
  SubtreeDocument,
  UpdateSpaceDocument,
  UpsertStageDocument,
  DeleteStageDocument,
  type SpaceFilter,
  type SubtreeQueryVariables,
  type UpdateSpaceMutationVariables,
} from '../generated/graphql';
import { spaceBlueprint, type AboutInit, type Blueprint } from './blueprint';

export type CreateSpaceArgs = AboutInit & {
  /** A top-level space is created on an account… */
  account?: string;
  /** …a subspace under its parent space. Exactly one of account and parent. */
  parent?: string;
  handle?: string;
  tags?: string[];
  /** A space-scope plan to assign at creation. */
  plan?: string;
  template?: string;
  /** `true` is refused with UNAVAILABLE until WP-W5 (FC-RF2-TUTORIALS-UNTIL-W5). */
  tutorials?: boolean;
  /** Overrides the generated blueprint entirely. */
  blueprint?: Blueprint;
};

/**
 * Creates a top-level space (on `account`) or a subspace (under `parent`). One mutation for both; the depth
 * follows from the parent. The creator becomes admin, lead and member.
 */
export const createSpace = async (args: CreateSpaceArgs, actor: GraphqlActor) => {
  const res = await execute(
    CreateSpaceDocument,
    {
      input: {
        account: args.account,
        parent: args.parent,
        handle: args.handle,
        plan: args.plan,
        template: args.template,
        tutorials: args.tutorials,
        blueprint: args.blueprint ?? spaceBlueprint(args, args.tags),
      },
    },
    actor,
  );
  const id = res.data?.createSpace?.node?.id;
  if (tracking && id) created.add(id);
  return res;
};

// The spaces this process created through `createSpace` and has not deleted or kept, in creation order. A suite
// that switches tracking on deletes them when a file ends (server-api: setupTests.ts); elsewhere nothing is recorded.
const created = new Set<string>();
let tracking = false;

/** Switches on (or off) the record of the spaces `createSpace` creates, for `deleteCreatedSpaces`. */
export const trackCreatedSpaces = (on: boolean) => {
  tracking = on;
};

/** Takes a space out of the record: a fixture that outlives the file that created it. Returns the id. */
export const keepSpace = (id: string): string => {
  created.delete(id);
  return id;
};

/** Forgets every recorded space without deleting any (a file whose fixtures are shared with later files). */
export const keepCreatedSpaces = (): string[] => {
  const kept = [...created];
  created.clear();
  return kept;
};

/** A space with its settings, roles of the viewer, subspaces, stages, storage, classifications and plans. */
export const readSpace = (id: string, actor: GraphqlActor) => execute(SpaceDocument, { id }, actor);

/**
 * The spaces list (`data.spaces.edges`). Filters that answer on server-go develop 3f4861a (probed 2026-12-14):
 * `depths`, `status`, `parent` (top-level and level-1 parents), `account`, `accountOf`, `membership`, `public`.
 * PHOENIX DEFECT: `ids` answers UNAVAILABLE "unavailable", alone and combined with `depths` or `status` (the
 * skipped case of lib/test/lib-contract.it-spec.ts). Do not build a helper on `{ ids }`: every call errors, so a
 * caller that only looks at `data` asserts nothing. Read one space with `readSpace(id)` instead, or find it in a
 * paged list (`findListedSpace` in the graphql-guard params).
 */
export const listSpaces = (actor: GraphqlActor, filter?: SpaceFilter, first = 100, after?: string) =>
  execute(SpacesDocument, { filter, first, after }, actor);

/**
 * Deletes one space: `data.deleteSpace` names `deletedId` and the former `parent` (the platform for a top-level
 * space). The space no longer reads or lists, its handle is free again and it gives its account slot back. A space
 * with a live subspace is refused with CONFLICT (`readDeletePreflight`: CHILD_SPACES): use `deleteSpaceTree`.
 */
export const deleteSpace = async (id: string, actor: GraphqlActor) => {
  const res = await execute(DeleteSpaceDocument, { id }, actor);
  if (!res.error) created.delete(id);
  return res;
};

export type DeletedSpaceTree = {
  /** The spaces deleted, in the order they went (subspaces before their parent). */
  deleted: string[];
  /** The spaces that stayed, each with the server's last refusal (CONFLICT: a subspace of it stayed). */
  failed: { id: string; reason: string }[];
};

/**
 * Deletes a space and every subspace under it as the tree is NOW (a subspace moved out of it is not followed, one
 * moved or created into it goes), subspaces first. Never throws: what could not be deleted is in `failed`. The
 * actor must be allowed to read and delete every space of the tree (the platform admin is).
 */
export const deleteSpaceTree = async (rootId: string, actor: GraphqlActor): Promise<DeletedSpaceTree> => {
  const result: DeletedSpaceTree = { deleted: [], failed: [] };
  let pending: string[] = [];
  try {
    // `subtree` reads the whole tree in one paged read and answers a space before its subspaces.
    // (`spaces(filter: { parent })` lists one level per call: served for a top-level and a level-1 parent, probed 2026-12-14.)
    for (let after: string | undefined, more = true; more; ) {
      const page = await readSubtree({ root: rootId, maxDepth: 32, includeRoot: true, types: ['space'], first: 500, after }, actor);
      if (page.error) throw new Error(JSON.stringify(page.error.errors));
      pending.push(...(page.data.subtree?.edges ?? []).map(edge => edge.node.id));
      more = page.data.subtree?.pageInfo.hasNextPage ?? false;
      after = page.data.subtree?.pageInfo.endCursor ?? undefined;
    }
    // An absent or unreadable root lists nothing: the delete below says which.
    if (!pending.includes(rootId)) pending.unshift(rootId);
    pending.reverse();
    // One round is enough when subspaces come first; a further round takes a space whose subspaces went after it.
    for (let progress = true; progress && pending.length > 0; ) {
      const refused: DeletedSpaceTree['failed'] = [];
      for (const id of pending) {
        const res = await deleteSpace(id, actor);
        if (res.error) refused.push({ id, reason: JSON.stringify(res.error.errors) });
        else result.deleted.push(id);
      }
      progress = refused.length < pending.length;
      pending = refused.map(space => space.id);
      result.failed = refused;
    }
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    result.failed = (pending.length > 0 ? pending : [rootId]).map(id => ({ id, reason }));
  }
  return result;
};

/**
 * Deletes every recorded space that still exists (see `trackCreatedSpaces`), each with the subspaces under it now,
 * and empties the record. A space the file deleted, or one that went with its parent, is passed over: only a space
 * that is still there afterwards is in `failed`. Never throws. The actor must be the platform admin: the creator of
 * a space is not always allowed to delete it.
 */
export const deleteCreatedSpaces = async (actor: GraphqlActor): Promise<DeletedSpaceTree> => {
  const result: DeletedSpaceTree = { deleted: [], failed: [] };
  const ids = keepCreatedSpaces();
  const gone = new Set<string>();
  for (const id of ids) {
    if (gone.has(id)) continue;
    const tree = await deleteSpaceTree(id, actor);
    tree.deleted.forEach(deleted => gone.add(deleted));
    result.deleted.push(...tree.deleted);
    // NOT_FOUND: the file deleted it itself, or it went with a tree deleted another way (its account, its owner).
    result.failed.push(...tree.failed.filter(space => !space.reason.includes('NOT_FOUND')));
  }
  return result;
};

/** Updates About, handle, tags, guidelines, settings (JSON, merged by key), application form, listing. */
export const updateSpace = (
  id: string,
  changes: Omit<UpdateSpaceMutationVariables, 'id'>,
  actor: GraphqlActor,
) => execute(UpdateSpaceDocument, { id, ...changes }, actor);

/** Space settings are one JSON document (snake_case keys: membership_policy, allow_subspaces, …). */
export const updateSpaceSettings = (id: string, settings: Record<string, unknown>, actor: GraphqlActor) =>
  updateSpace(id, { settings }, actor);

/** Privacy: PUBLIC, REGISTERED or RESTRICTED (legacy "privacy mode" + "allow platform members"). */
export const setSpaceAudience = (id: string, audience: Audience, actor: GraphqlActor) =>
  execute(SetSpaceAudienceDocument, { id, audience }, actor);

export const reorderSubspaces = (parent: string, ids: string[], actor: GraphqlActor) =>
  execute(ReorderSubspacesDocument, { input: { parent, ids } }, actor);

export const pinSubspace = (id: string, pinned: boolean, actor: GraphqlActor) =>
  execute(PinSubspaceDocument, { id, pinned }, actor);

export const setReferences = (owner: string, role: string, targets: string[], actor: GraphqlActor) =>
  execute(SetReferencesDocument, { owner, role, targets }, actor);

export const readSpaceTags = (space: string, actor: GraphqlActor, stage?: string) =>
  execute(SpaceTagsDocument, { space, stage }, actor);

/** URL → node: `state` OK / NOT_FOUND / FORBIDDEN, with the closest readable ancestor. */
export const resolveUrl = (url: string, actor: GraphqlActor) => execute(ResolveDocument, { url }, actor);

/** Any node by id (null when absent or unreadable: a hidden target reads as not found, FC-D36). */
export const readNode = (id: string, actor: GraphqlActor) => execute(NodeDocument, { id }, actor);

/** Display names of ids, under READ_META. */
export const readMeta = (ids: string[], actor: GraphqlActor) => execute(ReadMetaDocument, { ids }, actor);

export const readSubtree = (variables: SubtreeQueryVariables, actor: GraphqlActor) =>
  execute(SubtreeDocument, variables, actor);

// ── stages (legacy innovation-flow states) ──────────────────────────────────────────────────────────────────

export const upsertStage = (
  owner: string,
  input: { id?: string; name?: string; description?: string; settings?: Record<string, unknown> },
  actor: GraphqlActor,
) => execute(UpsertStageDocument, { owner, input }, actor);

export const deleteStage = (id: string, actor: GraphqlActor) => execute(DeleteStageDocument, { id }, actor);

export const reorderStages = (owner: string, ids: string[], actor: GraphqlActor) =>
  execute(ReorderStagesDocument, { input: { parent: owner, ids } }, actor);

export const setCurrentStage = (space: string, stage: string, actor: GraphqlActor) =>
  execute(SetCurrentStageDocument, { space, stage }, actor);

// ── admin reads ────────────────────────────────────────────────────────────────────────────────────────────

/** What blocks deleting a node (the read side of `deleteSpace` and the other delete intents). */
export const readDeletePreflight = (id: string, actor: GraphqlActor) =>
  execute(DeletePreflightDocument, { id }, actor);

/** The privileges `subject` holds on `target`, as evaluated in PostgreSQL. */
export const inspectAccess = (subject: string, target: string, actor: GraphqlActor) =>
  execute(InspectAccessDocument, { actor: subject, target }, actor);
