// spec: client-web/src/functional-e2e/contact-leads/contact-leads-test-plan.md
// W2 journey 10 (docs/qa/server-rebuild/plan.md § W2; audit row F3): a user
// messages an organisation from its public page; every admin gets exactly one
// mail, an associate who is not an admin gets none, and the sender gets one
// confirmation copy.
//
// PHOENIX GAP: the walk needs a run-owned organisation with exactly the
// run's admins and associates, and Phoenix cannot create organisations (no
// createOrganization in internal/adapter/graphql/schema/*.graphql). The
// pre-port file is in git history
// (git show HEAD:client-web/src/functional-e2e/contact-leads/us1-message-organisation.spec.ts).

import { test } from '@playwright/test';

test.describe('W2 journey 10 — message an organisation', () => {
  test.skip(true, 'PHOENIX GAP: organisations cannot be created (no run-owned organisation to message)');

  test('M1-1 the sender messages the organisation from its page; each admin gets exactly one mail carrying the text, the sender one copy, the associate none', async () => {});
  test('M1-2 an admin who is not an associate also gets exactly one mail (defect J10-D1, alkem-io/test-suites#724)', async () => {});
});
