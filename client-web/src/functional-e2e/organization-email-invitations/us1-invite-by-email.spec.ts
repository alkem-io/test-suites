// User Story 1: "An organization admin invites someone who is not on Alkemio yet,
// by email" (priority 1).
//
// server-api coverage (same scenarios as it-specs, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation-external.it-spec.ts
//
// @forge-acceptance
//
// AS1, AS2, AS4, AS5 and AS7 are driven through the real invite dialog and the
// Associates pending table by an organization admin who is NOT a platform admin
// (source-derived selectors — client-web/src/crd/components/community/
// InviteMembersDialog.tsx, .../organizationPages/settings/community/
// OrgInviteAssociatesDialogConnector.tsx, crd i18n community.en.json and
// spaceSettings.en.json). AS3, AS6 and AS8 are API acceptance walks: a typed
// address that belongs to a registered user, the no-invite-time-cap rule for
// emails and the authorization matrix have no UI path beyond what AS2/AS5
// already drive.
//
// AS2 → AS4 → AS7 are deliberately chained on the SAME address and session
// (AS4 repeats AS2's invite, AS7 revokes AS2's row and re-invites it), hence
// `describe.configure({ mode: 'serial' })` (the same serial discipline as the other organization walks).
//
// PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/organization-email-invitations/us1-invite-by-email.spec.ts).

import { test } from '@playwright/test';

test.describe('US1-AS1 — the dialog offers the registered-user search and email paste, the suggested language, a pre-filled message and the role choice', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('an organization admin who is not a platform admin sees all of them', async () => {});
});

test.describe('US1-AS2 → AS4 → AS7 — invite an unknown address, repeat it, then revoke and re-invite', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('US1-AS2: a pasted unknown address sent as Associate + Admin with a message and a language reads "Invitation sent", and the pending table shows an external row with the offered role, Revoke and Resend', async () => {});
  test('US1-AS4: inviting the same address again reads "Already invited" — no second row, no second email', async () => {});
  test('US1-AS7: Revoke (confirmed) removes the row and the record; re-inviting creates a fresh row and sends a new email', async () => {});
});

test.describe('US1-AS5 — a mixed batch gives every chip its own outcome', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('a picked user, a new address, a registered address and the picked user typed as an email: the picked user is invited once, the new address gets an email invitation, and no "role limit" outcome lands anywhere', async () => {});
});

test.describe('US1-AS3 — a registered user\'s stored address typed exactly is a normal invitation', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('the outcome is INVITED_TO_ROLE_SET for that user and no email-invitation row exists', async () => {});
});

test.describe('US1-AS6 — no invite-time role cap for an email invitee; the existing-user advisory is unchanged', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('with six admins an email invitation offering Admin is created and emailed, while a registered user gets the role-limit outcome', async () => {});
});

test.describe('US1-AS8 — who may invite by email, list, revoke and resend', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('a plain associate and a registered non-admin are refused the invite; an OWNER and platform support can invite, list, revoke and resend (workspace#090 re-allowed Support)', async () => {});
});
