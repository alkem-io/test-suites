// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/invitations/invitation-organization.it-spec.ts`); every title is kept below.
describe.skip('Organization Space invitations — GATE 0 core roleset flow', () => {
  test.skip('GATE 0 — space admin invites an organization as Member; the org ADMIN sees and accepts it', () => {});
  test.skip('the org OWNER can also accept on behalf of the organization', () => {});
  test.skip('an ADMIN who is not an ASSOCIATE can also accept on behalf of the organization', () => {});
  test.skip('a Member + Lead invitation, once accepted, grants both roles', () => {});
  test.skip('an ASSOCIATE who is not an admin/owner cannot ACCEPT on the organization behalf', () => {});
  test.skip('a global admin cannot ACCEPT on the organization behalf, but can revoke the invitation', () => {});
  test.skip('REJECT leaves the organization out of the Space', () => {});
  test.skip('a global admin cannot REJECT on the organization behalf — only revoke (FR-010)', () => {});
});
describe.skip('Organization Space invitations — opt-out (allowSpaceInvitations)', () => {
  test.skip('an organization that opted out cannot be invited', () => {});
  test.skip('opting out AFTER a pending invitation leaves it listed and acceptable', () => {});
});
describe.skip('Organization Space invitations — invalid extra role', () => {
  test.skip('inviting an organization with the Admin extra role (policy forbids it) is rejected, nothing created', () => {});
});
describe.skip('Organization Space invitations — already member / already invited', () => {
  test.skip('inviting an already-invited organization returns ALREADY_INVITED_TO_ROLE_SET', () => {});
  test.skip('inviting an already-member organization returns ALREADY_MEMBER_OF_ROLE_SET', () => {});
});
describe.skip('Organization Space invitations — Lead role limit', () => {
  test.skip('two granted Lead organizations block a third Lead invitation', () => {});
  test.skip('one granted Lead plus one pending Lead invitation also blocks a third; revoking the pending one frees the slot', () => {});
});
describe.skip('Organization Space invitations — accept-time Lead downgrade', () => {
  test.skip('a pending Lead invitation is downgraded to Member if the Lead slots fill before acceptance', () => {});
});
describe.skip('Organization Space invitations — zero-admin organization notice', () => {
  test.skip('inviting an organization with no admins or owners still creates the invitation, with an informational notice', () => {});
});
describe.skip('Organization Space invitations — invitee actor-type validation', () => {
  test.skip('inviting a non-contributor actor (the Space itself) is rejected and does not wedge later invites/applications', () => {});
});
describe.skip('Organization Space invitations — the Space admin can manage the organization afterwards (R32)', () => {
  test.skip('promotes the accepted organization to Lead and demotes it again', () => {});
  test.skip('removes the accepted organization from the Space', () => {});
  test.skip('still cannot ADD an organization that is not already in the Space', () => {});
  test.skip('a Space member who is not an admin can do none of it', () => {});
});
