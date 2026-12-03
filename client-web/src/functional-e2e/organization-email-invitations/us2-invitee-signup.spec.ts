// User Story 2: "The invitee receives a dedicated email, signs up and responds"
// (priority 1).
//
// server-api coverage (registration precedence, conversion, deletion):
//   server-api/src/functional-api/roleset/associates/organization-email-invitation-registration.it-spec.ts
//   server-api/src/functional-api/notifications/organization/associate-email-invitation.it-spec.ts
//
// @forge-acceptance
//
// AS1/AS7 read the real email out of MailSlurper. AS2 → AS3 are one chained
// walk on the SAME logged-out browser session: follow the email's call to
// action, land on sign-up with the return URL preserved, register the invited
// address (Kratos — the multi-step sign-up form itself is not this feature's
// concern and does not drive reliably headless, see language-offer/
// us1-signup-offer.spec.ts), sign in from that page and find the organization
// invitation in the pending-invitations dialog, then accept it. AS4 (a
// same-domain address is asked, not auto-joined, with a control) and AS6 (the
// admin's pending table) run against a verified organization whose domain and
// "matching domain may join" switch are on.
//
// Serial: the walks share one organization, one MailSlurper mailbox and a
// handful of Kratos registrations (see the --workers=1 note in the test plan).
//
// PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/organization-email-invitations/us2-invitee-signup.spec.ts).

import { test } from '@playwright/test';

test.describe('US2-AS1 / US2-AS7 — one dedicated email, message escaped and out of the subject', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('exactly one mail reaches the address: organization subject, inviter, organization, offered role, the escaped message and a link to the invitations entry point', async () => {});
});

test.describe('US2-AS2 → US2-AS3 — follow the link, register, find the invitation, accept it', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('US2-AS2: a logged-out invitee following the link is sent to sign-up; after registering with the invited address the pending dialog lists the organization invitation with the role, the inviter and the message', async () => {});
  test('US2-AS2: the invitation dialog opens in the invitation\'s suggested language (Dutch)', async () => {});
  test('US2-AS3: accepting makes the invitee an associate and an admin, and the Associates tab badges both', async () => {});
});

test.describe('US2-AS4 — a same-domain address with an open invitation is asked, not auto-joined', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('registering succeeds, the user is not an associate, exactly one Admin invitation is pending with the original inviter; the control address with no invitation is auto-joined', async () => {});
});

test.describe('US2-AS6 — the email row is gone and the converted invitation is listed under the invitee', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('the pending table shows the invitee by name with the offered role and Revoke, and no external row for their address', async () => {});
});
