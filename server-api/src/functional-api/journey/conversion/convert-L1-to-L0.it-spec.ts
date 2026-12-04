/**
 * Convert L1 to L0 — pending invitations & applications (alkem-io/server#6019)
 *
 * Scenarios:
 * - A pending invitation is no longer available on the community roleSet after L1 -> L0 conversion.
 * - A pending application is no longer available on the community roleSet after L1 -> L0 conversion.
 */

// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Convert L1 to L0 - applications and invitations', () => {
  test.skip('visibility is preserved after conversion', () => {});
  test.skip('settings are preserved after conversion', () => {});
  test.skip('pending invitation is no longer available after conversion', () => {});
  test.skip('pending application is no longer available after conversion', () => {});
});
