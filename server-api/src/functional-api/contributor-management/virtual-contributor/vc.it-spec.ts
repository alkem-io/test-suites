// PHOENIX GAP: virtual contributors cannot be created — Phoenix has no VC creation mutation (no createVirtualContributor
// in phoenix/internal/adapter/graphql/schema; Agent is read-only: node / actors / hosted.agents).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/virtual-contributor/vc.it-spec.ts`); every title is kept below.
describe.skip('Virtual Contributor', () => {
  test.skip('should not delete user who hosts an account', () => {});
  test.skip('should return invitations after virtual contributor is removed', () => {});
  test.skip('query virtual contributor data', () => {});
});
