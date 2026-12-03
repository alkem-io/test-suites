// PHOENIX GAP: innovation packs cannot be created and there is no transfer mutation (no transfer* in
// phoenix/internal/adapter/graphql/schema; AccountSummary.canAcceptTransfer is readable only).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/account/transfer-innovation-pack-to-account.it-spec.ts`); every title is kept below.
describe.skip('Transfer innovation pack to Account', () => {
  test.skip('Global Admin transfer innovation pack from Organization account to User account without valid entitlements', () => {});
  test.skip('Support Admin cannot transfer an innovation pack (Slice B: transfers are Platform Resource Admin\'s); the pack stays', () => {});
  test.skip('BetaTester FAILS to transfer innovation pack from own account to another user account', () => {});
  test.skip('BetaTester FAILS to transfer innovation pack from own account to another user account without valid entitlements', () => {});
  test.skip('Registered user FAILS to transfer innovation pack from another account to its own account', () => {});
});
