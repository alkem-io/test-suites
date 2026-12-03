// spec: client-web/src/functional-e2e/contact-leads/contact-leads-test-plan.md
// W2 journey 10 (docs/qa/server-rebuild/plan.md § W2; audit row F4): an
// organisation admin switches "Receive direct messages to my organisation"
// email off in the UI; it persists across a reload, reads back off, is
// honoured by the next message, and switches back on the same way.
//
// PHOENIX GAP: the actor is the admin of a run-owned organisation (and N1-2
// messages that organisation), and Phoenix cannot create organisations (no
// createOrganization in internal/adapter/graphql/schema/*.graphql). The
// pre-port file is in git history
// (git show HEAD:client-web/src/functional-e2e/contact-leads/us2-organisation-message-setting.spec.ts).

import { test } from '@playwright/test';

test.describe('W2 journey 10 — an organisation notification setting persists across reload', () => {
  test.skip(true, 'PHOENIX GAP: organisations cannot be created (no run-owned organisation to administer)');

  test('N1-1 the admin switches the email channel off; the switch is still off after a reload and the server holds email off, in-app and push untouched', async () => {});
  test('N1-2 the next message to the organisation reaches the other admin and not the one who switched email off', async () => {});
  test('N1-3 the admin switches the email channel back on; it is on after a reload and on the server', async () => {});
});
