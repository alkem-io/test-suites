 
/**
 * ENVIRONMENT GAP (search is not switched on in the local stack), re-checked 2026-12-14 on server-go develop 3f4861a.
 *
 * The server serves search now (WP-SRCH1/SRCH2): `search(input: SearchInput!): [SearchBucket!]!` in
 * server-go internal/adapter/graphql/schema/search.graphql, and a full re-index as `ops(command: "reindex")`
 * (admin.graphql). The service is mounted only when ELASTICSEARCH_URL is set (internal/config/search.go: "An empty
 * URL disables search"); the local stack (`server-go-local`) runs without the opt-in `search` compose profile, so
 * the core container has ELASTICSEARCH_URL empty and there is no Elasticsearch container. Evidence, 2026-12-14:
 * `POST /api/private/graphql {"query":"{ search(input:{terms:[\"qa\"]}) { category total } }"}` answers
 * `{"errors":[{"message":"unavailable","path":["search"],"extensions":{"code":"UNAVAILABLE"}}],"data":null}`
 * (resolver/search.go: `mounted(r.Svc.Search)`). Until a stack runs with `--profile search` and
 * ELASTICSEARCH_URL=http://elasticsearch:9200 (server-go deploy/local/README.md), no search case can pass or fail
 * for the right reason, so the helpers below still throw and the two suites stay skipped with their titles kept.
 *
 * When the suites are ported, the signed differences from legacy to write the cases against
 * (phoenix specs/000-domain-model/functional-changes.md):
 * - one `search` root answering buckets (`category`, `total`, `cursor`, `hits { node score matched space parentPost }`)
 *   instead of `spaceResults` / `actorResults` / `contributionResults`;
 * - FC-SRCH1-INCREMENTAL: a change is findable within about a minute with no full re-ingest — poll with a bound,
 *   never `adminSearchIngestFromScratch` + a fixed delay;
 * - FC-SRCH1-FACE-TIER-FILTER, FC-D16, FC-D23: which hits a reader gets (READ_META for spaces and actors, READ on
 *   content and its ancestors) — the per-role counts of the legacy tables change with it;
 * - FC-SRCH1-RANK-SCORE-TOTAL: `total` is the readable count (null with a scope), `score` is 1/position;
 * - FC-SRCH1-CANDIDATE-CEILING, FC-SRCH1-NO-TYPO-TOLERANCE, FC-SRCH1-NO-SECTION-TYPE-FILTER;
 * - GAP-SRCH-SPACE-WRITES (open): a deleted space leaves the index only with the retirement fact of WP-W2D.
 *
 * Also here: the legacy helpers of other areas the search suites called (space settings/visibility/location, space
 * create and delete, organization and user writes, post creation). They are placeholders ONLY because the suites
 * are skipped, not because the server lacks them: every one is served on develop 3f4861a, and all but one have a
 * ported helper (`deleteSpace` / `deleteSpaceTree` and `updateSpace` in lib/src/domain/spaces.ts, the journey/space,
 * contributor-management and callout/post request params). Import those when the suites are ported. The one without:
 * `updateSpaceVisibility` — the server has `setSpaceStatus(id, event)` (schema/space_writes.graphql), while
 * journey/space/space.request.params.ts still carries it as a placeholder.
 */
const gap = async (..._args: any[]): Promise<any> => {
  throw new Error('ENVIRONMENT GAP: search is not switched on in this stack (ELASTICSEARCH_URL is empty); the search suites are not ported');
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
