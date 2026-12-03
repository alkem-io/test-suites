import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  Audience,
  CreateSpaceDocument,
  DeletePreflightDocument,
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
export const createSpace = (args: CreateSpaceArgs, actor: GraphqlActor) =>
  execute(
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

/** A space with its settings, roles of the viewer, subspaces, stages, storage, classifications and plans. */
export const readSpace = (id: string, actor: GraphqlActor) => execute(SpaceDocument, { id }, actor);

export const listSpaces = (actor: GraphqlActor, filter?: SpaceFilter, first = 100, after?: string) =>
  execute(SpacesDocument, { filter, first, after }, actor);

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
  input: { id?: string; name: string; description?: string; settings?: Record<string, unknown> },
  actor: GraphqlActor,
) => execute(UpsertStageDocument, { owner, input }, actor);

export const deleteStage = (id: string, actor: GraphqlActor) => execute(DeleteStageDocument, { id }, actor);

export const reorderStages = (owner: string, ids: string[], actor: GraphqlActor) =>
  execute(ReorderStagesDocument, { input: { parent: owner, ids } }, actor);

export const setCurrentStage = (space: string, stage: string, actor: GraphqlActor) =>
  execute(SetCurrentStageDocument, { space, stage }, actor);

// ── admin reads ────────────────────────────────────────────────────────────────────────────────────────────

/** What blocks deleting a node (Phoenix has no deleteSpace mutation yet; this is the read side). */
export const readDeletePreflight = (id: string, actor: GraphqlActor) =>
  execute(DeletePreflightDocument, { id }, actor);

/** The privileges `subject` holds on `target`, as evaluated in PostgreSQL. */
export const inspectAccess = (subject: string, target: string, actor: GraphqlActor) =>
  execute(InspectAccessDocument, { actor: subject, target }, actor);
