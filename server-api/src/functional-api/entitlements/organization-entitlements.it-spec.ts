// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/entitlements/organization-entitlements.it-spec.ts`); every title is kept below.
describe.skip('Get Organization Account Authorization and License privileges ', () => {
  test.skip('No licenses assigned', () => {});
  test.skip('User admin of Organization with accountLicensesPlus assigned', () => {});
  describe('Account license plus cleanup', () => {
    test.skip('User admin of Organization with accountLicensesPlus assigned and created Space, VC and Innovation Pack', () => {});
  });
});
