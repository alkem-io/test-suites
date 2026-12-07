// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/organization-associate-invitation.it-spec.ts`); every title is kept below.
describe.skip('Organization associate invitations (US1)', () => {
  test.skip('US1-AS2: ADMIN invites [ASSOCIATE] → INVITED_TO_ROLE_SET, listed under the organization pending section', () => {});
  test.skip('US1-AS5: both an OWNER-not-exclusively-admin and an ADMIN-not-associate may offer any extra role (R1 — no inviter ceiling)', () => {});
  test.skip('US1-AS6 (081): an unknown email on an organization role set creates a platform invitation', () => {});
  test.skip('US1-AS4: already an associate / already invited / has an open application → typed outcomes, no second row', () => {});
  test.skip('US1-AS3: the extra-role caps (Admin max 6, Owner max 3) are enforced at invite time counting granted plus pending, and revoking a pending offer frees the next one', () => {});
  test.skip('US1-AS7: revoking a pending invitation removes it from the invitee\'s own pending list', () => {});
  test.skip('US1-AS8: a plain associate (no manager credential) cannot invite through the API', () => {});
});
describe.skip('Organization associate invitations — the invitee responds (US2)', () => {
  test.skip('US2-AS6: accepting [ADMIN] grants ASSOCIATE + ADMIN and the account-admin standing (R1, documented consequence)', () => {});
  test.skip('US2-AS5: accepting [OWNER] after the cap is reached grants ASSOCIATE only and reports the withheld role', () => {});
  test.skip('US2-AS3/AS7: REJECT leaves the invitee not-an-associate and a fresh invitation can be created afterwards', () => {});
  test.skip('US2-AS8: an offered role is withheld when the offerer has lost organization-admin standing by accept time (stale-authority re-check)', () => {});
  test.skip('US2-AS9 (090): a Platform Support invitation offering Admin is created and listed with its offer', () => {});
  test.skip('an associate-only persona cannot ACCEPT an invitation on someone else\'s behalf', () => {});
});
