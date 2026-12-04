// PHOENIX GAP: users cannot be deleted — Phoenix has no deleteUser / account-deletion mutation (no delete* mutation for
// actors in phoenix/internal/adapter/graphql/schema; only deleteLink / deletePost / deleteDocument / deleteFile / deleteStage).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/user/delete-own-account.it-spec.ts`); every title is kept below.
describe.skip('delete-own-account — US1 happy path', () => {
  test.skip('a fresh user with no blockers deletes successfully, is de-identified, and leaves one surviving self-initiated audit row', () => {});
});
describe.skip('delete-own-account — US2 per-kind blocker equivalence', () => {
  test.skip('$kind blocks self deletion until resolved', () => {});
  test.skip('a truncated blocker list caps at 25, flags truncated, and reports accurate per-kind totals', () => {});
});
describe.skip('delete-own-account — US4 sole organization owner', () => {
  test.skip('a sole owner is blocked on self, unblocked once a second owner exists, and an admin can delete a sole owner directly', () => {});
  test.skip('the admin branch deletes a sole organization owner directly (support-route pass-through, FR-023)', () => {});
});
describe.skip('delete-own-account — US3 session freshness gate', () => {
  test.skip('a session older than the privileged window is refused SESSION_REFRESH_REQUIRED and deletes nothing', () => {});
  test.skip('a session with missing, zeroed, or unparseable created_at fails closed', () => {});
  test.skip('silent token rotation and idle renewal do not count as re-authentication', () => {});
  test.skip('a freshly minted session (the re-auth round trip analogue) deletes successfully', () => {});
});
describe.skip('delete-own-account — US5 external subscription + post-commit legs', () => {
  test.skip('an active Wingback subscription does not block deletion and its id is captured in the primary audit row', () => {});
  test.skip('post-commit legs are recorded as their own audited outcomes', () => {});
  test.skip('admin-on-other deletion audits initiator_role platform_admin and applies no freshness gate', () => {});
  test.skip('no departed user email survives in any audit details or in-app notification payload', () => {});
});
