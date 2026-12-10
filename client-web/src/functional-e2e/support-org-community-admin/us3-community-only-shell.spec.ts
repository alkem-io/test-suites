// User Story 3 (workspace#090, server#6692 / server#6708 / client-web#10468):
// "Support reaches the Community tab and nothing else, and cannot elevate itself".
//
// W-02: every other settings path of an organisation leads a Platform Support
// user back to the Community tab, whose tab strip holds that tab alone; an
// organisation admin keeps the full six-tab shell (the positive control, which
// also guards the catch-all redirect that was rewritten for this change).
// W-03: the self-target refusal reaches the user as the one dedicated message,
// once, and changes nothing.
//
// The API half of the same rules (what the server refuses, with which code) is in
// server-api/src/functional-api/roleset/associates/support-org-community-*.it-spec.ts.
//
// PHOENIX DEFECT (DEFECT-1): every case of this file walks the organisation's own pages
// (/organization/<handle>/settings and its tabs), and each of them shows "Oops! Looks like something went wrong:
// unavailable": the client's NativeOrganizationProfile selects `can.invite`, which Phoenix answers UNAVAILABLE for
// an organisation. Walked on the local stack 2026-12-07 (Phoenix 78226a9, client 60a2f211f) as the Platform Support
// persona (global.support@alkem.io) on a run-owned organisation: the profile, settings/associates and an unknown
// settings path all ended on the error page with `NativeOrganizationProfile: UNAVAILABLE`; the same as an
// organisation admin and as a plain associate.
// The stale reason is gone: organisations CAN be created now (createOrganization; helpers/organization.helper.ts),
// and the platform admin's `can.privileges` on a new organisation lists PLATFORM_SUPPORT_ORG_MEMBERSHIP, so the
// subject of the walk exists; only its pages do not render.
// The pre-port file is in git history (git show d0a79b7:client-web/src/functional-e2e/support-org-community-admin/us3-community-only-shell.spec.ts).

import { test } from '@playwright/test';

const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

test.describe('W-02 — Support is confined to the Community tab', () => {
  test.skip(true, NOT_PORTED);
  test('every other settings path redirects to Community, whose tab strip holds that one tab', async () => {});
});

test.describe('W-02 (control) — an organisation admin keeps the full shell', () => {
  test.skip(true, NOT_PORTED);
  test('an unknown settings path lands on Profile with all six tabs', async () => {});
});

test.describe('W-03 — the self-target refusal reaches the user', () => {
  test.skip(true, NOT_PORTED);
  test('promoting oneself to Admin from the row editor shows the dedicated message once and changes nothing', async () => {});
});
