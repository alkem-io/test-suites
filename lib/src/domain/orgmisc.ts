import { execute, type GraphqlResult } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';

/**
 * Organization reads the organisation walks of client-web need beyond `domain/organizations.ts` (worker file of
 * the organizations thread; plain documents, so no `pnpm codegen` run). Imported by subpath
 * `@alkemio/tests-lib/domain/orgmisc`.
 */

const RESOLVE_URL = `query OrgmiscResolveUrl($url: String!) {
  resolve(url: $url) { node { id entityType } }
}`;

export type ResolvedNode = { resolve: { node: { id: string; entityType: string } | null } | null };

/** What a client route resolves to (e.g. `/organization/<handle>`): the node's id and entity type, or null. */
export const resolveUrl = (url: string, actor: GraphqlActor): Promise<GraphqlResult<ResolvedNode>> =>
  execute<ResolvedNode, { url: string }>(RESOLVE_URL, { url }, actor);

export type OrganizationProfileRead = {
  node: {
    id: string;
    handle: string;
    about: {
      displayName: string | null;
      tagline: string | null;
      description: string | null;
      location: Record<string, unknown> | null;
    };
    website: string | null;
    tags: string[];
    capabilities: string[];
    links: { id: string; role: string; uri: string; title: string | null; description: string | null; sortOrder: number }[];
    notificationPrefs: Record<string, Record<string, boolean>> | null;
  } | null;
};

// `can.invite` is left out on purpose, as in domain/organizations.ts (the whole node answers UNAVAILABLE with it).
const ORGANIZATION_PROFILE = `query OrgmiscOrganizationProfile($id: UUID!) {
  node(id: $id) {
    id
    ... on Organization {
      handle
      about { displayName tagline description location }
      website tags capabilities
      links { id role uri title description sortOrder }
      notificationPrefs
    }
  }
}`;

/**
 * An organization's profile as `actor` reads it: About (with location), website, keywords (`tags`), capabilities,
 * its links (the legacy profile references) and its notification preferences.
 */
export const readOrganizationProfile = (
  id: string,
  actor: GraphqlActor,
): Promise<GraphqlResult<OrganizationProfileRead>> =>
  execute<OrganizationProfileRead, { id: string }>(ORGANIZATION_PROFILE, { id }, actor);
