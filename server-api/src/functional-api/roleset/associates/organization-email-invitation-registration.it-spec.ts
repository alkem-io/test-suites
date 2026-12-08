// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/organization-email-invitation-registration.it-spec.ts`); every title is kept below.
describe.skip('An open invitation wins over the domain auto-join (US2)', () => {
  test.skip('US2-AS4: the organization is verified and its domain door is open', () => {});
  test.skip('US2-AS4/AS6/US4-AS2: registering with an invited same-domain address succeeds, does not auto-join, and leaves exactly one converted invitation carrying roles, inviter, message and language', () => {});
  test.skip('US2-AS3: accepting the converted invitation grants Associate + Admin', () => {});
  test.skip('control: an address on the same domain with no invitation is still auto-joined at registration', () => {});
  test.skip('US4-AS3: deleting the account erases every email-invitation record for the address, and registering the address again finds nothing', () => {});
});
describe.skip('A consumed invitation is never converted again (US4-AS4)', () => {
  test.skip('registering an address whose record is already consumed creates no invitation and no membership', () => {});
});
describe.skip('The offered Owner role is withheld at accept time when the cap is full (US2-AS5)', () => {
  test.skip('an Owner offer made by email is created; once the cap is full the invitee registers, accepts and becomes an associate only', () => {});
});
describe.skip('Deleting an organization removes its open email invitations (US4-AS6)', () => {
  test.skip('the platform invitation does not outlive its organization', () => {});
});
