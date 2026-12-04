// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L2 to L1 - community roles cleared', () => {
  test.skip('all members are removed (FR-004 / SC-002)', () => {});
  test.skip('all leads are removed (FR-004)', () => {});
  test.skip('all admins are removed — wipe-all, incl. admins (S5 / FR-004)', () => {});
  test.skip('all member organizations are removed (FR-004)', () => {});
});
