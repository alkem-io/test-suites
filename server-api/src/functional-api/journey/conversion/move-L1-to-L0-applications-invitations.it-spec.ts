// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L1 to L0 - pre-existing applications and invitations', () => {
  test.skip('pending invitation is invalidated after cross-L0 move', () => {});
  test.skip('pending application is invalidated after cross-L0 move', () => {});
  test.skip('new invitation can be created after move', () => {});
  test.skip('new application can be submitted and approved after move', () => {});
});
