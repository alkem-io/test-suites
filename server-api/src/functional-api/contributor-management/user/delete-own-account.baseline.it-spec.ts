// Not a Phoenix matter (re-checked 2026-12-14 on develop 3f4861a). The legacy case was a one-off gate for the old
// server before its repair (054-delete-own-account, T101): it asserted that `deleteUser` on oneself reported an error
// although the account was gone — a defect, read back with SQL — and ran only with RUN_DELETE_ACCOUNT_BASELINE_GATE.
// Phoenix has no such stack: a user deletes their own account with `parkActor(id, SCRUB)` and gets no error
// (delete-own-account.it-spec.ts, 'a user with nothing to resolve is allowed, deletes the account and is gone'), and
// specs here do not read the database. The title stays so the legacy case is not lost; there is nothing to write.
// The legacy body is in git history (`git show f6fdba58^:server-api/src/functional-api/contributor-management/user/delete-own-account.baseline.it-spec.ts`).
describe.skip('delete-own-account — T101 falsification gate (pre-repair stack only)', () => {
  test.skip('a plain user can call deleteUser on themselves, and it reports a post-commit error despite the account being gone', () => {});
});
