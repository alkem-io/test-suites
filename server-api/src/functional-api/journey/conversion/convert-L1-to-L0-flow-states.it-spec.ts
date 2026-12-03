/**
 * Convert L1 to L0 — flow-state carry-over detail (alkem-io/server#6418,
 * alkem-io/client-web#9528)
 *
 * The anchor spec (`convert-L1-to-L0-basic.it-spec.ts`) proves the L1's states are carried
 * over verbatim as a whole. These two cases pin down two details that a "first state only"
 * regression would hide:
 * - The L1's `currentStateID` is carried over even when it is not the first state.
 * - Per-state `settings` (sidebar in particular) are carried over verbatim, including an
 *   explicitly empty sidebar — no default widget must be re-populated.
 */

// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Convert L1 to L0 - flow-state carry-over detail', () => {
  describe('currentStateID carried over when not the first state', () => {
    test.skip('promoted L0 currentState is the L1 chosen state, not the first state', () => {});
  });
  describe('per-state settings (sidebar) carried over verbatim', () => {
    test.skip('a populated sidebar is carried over exactly, in order', () => {});
    test.skip('an explicitly empty sidebar stays empty — no default widget is re-populated', () => {});
    test.skip('other per-state settings are unchanged by promotion', () => {});
  });
});
