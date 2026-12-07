// PHOENIX GAP: organizations cannot be created — Phoenix has no createOrganization mutation (phoenix schema
// actors.graphql: "createOrganization is deferred until the model adds a create_organization graph factory"), and the
// scenario factory hosts spaces on the admin account with an empty organization placeholder.
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/roleset/associates/support-org-community-actions.it-spec.ts`); every title is kept below.
describe.skip('A-01 — repair an orphan by invitation: offer Admin, the invitee accepts (P1, use case)', () => {
  test.skip('A-01 — Support invites offering Admin, the offer is listed under Support, and on accept the invitee is Associate + Admin; two rows, attributed to Support', () => {});
});
describe.skip('A-02 — the offerer loses the Support credential before the accept (P1, state transition)', () => {
  test.skip('A-02 — the invitee is Associate without Admin, the withheld offer is reported and audited as standing_lost, attributed to Platform Support', () => {});
});
describe.skip('A-03 — the Owner cap at accept time: on the limit honoured, one over withheld (P2, boundary values)', () => {
  test.skip('A-03 — with two owners an Owner offer is honoured (3 of 3); with three owners at accept time it is withheld as role_limits', () => {});
});
describe.skip('A-04 — email-invitation audit rows carry no address (P2, use case; local stack only)', () => {
  test.skip('A-04 — invite, resend and revoke by email write three rows with no subject user and no address anywhere (local stack)', () => {});
});
describe.skip('A-05 — promote, demote and remove a member (P1, use case)', () => {
  test.skip('A-05 — each of the three calls takes effect and writes exactly one row, with the right outcome and action', () => {});
});
describe.skip('A-06 — application events, one row per state change (P1, state transition)', () => {
  test.skip('A-06 — approve adds the applicant with one row; reject, reopen, reject, archive leave four rows in order; an invalid event writes none', () => {});
});
describe.skip('A-07 — revoke a pending user invitation (P1, use case)', () => {
  test.skip('A-07 — Support revokes an invitation an organisation admin made: gone from both lists, one row on the invitee', () => {});
});
describe.skip('A-08 — the last owner cannot be removed, and no row is written (P2, boundary values)', () => {
  test.skip('A-08 — removing one of two owners works with one row; removing the last is refused with the minimum-limit error and no row', () => {});
});
describe.skip('A-09 — self-targeted Support actions are refused (P1, decision table)', () => {
  test.skip('A-09 — invite, own-address invite, self-approve, self-promote to Admin and Owner and removing an Admin role it does not hold are all refused with the self-target code; leaving the organisation works and writes no row', () => {});
});
describe.skip('A-10 — a self-offered Owner is withheld at accept (P2, state transition)', () => {
  test.skip('A-10 — an organisation admin who is also Support invites itself offering Owner, steps down, and on accept gets Associate only, audited as self_offer', () => {});
});
describe.skip('A-11 — organisation-admin actions write no Support row (P1, decision table)', () => {
  test.skip('A-11 — Support\'s promotion writes one row; the same actions by an organisation admin, and by an admin who is also Support, write none', () => {});
  test.skip('A-11 — an organisation admin\'s email invite, resend and revoke add no row to the organisation\'s trail: only Support\'s one row is there (local stack)', () => {});
});
describe.skip('A-12 — one invite call to two users writes one row per invitee (P1, use case; FR-015 per target, C-14)', () => {
  test.skip('A-12 — Support invites two registered users in one call: two pending invitations, and each invitee gains exactly one invite_user row naming its own invitation', () => {});
});
