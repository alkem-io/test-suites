// PHOENIX GAP: users cannot be deleted — Phoenix has no deleteUser / account-deletion mutation (no delete* mutation for
// actors in phoenix/internal/adapter/graphql/schema; only deleteLink / deletePost / deleteDocument / deleteFile / deleteStage).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/user/delete-user.it-spec.ts`); every title is kept below.
describe.skip('Delete user', () => {
  test.skip('should delete created user', () => {});
  test.skip('should receive a message for deleting already deleted user', () => {});
  test.skip('should receive a message for deleting unexisting user', () => {});
  test.skip('should not get result for quering deleted user', () => {});
});
