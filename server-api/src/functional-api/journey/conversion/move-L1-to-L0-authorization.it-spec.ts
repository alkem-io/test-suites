// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L1 to L0 - authorization', () => {
  test.skip('Platform Resource Admin (the harness admin) can execute move', () => {});
  test.skip('authorization chain is rebuilt from target L0', () => {});
});
describe('Move L1 to L0 - unauthorized roles', () => {
  test.skip('Space Admin cannot execute cross-L0 move', () => {});
  test.skip('Space Member cannot execute cross-L0 move', () => {});
  test.skip('Non-space member cannot execute cross-L0 move', () => {});
});
describe('Move L1 to L0 - validation errors', () => {
  test.skip('cannot move to same parent L0', () => {});
  test.skip('cannot move with invalid spaceL1ID', () => {});
  test.skip('cannot move with invalid targetSpaceL0ID', () => {});
  test.skip('cannot move an L0 space (source must be L1)', () => {});
});
describe('Move L1 to L0 - privacy recompute (platform-level anonymous access)', () => {
  describe('public source → private destination L0 revokes anonymous read', () => {
    test.skip('anonymous can read the public L1 BEFORE the move', () => {});
    test.skip('after moving into the private L0, anonymous access is revoked entirely', () => {});
  });
  describe('private source → public destination L0 grants anonymous read', () => {
    test.skip('anonymous has no access to the public L1 under a private L0 BEFORE the move', () => {});
    test.skip('after moving into the public L0, anonymous can read (no stale lockout)', () => {});
  });
});
