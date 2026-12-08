// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/organization/organization.it-spec.ts`); every title is kept below.
describe.skip('Assign / Remove organization to community', () => {
  describe('Assign organization', () => {
    test.skip('Assign organization as member to space', () => {});
    test.skip('Assign organization as member to subspace', () => {});
    test.skip('Assign organization as member to subsubspace', () => {});
    test.skip('Assign organization as lead to space', () => {});
    test.skip('Assign organization as lead to subspace', () => {});
    test.skip('Assign organization as lead to subsubspace', () => {});
  });
  describe('Remove organization', () => {
    test.skip('Remove organization as member from subsubspace', () => {});
    test.skip('Remove organization as member from subspace', () => {});
    test.skip('Remove organization as member from space', () => {});
    test.skip('Remove organization as lead from subsubspace', () => {});
    test.skip('Remove organization as lead from subspace', () => {});
    test.skip('Remove organization as lead from space', () => {});
  });
});
describe.skip('Direct organisation add is gone at Slice B', () => {
  test.skip('the harness admin cannot add a NEW organisation directly; the role set is unchanged', () => {});
});
