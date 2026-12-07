// spec: client-web/src/functional-e2e/admin-organizations/admin-organizations-test-plan.md
// W2 journey 12 (docs/qa/server-rebuild/plan.md § W2), audit rows L2 / H5:
// the platform admin works on an organisation in Administration ›
// Organisations. L2-1 verifies it with the row's toggle and then resets it;
// L2-2 edits, on the admin edit form, the identity and contact fields only
// that form offers (display name, legal entity name, domain, contact email).
// Each change is read back over the lib and on the reloaded list or form.
//
// Already covered and not repeated: creating and deleting an organisation in
// Administration (contributors-crud 2.1, 1.7), and an organisation admin's
// name / tagline / website edit (contributors-crud 2.2).
//
// PHOENIX GAP: both walks need a self-seeded organisation, and Phoenix cannot
// create organisations (no createOrganization in
// internal/adapter/graphql/schema/*.graphql); the edit would also go through
// updateActor, which core answers UNAVAILABLE ("updateActor unavailable").
// The pre-port file is in git history
// (git show HEAD:client-web/src/functional-e2e/admin-organizations/us1-verify-and-edit.spec.ts).

import { test } from '@playwright/test';

test.describe('Admin organisations', () => {
  test.skip(true, 'PHOENIX GAP: organisations cannot be created (no self-seeded organisation to verify or edit)');

  test('L2-1 the platform admin verifies an organisation with the row toggle and resets it; each state is stored and shown after a reload', async () => {});
  test('L2-2 the platform admin edits display name, legal entity name, domain and contact email on the admin form; all are stored and the list shows the new name only', async () => {});
});
