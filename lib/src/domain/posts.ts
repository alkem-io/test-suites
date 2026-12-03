import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  AddPollOptionDocument,
  CreatePostDocument,
  DeletePostDocument,
  MovePostDocument,
  PostDocument,
  PostResponsesDocument,
  ReactDocument,
  ReorderPostsDocument,
  SetEventDocument,
  SetPollStatusDocument,
  SetPostStatusDocument,
  SpaceEventsDocument,
  SpacePostsDocument,
  UpdatePollOptionsDocument,
  UpdatePostDocument,
  VoteDocument,
  type EventInput,
  type PollOptionInput,
  type PostResponsesQueryVariables,
  type SpacePostsQueryVariables,
  type UpdatePostMutationVariables,
} from '../generated/graphql';
import { postBlueprint, type Blueprint, type PostBlueprintInit } from './blueprint';

/**
 * Posts replace legacy callouts AND contributions: one recursive `Post` with a content kind. A post in a space is
 * a legacy callout; a post whose parent is a post is a legacy contribution (a "response"). The stage is the legacy
 * innovation-flow state. Status DRAFT / PUBLISHED / ARCHIVED replaces callout visibility.
 */
export type CreatePostArgs = PostBlueprintInit & {
  /** A space (a callout), a post (a response), or a forum category. */
  parent: string;
  stage?: string;
  handle?: string;
  template?: string;
  /** Publish at creation (legacy visibility PUBLISHED). Default: the server's (draft for a content post). */
  publish?: boolean;
  notify?: boolean;
  blueprint?: Blueprint;
};

export const createPost = (args: CreatePostArgs, actor: GraphqlActor) =>
  execute(
    CreatePostDocument,
    {
      input: {
        parent: args.parent,
        stage: args.stage,
        handle: args.handle,
        template: args.template,
        publish: args.publish,
        notify: args.notify,
        blueprint: args.blueprint ?? postBlueprint(args),
      },
    },
    actor,
  );

/** A post with its content (document, poll, event, form, …), links, reactions, room and the reader's `can`. */
export const readPost = (id: string, actor: GraphqlActor) => execute(PostDocument, { id }, actor);

export const readPostResponses = (variables: PostResponsesQueryVariables, actor: GraphqlActor) =>
  execute(PostResponsesDocument, { first: 100, ...variables }, actor);

export const readSpacePosts = (variables: SpacePostsQueryVariables, actor: GraphqlActor) =>
  execute(SpacePostsDocument, { first: 100, ...variables }, actor);

export const readSpaceEvents = (
  space: string,
  actor: GraphqlActor,
  window: { from?: string; to?: string; includeSubspaces?: boolean } = {},
) => execute(SpaceEventsDocument, { space, first: 500, ...window }, actor);

export const updatePost = (id: string, changes: Omit<UpdatePostMutationVariables, 'id'>, actor: GraphqlActor) =>
  execute(UpdatePostDocument, { id, ...changes }, actor);

export const deletePost = (id: string, actor: GraphqlActor) => execute(DeletePostDocument, { id }, actor);

/** Moves a post to another parent and/or stage. */
export const movePost = (id: string, target: { parent?: string; stage?: string }, actor: GraphqlActor) =>
  execute(MovePostDocument, { id, ...target }, actor);

export const reorderPosts = (parent: string, ids: string[], actor: GraphqlActor) =>
  execute(ReorderPostsDocument, { input: { parent, ids } }, actor);

/** Lifecycle event on a post: `publish`, `unpublish`, `archive` (its `availableEvents` lists the allowed ones). */
export const setPostStatus = (id: string, event: string, actor: GraphqlActor, notify?: boolean) =>
  execute(SetPostStatusDocument, { id, event, notify }, actor);

export const PostEvent = {
  PUBLISH: 'publish',
  UNPUBLISH: 'unpublish',
  ARCHIVE: 'archive',
} as const;

export const setEvent = (post: string, input: EventInput, actor: GraphqlActor) =>
  execute(SetEventDocument, { post, input }, actor);

/** Sets the viewer's reaction (`emoji`) or clears it (`null`). */
export const react = (post: string, emoji: string | null, actor: GraphqlActor) =>
  execute(ReactDocument, { post, emoji }, actor);

export const vote = (post: string, options: string[], actor: GraphqlActor) =>
  execute(VoteDocument, { post, options }, actor);

export const addPollOption = (post: string, value: string, actor: GraphqlActor) =>
  execute(AddPollOptionDocument, { post, value }, actor);

export const updatePollOptions = (post: string, options: PollOptionInput[], actor: GraphqlActor) =>
  execute(UpdatePollOptionsDocument, { post, options }, actor);

export const setPollStatus = (post: string, event: string, actor: GraphqlActor) =>
  execute(SetPollStatusDocument, { post, event }, actor);
