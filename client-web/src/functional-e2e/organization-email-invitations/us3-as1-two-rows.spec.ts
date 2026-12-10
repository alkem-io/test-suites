// US3-AS1 (review-fix walk): two open email invitations on one organization.
// Resend on row A and then, immediately, on row B must both dispatch (per-row
// in-flight state: A's pending request must not block B), +1 mail each; a second
// Resend on A inside the window shows an ERROR toast "Already resent recently".
//
// @forge-acceptance
//
// Not runnable on Phoenix today (re-checked on the local stack, 2026-12-07 — Phoenix 78226a9, client 60a2f211f).
// Organizations can be created now and two email invitations on one organization can be made through the API, but:
//
// PHOENIX DEFECT (DEFECT-1): the two rows are in the organization's Associates pending table
// (/organization/<nameID>/settings/community), and every organization page shows the error page "Oops! Looks like
// something went wrong: unavailable" — the client's NativeOrganizationProfile query selects `can { … invite … }` on
// the organization and Phoenix answers the whole node UNAVAILABLE (walked as an organization admin, 2026-12-07).
//
// Behind it the walk would meet two more: an organization email invitation sends no email, so neither Resend adds
// a mail (DEFECT-11, see us2-invitee-signup.spec.ts), and the readable "Already resent recently" toast is not shown
// for Phoenix's INVITATION_RESEND_TOO_SOON (the CLIENT GAP in us3-resend.spec.ts).
//
// The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-email-invitations/us3-as1-two-rows.spec.ts).

import { test } from '@playwright/test';

test.describe('us3-as1-two-rows', () => {
  test.skip(
    true,
    'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)'
  );
  test('US3-AS1: Resend A then B back-to-back dispatches both; a second Resend on A is an error toast', async () => {});
});
