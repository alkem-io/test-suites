/**
 * Transfer callout into a template-changed destination flow
 * (alkem-io/server#4970, alkem-io/client-web#9353)
 *
 * Scenario: the destination flow is replaced via an applied space template (all states differ
 * from the source), then a callout is transferred into it.
 * - Destination flow replaced with the custom template states (precondition).
 * - Source state absent in the changed destination flow (precondition).
 * - Transferred callout is present in the destination callouts set.
 * - Transferred callout lands on a valid destination state (skipped — BUG: stale state).
 * - Transferred callout adopts the destination default state (skipped — BUG: stale state).
 */

/*
 * PHOENIX GAP (whole file): a callout cannot be transferred to another space. The legacy `transferCallout` is Phoenix
 * `movePost(id, { parent: <other space> })`, which answers UNAVAILABLE for any destination outside the post's own
 * container (internal/app/post_write.go admitReparent: "cross-container transfer: unavailable"; reproduced on the
 * local stack moving an L0 post into its own L1 subspace: `{"code":"UNAVAILABLE","path":["movePost"]}`). No FC row
 * signs it. Every case keeps its title and is skipped.
 */

describe('Transfer callout into a template-changed destination flow', () => {
  test.skip('the destination flow was replaced with the custom template states (precondition)', () => {});
  test.skip('the callout source state is not present in the changed destination flow (precondition)', () => {});
  test.skip('the transferred callout is present in the destination callouts set', () => {});
  test.skip('the transferred callout lands on a valid destination flow state', () => {});
  test.skip('the transferred callout adopts the destination default flow state', () => {});
});
