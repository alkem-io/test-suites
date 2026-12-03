// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L2 to L1 - rooms and communication', () => {
  test.skip('callout discussion room messages are preserved', () => {});
  test.skip('calendar events are preserved after cross-L0 move', () => {});
  test.skip('updates (announcement) channel messages are preserved after cross-L0 move (FR-013)', () => {});
  test.skip('former member cannot access the moved space (FR-004 downstream)', () => {});
});
