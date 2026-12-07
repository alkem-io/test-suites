// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/organization-associate-application.it-spec.ts`); every title is kept below.
describe.skip('Organization associate applications (US3)', () => {
  test.skip('US3-AS1: a registered user applies with a note — application created', () => {});
  test.skip('contract §4 (discriminating): an existing ORGANIZATION_ASSOCIATE reads myMembershipStatus === MEMBER and is refused a duplicate application with ROLESET_ALREADY_MEMBER', () => {});
  test.skip('US3-AS5: switching allowApplications off refuses new applications (typed error, zero rows) but leaves an earlier pending application listed and approvable', () => {});
  test.skip('US3-AS3/AS4: APPROVE grants ASSOCIATE, REJECT does not and the applicant may apply again', () => {});
  test.skip('an associate-only persona cannot APPROVE an application', () => {});
  test.skip('US3-AS6: inviting an applicant with an open application is refused (ALREADY_HAS_OPEN_APPLICATION)', () => {});
  test.skip('US3-AS9: a pre-migration-shaped organization row reads allowApplications === true and the seeded question as optional', () => {});
});
