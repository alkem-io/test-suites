// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/organization/organization-self-removal.it-spec.ts`); every title is kept below.
describe.skip('@forge-acceptance Organization self-removal from a Space community', () => {
  test.skip('US3-AS3 associate-only of A is denied', () => {});
  test.skip('US3-AS4 admin of B is denied', () => {});
  test.skip('US3-AS5 unrelated user is denied', () => {});
  test.skip('US3-AS1 org admin removes A from S1', () => {});
  test.skip('US3-AS2 org owner removes A from S (cascade to S2)', () => {});
  test.skip('US3-AS6 space admin path unchanged', () => {});
  test.skip('US3-AS7 generic removeRole twin', () => {});
  test.skip('US3-AS7 generic removeRole: associate-only of A is denied (SC-002)', () => {});
  test.skip('US3-AS7 generic removeRole: unrelated user is denied (SC-002)', () => {});
  test.skip('US3-AS4 non-host: admin of host organization A cannot remove organization B', () => {});
  test.skip('US3-AS1 non-host: admin of organization B removes B from S', () => {});
  test.skip('FR-007 the self-removal grant does not stick to the Space role set', () => {});
  test.skip('US3-AS8 org admin cannot drop A\'s LEAD on its own; leaving as Member revokes Lead too', () => {});
});
