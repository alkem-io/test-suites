// OUT OF DATE (2026-12-07): the PHOENIX GAP reason below no longer holds — packs can be created since phoenix develop 78226a9; the allowance is covered by innovation-pack/innovation-pack-lifecycle.it-spec.ts and -delete.it-spec.ts.
// PHOENIX GAP: innovation packs cannot be created — Phoenix has no pack creation (createSpace takes no kind; the lib
// README lists packs among the uncreatable entities), and the VC Campaign role grants no plan (ENT-01, see
// user-entitlements.it-spec.ts). The pack allowance itself is reported: viewer.account.canCreate kind "pack".
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/entitlements/innovation-packs-functional-entitlements.it-spec.ts`); every title is kept below.
describe.skip('Functional tests - Innovation Pack', () => {
  describe('VC Campaign user innovation pack creation', () => {
    test.skip('User: VC campaign has license $availableEntitlements to creates an innovation pack with name: $packName', () => {});
    test.skip('Create a innovation pack over the license limit', () => {});
  });
});
