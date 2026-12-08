import { createPost, execute, PostKind, setReferences, TestUser, updatePost, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * The Subspaces (SPACES) collection callout on Phoenix: a `spaces` post whose settings are
 * `{ card_variant: 'compact' | 'expanded', selection: { mode: 'auto' | 'custom' } }` (post_kind 'spaces' setting
 * schema), written with `updatePost(settings)` and read back as `post.content.settings` (`SpacesContent`, served since
 * develop 78226a9). The selected spaces of a CUSTOM selection are never part of the settings: they are the post's
 * ordered references of role `item`, replaced as a whole with `setReferences(post, "item", ids)`
 * (phoenix specs/000-domain-model/extensibility.md, "Selected IDs live only in entity_reference role=item"). No field
 * serves the stored ids; a reader gets the collection it renders: `content.spaces` (the selected spaces the reader
 * may read, in the stored order) and `content.hasHiddenSpaces`.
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

/** Replaces the selected spaces of a CUSTOM selection (the whole ordered list). */
export const selectSpaces = (postId: string, spaceIds: string[], userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  setReferences(postId, 'item', spaceIds, userRole);

export type SpacesCollectionView = {
  /** `compact` | `expanded`. */
  cardVariant: string | undefined;
  /** `auto` | `custom`; an absent mode means `auto` (extensibility.md). */
  mode: string;
  /** Every key the settings carry (to show that no ids are among them). */
  settingKeys: string[];
  /** The collection as rendered for the reader, in order. */
  spaces: string[];
  hasHiddenSpaces: boolean;
};

const SPACES_COLLECTION = `query SpacesCollection($id: UUID!) {
  post(id: $id) { id contentKind content { ... on SpacesContent { settings hasHiddenSpaces spaces { id } } } }
}`;

/** The collection as `userRole` reads it; null when the post is hidden from the reader. Throws on an error. */
export const readSpacesCollection = async (postId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<SpacesCollectionView | null> => {
  const res = await execute<any, any>(SPACES_COLLECTION as any, { id: postId }, userRole);
  if (res.error) throw new Error(`read spaces collection ${postId}: ${JSON.stringify(res.error)}`);
  const content = res.data.post?.content;
  if (!content) return null;
  const settings = (content.settings ?? {}) as { card_variant?: string; selection?: Record<string, unknown> };
  return {
    cardVariant: settings.card_variant,
    mode: (settings.selection?.mode as string | undefined) ?? 'auto',
    settingKeys: [...Object.keys(settings), ...Object.keys(settings.selection ?? {}).map(k => `selection.${k}`)].sort(),
    spaces: (content.spaces as { id: string }[]).map(s => s.id),
    hasHiddenSpaces: content.hasHiddenSpaces as boolean,
  };
};
