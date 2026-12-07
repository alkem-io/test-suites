// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/organization/organization-edge.it-spec.ts`); every title is kept below.
describe.skip('Assign / Remove organization to community', () => {
  describe('Assign organizations', () => {
    describe('Assign same organization as member to same community', () => {
      test.skip('Idempotent for Space - no duplicate created', () => {});
      test.skip('Idempotent for Subspace - no duplicate created', () => {});
      test.skip('Idempotent for Subsubspace - no duplicate created', () => {});
    });
    describe('Assign different organization as member to same community', () => {
      test.skip('Successfully assigned to Space', () => {});
      test.skip('Successfully assigned to Subspace', () => {});
      test.skip('Successfully assigned to Subsubspace', () => {});
    });
    describe('Assign same organization as lead to same community', () => {
      test.skip('Idempotent for Space - no duplicate created', () => {});
      test.skip('Idempotent for Subspace - no duplicate created', () => {});
      test.skip('Idempotent for Subsubspace - no duplicate created', () => {});
    });
    describe('Assign different organizations as lead to same community', () => {
      test.skip('Error is thrown for Space', () => {});
      test.skip('Two organizations assinged to Subspace', () => {});
      test.skip('Two organizations assinged to Subsubspace', () => {});
    });
  });
});
