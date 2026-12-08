// PHOENIX GAP: virtual contributors cannot be created — Phoenix has no VC creation mutation (no createVirtualContributor
// in phoenix/internal/adapter/graphql/schema; Agent is read-only: node / actors / hosted.agents).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/entitlements/vc-functional-entitlements.it-spec.ts`); every title is kept below.
describe.skip('Functional tests - VC', () => {
  describe('VC Campaign user vc creation', () => {
    test.skip('User: VC campaign has license $availableEntitlements to creates a vc with name: $vcName', () => {});
    test.skip('Create a vc over the license limit', () => {});
  });
});
