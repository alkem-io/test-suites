// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/invitations/invitation-organization-subspace.it-spec.ts`); every title is kept below.
describe.skip('Organization Space invitations — subspace ancestor chain (invitedToParent, spacesToJoinOnAccept)', () => {
  test.skip('space admin invites the organization to L2: invitedToParent is true and every ancestor Space is listed', () => {});
  test.skip('when the organization already belongs to L0, spacesToJoinOnAccept lists only L1 and L2', () => {});
  test.skip('an admin authorized only at L2 cannot invite into its parent (unchanged behavior)', () => {});
  test.skip('the inviting Space admin reads spacesToJoinOnAccept as null — denied without an error, no ancestor data leaked', () => {});
  test.skip('spacesToJoinOnAccept is not filtered per-ancestor: a private L0 root still appears in the invited organization admin\'s own read', () => {});
});
