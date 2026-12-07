// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/organization/organization-owner.it-spec.ts`); every title is kept below.
describe.skip('Organization Owner', () => {
  test.skip('should create organization owner', () => {});
  test.skip('should add same user as owner of 2 organization', () => {});
  test.skip('should remove user owner from organization', () => {});
  test.skip('should not remove the only owner of an organization', () => {});
  test.skip('should not return user credentials for removing user not owner of an Organization', () => {});
  test.skip('should not result in additional credential for assigning same organization owner twice', () => {});
});
