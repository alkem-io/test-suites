/**
 * Rule: subscribers to `subspaceCreated(spaceID)` on a subspace receive every subsubspace created under it, live.
 *
 * PHOENIX GAP: Phoenix serves no GraphQL subscriptions at all — the schema
 * (phoenix/internal/adapter/graphql/schema/*.graphql) declares no `Subscription` type, and the live transport is
 * the not-yet-built WP-LIVE1 wave (phoenix specs/006-notifications-activity-search/spec.md FR-027,
 * S30-LIVE-SUBSCRIPTION-SET). Comments are the only live channel (Matrix /sync); see aspect-comments.it-spec.ts.
 */
describe('Create subsubspace subscription', () => {
  it.skip('receive newly created opportunities', () => {});
});
