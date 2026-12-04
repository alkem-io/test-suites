// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Move L2 to L1 - basic', () => {
  test.skip('space stays at level L2 after the move (US2-AS1 / S4)', () => {});
  test.skip('moved space appears in target L1 (B1) subspaces', () => {});
  test.skip('moved space no longer nested under source L1 (A1)', () => {});
  test.skip('collaboration content is preserved (excluding profile urls)', () => {});
  test.skip('about fields are preserved or updated correctly after cross-L0 move', () => {});
  test.skip('visibility/privacy is preserved', () => {});
  test.skip('settings are preserved', () => {});
  test.skip('account is inherited from target L0 (FR-005)', () => {});
  test.skip('license subscriptions inherited from target L0', () => {});
  test.skip('moved space is first among target L1 (B1) subspaces (sort order 0)', () => {});
});
describe('Move L2 to L1 - rejections and authorization', () => {
  test.skip('rejects a non-admin caller — Space Admin (S9 / FR-012)', () => {});
  test.skip('rejects a non-admin caller — Non-space member (S9 / FR-012)', () => {});
  test.skip('rejects an L1 source — source must be L2 (S1)', () => {});
  test.skip('rejects an L0 source — source must be L2 (S1)', () => {});
  test.skip('rejects an L0 target — target must be L1 (S2)', () => {});
  test.skip('rejects an L2 target — target must be L1 (S2)', () => {});
  test.skip('rejects a same-L0 target — only cross-L0 supported (US2-AS3 / S3)', () => {});
  test.skip('rejects an invalid spaceL2ID', () => {});
  test.skip('rejects an invalid targetSpaceL1ID', () => {});
});
