// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/support-org-community-scope.it-spec.ts`); every title is kept below.
describe.skip('S-01 — the stored rules (P1, decision table)', () => {
  test.skip('S-01 — the organisation role set carries exactly the two Support rules, and nothing else for Support', () => {});
  test.skip('S-01 — invitation, email invitation and application carry the membership rule, never the (non-cascading) invite rule; the organisation, Space role set and platform carry none', () => {});
});
describe.skip('S-02 — who holds what: the 14 platform roles (P1, decision table)', () => {
  test.skip('S-02 — Platform Support (the platform-roles user and the shared persona) holds the two Support privileges and neither GRANT, ASSIGN nor org UPDATE', () => {});
  test.skip('S-02 — the organisation admin (control) holds invite, GRANT and ASSIGN but not the Support privilege; a plain registered user holds none', () => {});
  test.skip('S-02 — %s does not hold the Support privileges, GRANT or ASSIGN on the organisation role set', () => {});
});
describe.skip('S-03 — Support can never add anyone directly (P1, equivalence partitions)', () => {
  test.skip('S-03 — assigning Associate, Admin or Owner to a non-member is refused on the entry privilege, by both mutations, and nothing is written; the control (promoting a member) succeeds with one row', () => {});
});
describe.skip('S-04 — surfaces outside the Community tab stay closed to Support (P1, equivalence partitions)', () => {
  test.skip('S-04 — Support cannot change the application form, the organisation profile or its settings (each refused on UPDATE and left unchanged)', () => {});
  test.skip('S-04 — Support cannot drive the invitation lifecycle (REJECT on a pending, ARCHIVE on a rejected one): refused on UPDATE, state unchanged; revoking by delete is the allowed route', () => {});
});
describe.skip('S-05 — Content Full Access keeps exactly today\'s reach, no more (P1, decision table)', () => {
  test.skip('S-05 — Content Full Access cannot invite, resend, promote, remove or read the applications, and its APPROVE changes nothing; it can still revoke an invitation and reject an application (OP-6), unaudited', () => {});
});
describe.skip('S-06 — the reset is idempotent and keeps a pre-reset invitation revocable (P2, state transition)', () => {
  test.skip('S-06 — two resets leave the two Support rules unchanged (each exactly once) and the earlier invitation revocable by Support, with one audit row', () => {});
});
describe.skip('S-07 — an organisation not yet reset grants nothing until it is (P2, state transition; local stack only)', () => {
  test.skip('S-07 — before the reset the privilege is absent and invite, revoke and applications are refused with no audit row; after the reset all three work (local stack)', () => {});
});
