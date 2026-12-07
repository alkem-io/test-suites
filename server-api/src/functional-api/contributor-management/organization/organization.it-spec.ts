// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/organization/organization.it-spec.ts`); every title is kept below.
describe.skip('Organization', () => {
  describe('create', () => {
    test.skip('should create', () => {});
    test.skip('should FAIL on breaking unique nameID', () => {});
    test.skip('should FAIL on breaking unique displayName', () => {});
  });
  describe('update', () => {
    test.skip('should update', () => {});
    test.skip('should FAIL on breaking unique displayName', () => {});
  });
  describe('delete', () => {
    test.skip('should delete', () => {});
    test.skip('should FAIL on unknown id', () => {});
  });
});
