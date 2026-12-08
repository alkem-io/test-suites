// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/organization/organization-settings.it-spec.ts`); every title is kept below.
describe.skip('Organization settings', () => {
  describe('DDT user WITH privileges to update organization settings', () => {
    test.skip('User: "$userRole" is able to update organization settings ', () => {});
  });
  describe('DDT user WITHOUT privileges to update organization settings', () => {
    test.skip('User: "$userRole" is refused, when intend to update organization settings ', () => {});
  });
  describe('Unverified organization - domain match', () => {
    test.skip('don\'t assign new user to organization,domain setting enabled', () => {});
    test.skip('don\'t assign new user to organization, domain setting disabled', () => {});
    test.skip('don\'t assign new user with different domain to organization,domain setting enabled', () => {});
  });
  describe('Verified organization - domain match', () => {
    test.skip('assign new user to organization,domain setting enabled', () => {});
    test.skip('don\'t assign new user to organization, domain setting disabled', () => {});
    test.skip('don\'t assign new user with different domain to organization,domain setting enabled', () => {});
  });
});
describe.skip('Organization settings — allowSpaceInvitations (061)', () => {
  test.skip('a fresh organization reads allowSpaceInvitations as true by default', () => {});
  test.skip('allowSpaceInvitations round-trips false then true', () => {});
  test.skip('an update carrying only allowUsersMatchingDomainToJoin leaves allowSpaceInvitations unchanged', () => {});
  test.skip('an ASSOCIATE with no manager credential cannot update organization settings', () => {});
});
describe.skip('User notification settings — organisation invited to a Space (US2-AS6)', () => {
  test.skip('adminSpaceCommunityInvitation round-trips off then on', () => {});
});
describe.skip('Organization settings — allowApplications (062, US5-AS4/US6-AS1)', () => {
  test.skip('a fresh organization reads allowApplications as true by default', () => {});
  test.skip('allowApplications round-trips false then true', () => {});
  test.skip('an update carrying only allowUsersMatchingDomainToJoin leaves allowApplications unchanged (nullable input)', () => {});
  test.skip('an ASSOCIATE with no manager credential cannot update allowApplications (US5-AS4 API half)', () => {});
});
describe.skip('User notification settings — the five new associate rows (062, US6-AS1/AS3)', () => {
  test.skip('the five rows read on by default and round-trip off then on', () => {});
  test.skip('a user row SQL-stripped of the five keys reads all-on (@AfterLoad backstop, US6-AS3)', () => {});
});
