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
// PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/support-org-community-admin/us3-community-only-shell.spec.ts).

import { test } from '@playwright/test';

test.describe('W-02 — Support is confined to the Community tab', () => {
  test.skip(true, 'PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created');
  test('every other settings path redirects to Community, whose tab strip holds that one tab', async () => {});
});

test.describe('W-02 (control) — an organisation admin keeps the full shell', () => {
  test.skip(true, 'PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created');
  test('an unknown settings path lands on Profile with all six tabs', async () => {});
});

test.describe('W-03 — the self-target refusal reaches the user', () => {
  test.skip(true, 'PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created');
  test('promoting oneself to Admin from the row editor shows the dedicated message once and changes nothing', async () => {});
});
