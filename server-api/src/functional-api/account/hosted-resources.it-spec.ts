// PHOENIX GAP: every case is about the VCs, innovation packs and hubs an organization or user account hosts, and
// Phoenix cannot create organizations, VCs, packs or hubs (no creation mutation in phoenix/internal/adapter/graphql/schema;
// HostedResources {agents, spaces, packs, homepages} is read-only). Hosted spaces are covered by the Phoenix scenario.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/account/hosted-resources.it-spec.ts`); every title is kept below.
describe.skip('hostedResources — viewer-scoped hosted resources', () => {
  test.skip('an associate who holds no Space role sees the ACCOUNT VC card and pack, not the HIDDEN ones, and the HIDDEN hub', () => {});
  test.skip('an organization admin gets the full view: the HIDDEN VC and pack are present and render', () => {});
  test.skip('an unrelated registered user sees the PUBLIC pack and the HIDDEN hub only; the store-listed ACCOUNT VC stays hidden', () => {});
  test.skip('an anonymous request gets hostedResources null and no error', () => {});
  test.skip('an unrelated registered user sees only a user account\'s PUBLIC pack and PUBLIC VC card: not its ACCOUNT or HIDDEN ones', () => {});
  test.skip('the owner of a user account sees their own PUBLIC, ACCOUNT and HIDDEN packs and VCs', () => {});
  test.skip('a hosted VC and a hosted hub are closed card types: id and profile, and id, nameID and profile', () => {});
  test.skip('a hosted hub offers no way into its account: selecting the hub\'s account is a validation error that returns no data', () => {});
  test.skip('the full account stays closed to an unrelated registered user', () => {});
  test.skip('a Platform Users Admin gets the full view of a user account, HIDDEN VC included, and still resolves the account', () => {});
  test.skip('a %s gets the full view of an organization account and still resolves the account', () => {});
  test.skip('an associate\'s ACCOUNT VC card still renders when the same operation also reads a VC profile directly (%s)', () => {});
  test.skip('once the associate role is removed, the former associate sees the PUBLIC pack and the hub only', () => {});
});
