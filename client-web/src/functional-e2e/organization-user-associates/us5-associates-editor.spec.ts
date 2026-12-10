// User Story 5: "The Associates tab replaces the Community and Authorization
// tabs" (workspace#062-organization-user-associates, P2) — the browser halves:
// the `/settings/authorization` redirect (AS1), the row editor's three
// readable refusals (AS3) and the "switches live on Settings, none on
// Associates" split (AS4).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation.it-spec.ts
//   (role caps as typed outcomes) and the `usersInRoles` read behind AS2.
//
// @forge-acceptance
//
// Every refusal gets its own purpose-built organization so the caps never
// interfere: one filled to six Admins, one to three Owners, one whose only
// Owner is the row under edit. The UI actor is a fresh ASSOCIATE + ADMIN on
// all three (an admin holds the manage standing), and is never the row being
// edited, so each refusal is read off the cap under test rather than off the
// actor's own roles.
//
// The refusal copy is asserted as the English strings behind
// `org.associates.errors.limitAdmin` / `limitOwner` / `minOwner` in
// client-web's `contributorSettings.en.json` — the readable message the
// scenario demands, not whichever fallback the interface shows today.
//
// `baseTest.describe.configure({ mode: 'serial' })` forces one worker for the
// whole file (061/us1 precedent) so `beforeAll` cannot run twice under
// `fullyParallel`.
//
// Ported to Phoenix (2026-12-07): nothing in this file runs yet. Every walk opens an organization settings tab
// (`/organization/<handle>/settings/associates`, `/settings/authorization`, `/settings/settings`), and all of them
// show "Oops! … unavailable": PHOENIX DEFECT (DEFECT-1). The client's NativeOrganizationProfile query selects
// `can { invite }`, which Phoenix answers UNAVAILABLE for an organization (re-checked 2026-12-07 on a run-owned
// organization, as its admin and as a plain user).
//
// What is known behind the page, probed on 2026-12-07 so the walks can be ported as soon as the tabs load:
//   - AS1: the route already rewrites `/settings/authorization` to `/settings/associates`; the page under it is the
//     error page.
//   - AS2: an ADMIN who is not an associate exists in Phoenix: `setRoles(org, user, ["admin"])` on an
//     associate + admin leaves `members` reporting roles ["admin"].
//   - AS3: the server refuses all three through `setRoles`: a seventh Admin and a fourth Owner answer CONFLICT,
//     removing the sole Owner answers VALIDATION (`leave` for that Owner: FORBIDDEN); `rolePolicies` reports
//     admin max 6, owner min 1 max 3. What the row editor shows for them could not be read.
//   - AS4: the three membership switches are the `core.org_settings` keys `membership.allow_space_invitations`,
//     `allow_domain_join` and `allow_applications`.
// The pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us5-associates-editor.spec.ts).

import { test } from '@playwright/test';

const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

test.describe('US5-AS1 — the retired Authorization URL lands on the Associates tab', () => {
  test.skip(true, NOT_PORTED);
  test('/settings/authorization redirects to /settings/associates and shows the Associates card', async () => {});
  test('the tab strip is Profile / Account / Associates / Membership / Invitations / Settings — no Authorisation tab', async () => {});
});

test.describe('US5-AS2 — the list is the badged union of associates, admins and owners', () => {
  test.skip(true, NOT_PORTED);
  test('an ADMIN who is not an associate is listed with an Admin badge and no Associate badge', async () => {});
});

test.describe('US5-AS3 — the row editor refuses the seventh Admin, the fourth Owner and removing the last Owner, readably', () => {
  test.skip(true, NOT_PORTED);
  test('(a) toggling Admin on for a seventh admin shows the Admin-limit message and grants nothing', async () => {});
  test('(b) toggling Owner on for a fourth owner shows the Owner-limit message and grants nothing', async () => {});
  test('(c) confirming Remove on the sole Owner shows the Owner-minimum message and removes nothing', async () => {});
});

test.describe('US5-AS4 — the three membership switches live on Settings, none on Associates', () => {
  test.skip(true, NOT_PORTED);
  test('the Settings tab Membership card renders exactly the three switches, once each', async () => {});
  test('the Associates tab carries no settings switch at all', async () => {});
});
