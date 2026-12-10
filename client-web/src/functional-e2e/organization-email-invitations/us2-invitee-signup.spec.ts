// User Story 2: "The invitee receives a dedicated email, signs up and responds"
// (priority 1).
//
// server-api coverage (registration precedence, conversion, deletion):
//   server-api/src/functional-api/roleset/associates/organization-email-invitation-registration.it-spec.ts
//   server-api/src/functional-api/notifications/organization/associate-email-invitation.it-spec.ts
//
// @forge-acceptance
//
// Not runnable on Phoenix today (re-checked on the local stack, 2026-12-07 — Phoenix 78226a9, client 60a2f211f).
// Organizations can be created now and `invite(organization, { emails: [<address>] })` answers SENT with a request
// carrying the address, but the story starts from the email, and three defects stand in its way:
//
// PHOENIX DEFECT (DEFECT-11): an organization email invitation sends no email. Probed twice: an address invited to
// an organization got no mail in 12 s (nor later), while an address invited to a Space in the same run got
// "Invitation to join <Space>" with its /home?dialog=invitations link; `resendInvitation` on the organization
// invitation answers without error and mails nothing either. In Phoenix the invitation mail is drafted only for a
// Space (internal/adapter/postgres/queries/notification_intake.sql, PendingNotificationInvitation joins `space` on
// the request's parent; internal/kind/notification_invitation.go builds "Invitation to join <space>" only).
//
// PHOENIX DEFECT (DEFECT-2): every invitation of this story offers "Associate + Admin", and an organization
// invitation offering Admin or Owner is refused NOT_ALLOWED, by address as well as by actor.
//
// PHOENIX DEFECT (DEFECT-1): AS3 and AS6 end on the organization's Associates tab, and every organization page shows
// the error page (Organization.can.invite is answered UNAVAILABLE).
//
// What is behind them (probed through the API with an Associate-only invitation, 2026-12-07): registering the
// invited address converts the invitation — the email row goes ARCHIVED and an INVITED request for the new user
// appears with the same roles, message, language and inviter, listed in the user's `viewer.pendingInvitations`
// with accept / reject; resending the consumed email row answers VALIDATION.
//
// The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-email-invitations/us2-invitee-signup.spec.ts).

import { test } from '@playwright/test';

const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';
const DEFECT_2 = 'PHOENIX DEFECT (DEFECT-2): an organization invitation offering Admin or Owner is refused NOT_ALLOWED';
const DEFECT_I1 =
  'PHOENIX DEFECT (DEFECT-11): an organization email invitation sends no email (the invitation mail is drafted only for a Space)';

test.describe('US2-AS1 / US2-AS7 — one dedicated email, message escaped and out of the subject', () => {
  // The case reads the one email the invited address receives; no email is sent (and the offered role it reads,
  // "Associate + Admin", cannot be offered — DEFECT-2).
  test.skip(true, DEFECT_I1);
  test('exactly one mail reaches the address: organization subject, inviter, organization, offered role, the escaped message and a link to the invitations entry point', async () => {});
});

test.describe('US2-AS2 → US2-AS3 — follow the link, register, find the invitation, accept it', () => {
  // AS2 follows the email's call-to-action link while logged out; there is no email, so no link to follow. The
  // Dutch case reads the dialog AS2 leaves open. AS3 continues the same session onto the organization's Associates
  // tab (DEFECT-1) and asserts the Admin role the invitation cannot offer (DEFECT-2).
  test.describe('the email link', () => {
    test.skip(true, DEFECT_I1);
    test('US2-AS2: a logged-out invitee following the link is sent to sign-up; after registering with the invited address the pending dialog lists the organization invitation with the role, the inviter and the message', async () => {});
    test('US2-AS2: the invitation dialog opens in the invitation\'s suggested language (Dutch)', async () => {});
  });
  test.describe('the Associates tab', () => {
    test.skip(true, `${NOT_PORTED}; also ${DEFECT_2}`);
    test('US2-AS3: accepting makes the invitee an associate and an admin, and the Associates tab badges both', async () => {});
  });
});

test.describe('US2-AS4 — a same-domain address with an open invitation is asked, not auto-joined', () => {
  // An API walk, but its subject is an open invitation offering Admin to a same-domain address ("exactly one Admin
  // invitation is pending"), which cannot be created.
  test.skip(true, DEFECT_2);
  test('registering succeeds, the user is not an associate, exactly one Admin invitation is pending with the original inviter; the control address with no invitation is auto-joined', async () => {});
});

test.describe('US2-AS6 — the email row is gone and the converted invitation is listed under the invitee', () => {
  test.skip(true, NOT_PORTED);
  test('the pending table shows the invitee by name with the offered role and Revoke, and no external row for their address', async () => {});
});
