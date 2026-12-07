import { execute, type GraphqlResult } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';

/**
 * A "Subspaces" post (content kind `spaces`) and the account scope its manual selection draws from.
 *
 * Phoenix keeps the post's settings in `SpacesContent.settings` ({ card_variant, selection: { mode } }); a custom
 * selection's targets are the post's `item` references (`setReferences`), which have no read of their own: they are
 * served only as `SpacesContent.spaces`, the targets the reader may READ, with `hasHiddenSpaces` raised when one was
 * withheld (phoenix internal/adapter/graphql/schema/posts.graphql). The operations are plain documents, not generated
 * ones, so this file needs no `pnpm codegen` run.
 */

export type SpaceAboutFace = {
  displayName: string;
  tagline: string | null;
  description: string | null;
  /** Why / Who are the `core.purpose` facet ({ why, who }). */
  facets: { namespace: string; name: string; value: Record<string, string> | null }[] | null;
};

export type SpacesPostRead = {
  node: {
    id: string;
    content: {
      settings: { card_variant?: string; selection?: { mode?: string } } | null;
      hasHiddenSpaces: boolean;
      spaces: { id: string; about: SpaceAboutFace }[];
    } | null;
  } | null;
};

const SPACES_POST = `query SpacesPost($id: UUID!) {
  node(id: $id) {
    id
    ... on Post {
      content {
        ... on SpacesContent {
          settings
          hasHiddenSpaces
          spaces { id about { displayName tagline description facets { namespace name value } } }
        }
      }
    }
  }
}`;

/** A Subspaces post as `actor` reads it: its settings, the spaces it serves that reader (with the About fields a card shows) and the withheld flag. */
export const readSpacesPost = (id: string, actor: GraphqlActor): Promise<GraphqlResult<SpacesPostRead>> =>
  execute<SpacesPostRead, { id: string }>(SPACES_POST, { id }, actor);

export type SpaceAboutRead = { node: { id: string; about?: SpaceAboutFace } | null };

const SPACE_ABOUT = `query SpaceAboutFace($id: UUID!) {
  node(id: $id) {
    id
    ... on Space { about { displayName tagline description facets { namespace name value } } }
  }
}`;

/** A space's About read directly as `actor` (the same fields `readSpacesPost` serves per space). */
export const readSpaceAbout = (id: string, actor: GraphqlActor): Promise<GraphqlResult<SpaceAboutRead>> =>
  execute<SpaceAboutRead, { id: string }>(SPACE_ABOUT, { id }, actor);

export type AccountSpacesRead = {
  spaces: {
    edges: { node: { id: string; depth: number; parent: { id: string } | null; about: { displayName: string | null } } }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

const ACCOUNT_SPACE_CANDIDATES = `query AccountSpaceCandidates($hostSpaceId: UUID!, $after: String) {
  spaces(filter: { accountOf: $hostSpaceId }, first: 500, after: $after) {
    edges { node { id depth parent { id } about { displayName } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

/**
 * The spaces of the host space's account that `actor` may read: the candidate set of the Subspaces post's manual
 * picker (client-web AccountSpaceCandidates.v2.graphql sends the same filter). One page of up to 500.
 */
export const readAccountSpaceCandidates = (
  hostSpaceId: string,
  actor: GraphqlActor,
  after?: string,
): Promise<GraphqlResult<AccountSpacesRead>> =>
  execute<AccountSpacesRead, { hostSpaceId: string; after?: string }>(ACCOUNT_SPACE_CANDIDATES, { hostSpaceId, after }, actor);

const TRANSFER = `mutation Transfer($id: UUID!, $account: UUID!) {
  transfer(id: $id, account: $account) { id }
}`;

/** Moves a hosted top-level space (or pack, hub, agent) to another account (phoenix schema/transfer.graphql). */
export const transferToAccount = (id: string, account: string, actor: GraphqlActor) =>
  execute<{ transfer: { id: string } }, { id: string; account: string }>(TRANSFER, { id, account }, actor);
