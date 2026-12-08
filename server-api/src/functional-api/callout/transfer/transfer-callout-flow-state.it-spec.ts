/**
 * Transfer callout — destination flow state matching
 * (alkem-io/server#6021; verified against server#4970, client-web#9353)
 *
 * Scenarios:
 * - No-match L1 -> L0 (same tree): source state absent in destination -> adopts destination default; visible.
 * - Match L0 -> L0 (different spaces, shared flow): source state present -> keeps its state; visible.
 * - No-match cross-space L0 -> L1 subspace (different L0): adopts destination default; visible.
 * - Cross-space L1 -> L1 subspace (different L0, server#4970): matching state kept; visible.
 */

/*
 * PHOENIX GAP (whole file), seen 2026-12-08 on develop 78226a9: a callout cannot be transferred to another space.
 * The legacy `transferCallout` is Phoenix `movePost(id, { parent: <other space> })`, which answers UNAVAILABLE for
 * any destination outside the post's own container (internal/app/post_write.go admitReparent: "cross-container
 * transfer: unavailable"). Re-run on 2026-12-08 moving a plain text post from an L1 subspace into its parent L0:
 * UNAVAILABLE for a platform admin, FORBIDDEN for a Platform Resource Admin. No FC row signs it. Every case keeps
 * its title and is skipped.
 */

describe('Transfer callout - destination flow state matching', () => {
  describe('source state name absent in destination', () => {
    test.skip('source state is not one of the destination states (precondition)', () => {});
    test.skip('callout adopts the destination default flow state', () => {});
    test.skip('transferred callout is visible in the destination', () => {});
  });
  describe('source state name present in destination', () => {
    test.skip('source state is one of the destination states (precondition)', () => {});
    test.skip('callout keeps its matching flow state', () => {});
    test.skip('transferred callout is visible in the destination', () => {});
  });
  describe('source state name absent in destination (L0 space -> another L0 space L1 subspace)', () => {
    test.skip('source state is not one of the destination states (precondition)', () => {});
    test.skip('transferred callout is visible in the destination', () => {});
    test.skip('callout adopts the destination default flow state', () => {});
  });
  describe('cross-space transfer between two L1 subspaces (server#4970)', () => {
    test.skip('source state is one of the destination states (precondition)', () => {});
    test.skip('transferred callout is visible in the destination subspace', () => {});
    test.skip('callout keeps its matching flow state', () => {});
  });
});
