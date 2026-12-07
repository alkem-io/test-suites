// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/organization/organization2.it-spec.ts`); every title is kept below.
describe.skip('Organization role', () => {
  test.skip('Organization role - assignment to 1 Organization, Space, Subspace, Subsubspace', () => {});
});
