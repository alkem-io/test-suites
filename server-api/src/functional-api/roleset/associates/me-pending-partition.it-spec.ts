// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/me-pending-partition.it-spec.ts`); every title is kept below.
describe.skip('me query partition (US7-AS1, contract §5)', () => {
  test.skip('one Space invitation + one organization invitation + one organization application: the Space-shaped fields stay exact, the organization rows land only on the new fields', () => {});
  test.skip('US7-AS5 (organization side): deleting an organization with a pending application succeeds', () => {});
  test.skip('US7-AS4: removing an associate deletes their organization in-app notification rows', () => {});
});
