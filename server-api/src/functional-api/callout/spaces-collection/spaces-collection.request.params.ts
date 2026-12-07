 
import { createPost, PostKind, TestUser, updatePost, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * The Subspaces (SPACES) collection callout on Phoenix: a `spaces` post whose settings are
 * `{ card_variant: 'compact' | 'expanded', selection: { mode: 'auto' | 'custom' } }` (post_kind 'spaces' setting
 * schema). Settings are written with `updatePost(settings)`. PHOENIX GAP: they cannot be read back — `Post` has no
 * settings field and `post.content` is null for a `spaces` post (resolver/posts.go content switch has no spaces case).
 */
export const SpaceCollectionCardVariant = { Compact: 'compact', Expanded: 'expanded' } as const;
export type SpaceCollectionCardVariant = (typeof SpaceCollectionCardVariant)[keyof typeof SpaceCollectionCardVariant];

/** Creates a `kind` post (default `spaces`) with the given settings; the raw lib result. */
export const createSpacesCollectionPost = (
  spaceId: string,
  displayName: string,
  settings: Record<string, unknown> | undefined,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN,
  kind: string = PostKind.SPACES
) => createPost({ parent: spaceId, displayName, kind, settings, publish: true }, userRole);

export const updateCalloutSpacesSettings = (postId: string, settings: Record<string, unknown>, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  updatePost(postId, { settings }, userRole);
