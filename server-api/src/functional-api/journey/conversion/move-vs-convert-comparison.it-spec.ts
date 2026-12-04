// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Same-L0 vs Cross-L0 demotion comparison', () => {
  describe('Cross-L0 moveSpaceL1ToSpaceL2 removes admins', () => {
    test.skip('cross-L0: admins are REMOVED', () => {});
    test.skip('cross-L0: members are REMOVED', () => {});
    test.skip('cross-L0: account inherited from target L0', () => {});
    test.skip('cross-L0: profile url is updated after move', () => {});
  });
  describe('Cross-L0 move revokes room memberships', () => {
    test.skip('cross-L0: updates room messages are preserved after move', () => {});
    test.skip('cross-L0: former member loses access', () => {});
  });
});
