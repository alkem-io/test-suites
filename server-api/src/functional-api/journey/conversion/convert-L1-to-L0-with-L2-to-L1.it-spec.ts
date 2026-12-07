/**
 * Convert L1 to L0 with cascading L2 to L1 (alkem-io/server#6019)
 *
 * Scenarios (in addition to basic-properties / calendar / updates preservation):
 * - A pending invitation on the promoted L1 is no longer available after cascade conversion.
 * - A pending application on the promoted L1 is no longer available after cascade conversion.
 */

// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Convert L1 to L0 with cascading L2 to L1', () => {
  describe('parent L1 promoted to L0', () => {
    test.skip('level is L0', () => {});
    test.skip('visibility is preserved', () => {});
    test.skip('about fields are preserved after same-L0 conversion to L0', () => {});
    test.skip('all entity profile urls are updated after promotion to L0', () => {});
    test.skip('account host is preserved', () => {});
    test.skip('settings are preserved', () => {});
    test.skip('community members are preserved', () => {});
    test.skip('subspaces are preserved (excluding profile urls)', () => {});
  });
  describe('child L2 promoted to L1', () => {
    test.skip('level is L1', () => {});
    test.skip('visibility is preserved', () => {});
    test.skip('about fields are preserved after cascading conversion to L1', () => {});
    test.skip('all entity profile urls are updated after cascading promotion to L1', () => {});
    test.skip('account host is preserved', () => {});
    test.skip('settings are preserved', () => {});
    test.skip('community members are preserved', () => {});
    test.skip('subspaces are preserved (excluding profile urls)', () => {});
  });
  describe('calendar events and community updates after cascade', () => {
    test.skip('calendar events on parent L1 are preserved after promotion to L0', () => {});
    test.skip('calendar events on child L2 are preserved after promotion to L1', () => {});
    test.skip('community updates on parent L1 are preserved after promotion to L0', () => {});
    test.skip('community updates on child L2 are preserved after promotion to L1', () => {});
  });
  describe('pending invitations and applications after cascade', () => {
    test.skip('pending invitation on L1 is no longer available after conversion', () => {});
    test.skip('pending application on L1 is no longer available after conversion', () => {});
  });
});
