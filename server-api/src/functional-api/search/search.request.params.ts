 
/**
 * PHOENIX GAP (WP-SRCH1): Phoenix does not serve GraphQL `search` nor `adminSearchIngestFromScratch`.
 * Evidence: `POST /api/private/graphql {"query":"{ search(searchData:{terms:[\"x\"]}) { __typename } }"}` answers
 * `{"errors":[{"message":"invalid","extensions":{"code":"VALIDATION"}}]}`; no `search` field in
 * phoenix/internal/adapter/graphql/schema/*.graphql; phoenix/specs/006-notifications-activity-search assigns the
 * index and query to work pack WP-SRCH1. Every helper below keeps its legacy name for the skipped suites and throws.
 *
 * Also here: the legacy helpers of other areas the search suites called (space settings/visibility/location,
 * organization and user writes, post creation) — skipped with the area, so they are placeholders too rather than
 * imports of another area's (Phoenix-ported) helpers.
 */
const gap = async (..._args: any[]): Promise<any> => {
  throw new Error('PHOENIX GAP (WP-SRCH1): GraphQL search is not served by Phoenix');
};

export const searchIngestTimeoutMs = () => 120_000;

export const adminSearchIngestFromScratch = gap;
export const searchSpaces = gap;
export const searchResponses = gap;
export const searchContributors = gap;
export const searchSpacesPage = gap;

export const updateSpaceSettings = gap;
export const updateSpaceLocation = gap;
export const deleteSpace = gap;
export const createSpaceAndGetData = gap;
export const updateSpaceVisibility = gap;
export const createOrganization = gap;
export const deleteOrganization = gap;
export const updateOrganization = gap;
export const updateUser = gap;
export const createPostOnCallout = gap;

// The legacy search enums the skipped table cases are parameterised with (the legacy schema's values).
export const SearchCategory = { Spaces: 'SPACES' } as const;
export const SearchResultType = { Space: 'SPACE', Subspace: 'SUBSPACE' } as const;
export const getGraphqlClient: any = gap;
export const graphqlErrorWrapper: any = gap;
