// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L2 to L1 - auto-invite disabled (US4-AS2)', () => {
  test.skip('no invitations created when autoInvite is false', () => {});
});
describe('Move L2 to L1 - auto-invite enabled (US4-AS1)', () => {
  test.skip('auto-invite creates invitations for overlapping former members (FR-011)', () => {});
});
