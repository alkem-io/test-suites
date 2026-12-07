// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L2 to L1 - platform-admin gate (FR-012 / S9)', () => {
  test.skip('Space Admin cannot execute the move', () => {});
  test.skip('Space Member cannot execute the move', () => {});
  test.skip('Non-space member cannot execute the move', () => {});
  test.skip('Platform Resource Admin (the harness admin) can execute the move; stays L2', () => {});
});
describe('Move L2 to L1 - privacy recompute (FR-006 / US2-AS4 / SC-003 / S7)', () => {
  describe('public source → private destination chain revokes anonymous read', () => {
    test.skip('anonymous can read the public L2 BEFORE the move', () => {});
    test.skip('after moving into the private chain, anonymous access is revoked entirely (recomputed access)', () => {});
  });
  describe('private source → public destination chain grants anonymous read', () => {
    test.skip('anonymous has no access to the public L2 under a private chain BEFORE the move', () => {});
    test.skip('after moving into the public chain, anonymous can read (no stale lockout)', () => {});
  });
});
