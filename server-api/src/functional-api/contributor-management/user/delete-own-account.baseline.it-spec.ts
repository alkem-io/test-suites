// OUT OF DATE (2026-12-07): the PHOENIX GAP reason below no longer holds — users can be deleted since phoenix develop 78226a9 (parkActor); covered by delete-own-account.it-spec.ts.
// PHOENIX GAP: users cannot be deleted — Phoenix has no deleteUser / account-deletion mutation (no delete* mutation for
// actors in phoenix/internal/adapter/graphql/schema; only deleteLink / deletePost / deleteDocument / deleteFile / deleteStage).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/user/delete-own-account.baseline.it-spec.ts`); every title is kept below.
describe.skip('delete-own-account — T101 falsification gate (pre-repair stack only)', () => {
  test.skip('a plain user can call deleteUser on themselves, and it reports a post-commit error despite the account being gone', () => {});
});
