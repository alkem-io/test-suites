import { execute, type GraphqlResult } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';

/**
 * The cards of a Contributors post (a `contributors` post, the legacy Contributors callout): what Phoenix serves
 * for each contributor of one type — the role label in the post's space, the month a user joined it, and the
 * profile values the card shows. The operation is a plain document, not a generated one, so this file needs no
 * `pnpm codegen` run. Import it as `@alkemio/tests-lib/domain/contributors-cards`.
 */

export type ContributorActorType = 'user' | 'organization' | 'virtual_contributor';

export type ContributorDetail = {
  /** "lead" or "member". */
  roleLabel: string;
  /** Users only: the first day (00:00 UTC) of the month the membership was created in; null for the rest. */
  joinedDate: string | null;
  actor: {
    id: string;
    actorType: string;
    url: string | null;
    about: { displayName: string | null; tagline: string | null; location: Record<string, unknown> | null } | null;
    /** User */
    skills?: string[];
    /** User and Agent */
    keywords?: string[];
    /** Organization: its keywords */
    tags?: string[];
    /** Organization */
    capabilities?: string[];
    associateCount?: number | null;
    website?: string | null;
  };
};

export type ContributorDetailsRead = {
  post: {
    id: string;
    url: string | null;
    content: {
      settings?: Record<string, unknown> | null;
      /** One entry per configured type; null when the reader may not see the contributors (no READ_USERS). */
      counts?: { type: string; count: number }[] | null;
      contributorDetails?: ContributorDetail[] | null;
    } | null;
  } | null;
};

const CONTRIBUTOR_DETAILS = `query ContributorDetails($post: UUID!, $actorType: String!) {
  post(id: $post) {
    id
    url
    content {
      ... on ContributorsContent {
        settings
        counts { type count }
        contributorDetails(actorType: $actorType) {
          roleLabel
          joinedDate
          actor {
            id
            actorType
            url
            about { displayName tagline location }
            ... on User { skills keywords }
            ... on Organization { tags capabilities associateCount website }
            ... on Agent { keywords }
          }
        }
      }
    }
  }
}`;

/** The contributors of one type on a Contributors post, with its settings and per-type counts, as `actor`. */
export const readContributorDetails = (
  post: string,
  actorType: ContributorActorType,
  actor: GraphqlActor,
): Promise<GraphqlResult<ContributorDetailsRead>> =>
  execute<ContributorDetailsRead, { post: string; actorType: string }>(CONTRIBUTOR_DETAILS, { post, actorType }, actor);
