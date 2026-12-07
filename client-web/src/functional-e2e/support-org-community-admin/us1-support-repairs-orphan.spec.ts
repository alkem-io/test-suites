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
// PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/support-org-community-admin/us1-support-repairs-orphan.spec.ts).

import { test } from '@playwright/test';

test.describe('W-01 — Support repairs an orphaned organisation: reach the tab and invite', () => {
  test.skip(true, 'PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created');
  test('from the profile the settings link is offered; it lands on the Community tab as the only tab, empty, with Invite enabled; inviting a user offering Admin shows the pending row', async () => {});
});

test.describe('W-01 — the invitee accepts', () => {
  test.skip(true, 'PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created');
  test('the invitee responds to the invitation from the organisation profile and accepts', async () => {});
});

test.describe('W-01 — Support sees the repaired organisation', () => {
  test.skip(true, 'PHOENIX GAP: support repairing an organisation community needs an organization, and organizations cannot be created');
  test('reloading the Community tab lists the invitee as Associate + Admin, and the server agrees', async () => {});
});
