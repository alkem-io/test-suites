// PHOENIX GAP: users cannot be deleted — Phoenix has no deleteUser / account-deletion mutation (no delete* mutation for
// actors in phoenix/internal/adapter/graphql/schema; only deleteLink / deletePost / deleteDocument / deleteFile / deleteStage).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/user/account-deletion-portable.it-spec.ts`); every title is kept below.
describe.skip('account deletion — portable delta (054)', () => {
  test.skip('TC-01 — a raw-API self-deletion cannot bypass the session-age gate', () => {});
  test.skip('TC-02 — the preflight answers over a bearer and reports the session as not fresh', () => {});
  test.skip('TC-05 — the admin blocked path keeps its pre-existing exception shape', () => {});
  test.skip('TC-18 — a plain user cannot delete another user (ratified by the QA lead)', () => {});
});
