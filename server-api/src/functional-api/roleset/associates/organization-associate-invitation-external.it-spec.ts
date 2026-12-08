// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/organization-associate-invitation-external.it-spec.ts`); every title is kept below.
describe.skip('Invite an unregistered address to an organization (US1)', () => {
  test.skip('US1-AS2/US3-AS1: an unknown address becomes a platform invitation carrying the offered roles, the message and the language, listed as created by the admin, with exactly one email', () => {});
  test.skip('US1-AS4: inviting the same address again reports it as already invited — no second row, no second email', () => {});
  test.skip('US1-AS3: a registered user\'s stored address typed exactly is a normal invitation to that user — no email-invitation row', () => {});
  test.skip('US1-AS5: a mixed batch gives every invitee its own outcome — a picked user once, a new address, a registered address — and no role-limit outcome lands anywhere', () => {});
  test.skip('US1-AS7: revoking removes the row, a later sign-up finds no invitation, and re-inviting creates a fresh row and sends a new email', () => {});
  test.skip('US1-AS8: a plain associate and a registered non-admin are refused every email-invitation call; an ADMIN-not-associate and an OWNER are not', () => {});
  test.skip('US1-AS8 (090): Platform Support may invite, list, resend and revoke email invitations on an organisation', () => {});
  test.skip('boundary: a 128-character address is accepted and emailed', () => {});
});
describe.skip('Resend an organization email invitation (US3)', () => {
  test.skip('US3-AS1/AS3: one resend sends one email naming the resending admin and leaves the row unchanged; an immediate second resend is throttled and sends nothing; another invitation is independent', () => {});
  test.skip('US3-AS6: when the original inviter has been deleted another admin can still resend — the email goes out and the recorded inviter is unchanged', () => {});
});
describe.skip('Extra-role caps do not apply to an email invitee at invite time', () => {
  test.skip('US1-AS6: with six admins an email invitation offering Admin is still created and emailed, while the same offer to a registered user keeps the invite-time notice', () => {});
});
