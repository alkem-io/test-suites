// User Story 1 (workspace#090, server#6692 / server#6708 / client-web#10468):
// "Platform Support repairs an organisation that lost all its admins".
//
// The walk a Platform Support user takes on an orphaned organisation: open the
// organisation, reach its settings from the profile (the link is offered to
// Support), land on the Community tab as the only tab, invite a user offering
// Admin, and see that user arrive as Associate + Admin once they accept.
//
// The API half (every gate, every audit row, accept-time honouring) is in
// server-api/src/functional-api/roleset/associates/support-org-community-*.it-spec.ts.
// This file covers what only the browser shows: the settings link, the
// community-only shell, the invite dialog, the pending row and the member row.
//
// Serial: the three persona blocks are one journey (invite -> accept -> see).
// Mail: the invitee is registered through the real sign-up flow, so run with
// one worker (the shared MailSlurper inbox).
//
// PHOENIX DEFECT (DEFECT-1): every case of this file walks the organisation's own pages (the public profile and
// /organization/<handle>/settings/associates), and each of them shows "Oops! Looks like something went wrong:
// unavailable": the client's NativeOrganizationProfile selects `can.invite`, which Phoenix answers UNAVAILABLE for
// an organisation. Walked on the local stack 2026-12-07 (Phoenix 78226a9, client 60a2f211f) as the Platform Support
// persona (global.support@alkem.io) on a run-owned organisation: the profile, settings/associates and an unknown
// settings path all ended on the error page with `NativeOrganizationProfile: UNAVAILABLE`; the same as an
// organisation admin and as a plain associate.
// The stale reason is gone: organisations CAN be created now (createOrganization; helpers/organization.helper.ts),
// and the platform admin's `can.privileges` on a new organisation lists PLATFORM_SUPPORT_ORG_MEMBERSHIP, so the
// subject of the walk exists; only its pages do not render.
// The pre-port file is in git history (git show d0a79b7:client-web/src/functional-e2e/support-org-community-admin/us1-support-repairs-orphan.spec.ts).

import { test } from '@playwright/test';

const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

test.describe('W-01 — Support repairs an orphaned organisation: reach the tab and invite', () => {
  test.skip(true, NOT_PORTED);
  test('from the profile the settings link is offered; it lands on the Community tab as the only tab, empty, with Invite enabled; inviting a user offering Admin shows the pending row', async () => {});
});

test.describe('W-01 — the invitee accepts', () => {
  test.skip(true, NOT_PORTED);
  test('the invitee responds to the invitation from the organisation profile and accepts', async () => {});
});

test.describe('W-01 — Support sees the repaired organisation', () => {
  test.skip(true, NOT_PORTED);
  test('reloading the Community tab lists the invitee as Associate + Admin, and the server agrees', async () => {});
});
