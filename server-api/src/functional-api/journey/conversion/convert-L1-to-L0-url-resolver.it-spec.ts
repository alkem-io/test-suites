/**
 * Convert L1 to L0 — URL resolution cache (alkem-io/server#6020;
 * verified against server#5290, client-web#9481)
 *
 * Scenarios:
 * - The new L0 URL resolves to the promoted space (urlResolver -> Resolved, Space, correct id/level).
 * - The old L1 URL no longer resolves after promotion (urlResolver -> NotFound).
 */

// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Convert L1 to L0 - URL resolution cache', () => {
  test.skip('the L1 url resolves before conversion (precondition)', () => {});
  test.skip('the new L0 url resolves to the promoted space', () => {});
  test.skip('the old L1 url no longer resolves after promotion', () => {});
});
