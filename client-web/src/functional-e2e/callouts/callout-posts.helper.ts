import { expect } from '@playwright/test';
import {
  createPost,
  matrixClient,
  matrixRoomId,
  PostEvent,
  PostKind,
  readPost,
  readPostResponses,
  readSpacePosts,
  setPostStatus,
  type CreatePostArgs,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';

/**
 * Phoenix primitives for the callout-area walks (callouts/, callout-placement/, task-boards/, content-editing/,
 * form-callout-framing/, default-template/, timeline/ and the forge walks in tests/).
 *
 * A legacy callout is a Phoenix post in a space, a contribution is a post under a post, the callout's
 * visibility is the post's status (DRAFT / PUBLISHED), the innovation-flow state is the post's stage, and its
 * comments are a Matrix room (`post.room`).
 */

/** Legacy `CalloutVisibility`, valued as Phoenix `PostStatus`. */
export const CalloutVisibility = { Draft: 'DRAFT', Published: 'PUBLISHED' } as const;
export type CalloutVisibility = (typeof CalloutVisibility)[keyof typeof CalloutVisibility];

/** Legacy `CalloutContributionType` → Phoenix response kind. */
export const ContributionKind = {
  Post: PostKind.TEXT,
  Link: PostKind.LINK,
  Whiteboard: PostKind.DOCUMENT,
  Memo: PostKind.DOCUMENT,
} as const;

export type SpacePostSummary = {
  id: string;
  displayName: string;
  description: string | null;
  status: string;
  stage: { id: string; name: string } | null;
  sortOrder: number;
  contentKind: string;
  responseKind: string | null;
  url: string | null;
  room: { id: string; kind: string; messageCount: number } | null;
};

const summary = (node: any): SpacePostSummary => ({
  id: node.id,
  displayName: node.about?.displayName ?? '',
  description: node.about?.description ?? null,
  status: node.status,
  stage: node.stage ?? null,
  sortOrder: node.sortOrder,
  contentKind: node.contentKind,
  responseKind: node.responseKind ?? null,
  url: node.url ?? null,
  room: node.room ?? null,
});

/** The space's posts (legacy callouts) `actor` may list, in manual order. */
export async function readSpaceCallouts(spaceId: string, actor: GraphqlActor, stage?: string): Promise<SpacePostSummary[]> {
  const data = must(await readSpacePosts({ space: spaceId, stage }, actor), `space posts of ${spaceId}`);
  return data.spacePosts.edges.map(e => summary(e.node));
}

/** The responses (legacy contributions) of a post `actor` may list. */
export async function readCalloutResponses(postId: string, actor: GraphqlActor): Promise<SpacePostSummary[]> {
  const data = must(await readPostResponses({ id: postId }, actor), `responses of ${postId}`);
  return (data.post?.responses.edges ?? []).map(e => summary(e.node));
}

/** The one post titled `title` in the space, or undefined. */
export async function findCalloutByTitle(
  spaceId: string,
  title: string,
  actor: GraphqlActor
): Promise<SpacePostSummary | undefined> {
  const matches = (await readSpaceCallouts(spaceId, actor)).filter(c => c.displayName === title);
  expect(matches.length, `at most one post titled "${title}"`).toBeLessThanOrEqual(1);
  return matches[0];
}

export type CreatedPost = { id: string; url: string | null; displayName: string };

/** Creates a post (legacy callout or, under a post, a contribution); published unless `publish: false`. */
export async function createCalloutPost(args: CreatePostArgs, actor: GraphqlActor): Promise<CreatedPost> {
  const created = must(await createPost({ publish: true, ...args }, actor), `create post "${args.displayName}"`);
  const node = created.createPost.node as { id: string; url?: string | null } | null | undefined;
  if (!node?.id) {
    throw new Error(`create post "${args.displayName}": no node (omissions ${JSON.stringify(created.createPost.omissions)})`);
  }
  return { id: node.id, url: node.url ?? null, displayName: args.displayName };
}

/** Publishes / unpublishes a post (legacy `updateCalloutVisibility`); a no-op when it already has that status. */
export async function setCalloutVisibility(postId: string, visibility: CalloutVisibility, actor: GraphqlActor) {
  const current = must(await readPost(postId, actor), `post ${postId}`).post;
  if (current?.status === visibility) return current;
  return must(
    await setPostStatus(postId, visibility === CalloutVisibility.Published ? PostEvent.PUBLISH : PostEvent.UNPUBLISH, actor),
    `set post ${postId} ${visibility}`
  );
}

/** Posts a comment on a post as `actor` (the post's Matrix room). Returns the Matrix event id. */
export async function commentOnPost(postId: string, text: string, actor: GraphqlActor): Promise<string> {
  const post = must(await readPost(postId, actor), `post ${postId}`).post;
  if (!post?.room?.id) throw new Error(`post ${postId} has no comment room for this actor`);
  return matrixClient(actor).sendMessage(await matrixRoomId(post.room.id), text);
}

/** The comment texts on a post, oldest first. */
export async function readPostComments(postId: string, actor: GraphqlActor): Promise<string[]> {
  const post = must(await readPost(postId, actor), `post ${postId}`).post;
  if (!post?.room?.id) return [];
  const messages = await matrixClient(actor).textMessages(await matrixRoomId(post.room.id));
  return messages.map(m => m.body);
}
