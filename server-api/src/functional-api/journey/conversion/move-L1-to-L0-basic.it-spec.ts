// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L1 to L0 - basic', () => {
  test.skip('space level remains L1', () => {});
  test.skip('moved space appears in target L0 subspaces', () => {});
  test.skip('moved space no longer in source L0 subspaces', () => {});
  test.skip('collaboration is preserved (excluding profile urls)', () => {});
  test.skip('about fields are preserved or updated correctly after cross-L0 move', () => {});
  test.skip('all entity profile urls rebase to target L0 nameId after cross-L0 move', () => {});
  test.skip('L2 descendant entity profile urls rebase to target L0 nameId after cross-L0 move', () => {});
  test.skip('visibility/privacy is preserved', () => {});
  test.skip('settings are preserved', () => {});
  test.skip('L2 descendants move with parent', () => {});
  test.skip('L2 descendant level is unchanged', () => {});
  test.skip('L2 descendant collaboration is preserved (excluding profile urls)', () => {});
  test.skip('account is inherited from target L0', () => {});
  test.skip('license subscriptions inherited from target L0', () => {});
  test.skip('moved space is first in target L0 subspaces (sort order 0)', () => {});
});
