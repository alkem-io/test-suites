/**
 * Convert L2 to L1 (alkem-io/server#6019)
 *
 * Scenarios:
 * - Basic properties preserved after promotion: level, collaboration, innovation flow states,
 *   visibility, about, account host, settings, community members/admins, subspaces.
 * - Calendar events and community updates messages are preserved after conversion.
 * - A pending invitation is no longer available on the community roleSet after promotion.
 * - A pending application is no longer available on the community roleSet after promotion.
 */

// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Convert L2 to L1', () => {
  describe('basic properties after promotion', () => {
    test.skip('level is promoted to L1', () => {});
    test.skip('collaboration is preserved (excluding profile urls)', () => {});
    test.skip('innovation flow states are preserved', () => {});
    test.skip('the customized first-phase sidebar survives the promotion (086 U-2)', () => {});
    test.skip('visibility is preserved', () => {});
    test.skip('about fields are preserved after same-L0 conversion', () => {});
    test.skip('all entity profile urls are updated after promotion to L1', () => {});
    test.skip('account host is preserved', () => {});
    test.skip('settings are preserved', () => {});
    test.skip('community members are preserved', () => {});
    test.skip('community admins are preserved', () => {});
    test.skip('subspaces are preserved (excluding profile urls)', () => {});
  });
  describe('calendar events and community updates after promotion', () => {
    test.skip('calendar events are preserved after conversion', () => {});
    test.skip('community updates messages are preserved after conversion', () => {});
  });
  describe('pending invitations and applications after promotion', () => {
    test.skip('pending invitation is no longer available on the community roleSet', () => {});
    test.skip('pending application is no longer available on the community roleSet', () => {});
  });
});
