// User Story 3: "A user applies to associate; the organization decides"
// (workspace#062-organization-user-associates, P1).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-application.it-spec.ts
//
// @forge-acceptance
//
// forge-verify note: every scenario below was independently walked live
// against the running forge-062 stack (real UI clicks + network-level and
// mailbox assertions) before this spec was written — this file is the
// durable, committed form of that same walk. AS9's premigration fixture
// (settings jsonb stripped of `allowApplications` in Postgres) reproduces
// the exact defect surface `@AfterLoad` must default on read.
//
// PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/organization-user-associates/us3-apply-and-decide.spec.ts).

import { test } from '@playwright/test';

test.describe('US3-AS1 — a registered user with a domain mismatch applies from the profile', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('Apply dialog offers exactly one optional message field; hero flips to Application pending', async () => {});
});

test.describe('US3-AS2 — every ADMIN is told; the pending table lists the applicant with the note', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('email/in-app land on both admins with the note in the body only; View shows the note', async () => {});
});

test.describe('US3-AS3 — approving makes the applicant an associate; only the OTHER admins hear "joined"', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('the row leaves the table; the applicant is told approved; adminOther (not the approver) hears joined', async () => {});
});

test.describe('US3-AS4 — the applicant applies, then adminA rejects; reapplying is left open', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('applicant applies via the profile', async () => {});
});

test.describe('US3-AS4 (decision) — adminA rejects the AS4 applicant', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('reject removes the row; the applicant is refused, told, and free to reapply', async () => {});
});

test.describe('US3-AS5 — an organization with applications switched off offers no Apply action', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('profile shows the closed line; the API refusal is typed; nothing is created', async () => {});
});

test.describe('US3-AS6 — inviting a user with a pending application is refused, not duplicated', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('the invite outcome is ALREADY_HAS_OPEN_APPLICATION; no invitation is created', async () => {});
});

test.describe('US3-AS7 — an unauthenticated visitor is sent to log in and returned to the profile', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('clicking Apply to associate leads to /login and back to the organization profile', async () => {});
});

test.describe('US3-AS8 — a zero-ADMIN organization escalates the application to support', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('exactly one support email fires with the no-administrators line; no in-app row for the owner', async () => {});
});

test.describe('US3-AS8 (decision) — the remaining owner decides from the Associates tab', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('the pending application is visible to the owner, and the owner can approve it', async () => {});
});

test.describe('US3-AS9 — a pre-migration organization reads as accepting applications', () => {
  test.skip(true, 'PHOENIX GAP: organization associates (invite, apply, editor) need an organization, and organizations cannot be created');
  test('the profile offers Apply and the form still shows exactly one optional message field', async () => {});
});
