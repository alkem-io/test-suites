// PHOENIX GAP: users cannot be deleted — Phoenix has no deleteUser / account-deletion mutation (no delete* mutation for
// actors in phoenix/internal/adapter/graphql/schema; only deleteLink / deletePost / deleteDocument / deleteFile / deleteStage).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/user/deleted-user-session-orphan.it-spec.ts`); every title is kept below.
describe.skip('deleted user - orphaned bearer', () => {
  test.skip('SRA-G5 - an orphaned actor degrades identically to an anonymous caller', () => {});
  test.skip('SRA-R2 - no BAD_USER_INPUT or FORBIDDEN from the orphaned-token request', () => {});
  test.skip('SRA-R3 - a second user is untouched by the first user deletion', () => {});
  test.skip('SRA-E1 - a user with no identity reference deletes cleanly', () => {});
  test.skip('SRA-E2 - repeated deletion is answered with the generic code, never a revocation error', () => {});
  test.skip('SRA-E3 - deletion with deleteIdentity false still succeeds', () => {});
  test.skip('SRA-N1 - no token material on the deletion response surface', () => {});
});
