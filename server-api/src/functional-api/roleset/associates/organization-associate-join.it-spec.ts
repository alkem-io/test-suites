// OUT OF DATE (2026-12-07): the PHOENIX GAP reason below no longer holds — organisations can be created since phoenix develop 78226a9; joining by e-mail domain is covered by contributor-management/organization/organization-settings.it-spec.ts.
// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/organization-associate-join.it-spec.ts`); every title is kept below.
describe.skip('Organization live join door (US4)', () => {
  test.skip('US4-AS1: verified + domain match + switch on → ELIGIBLE_TO_JOIN, and joining makes the viewer an associate', () => {});
  test.skip('US4-AS6: an existing associate sees no join or apply action (ALREADY_ASSOCIATE)', () => {});
  test.skip('US4-AS5: a fresh registration with a matching domain auto-joins (registration path, unchanged)', () => {});
  test.skip('US4-AS2: switch off → ELIGIBLE_TO_APPLY, and a direct join call is refused (ROLESET_JOIN_NOT_ELIGIBLE)', () => {});
  test.skip('US4-AS3: an unverified organization with the switch on still refuses a direct join (verification gate)', () => {});
  test.skip('US4-AS4: a user whose domain does not match is refused', () => {});
});
